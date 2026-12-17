package diago

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestTLSByeResponseLossDoesNotReplayDuringCleanup(t *testing.T) {
	for _, inbound := range []bool{false, true} {
		name := "outgoing"
		if inbound {
			name = "incoming"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			cert, key := newSIPTLSFixture(t)
			config := SipInstanceConfig{PBXTransport: "tls", PBXHost: "localhost", TLSCertFile: cert, TLSKeyFile: key, TLSCAFile: cert}
			inst := newSIPTLSManagedInstance(t, config, ctx)
			peer, peerAddr, accepted, lost, byes := startTLSLostByePeer(t, ctx, config)
			var local, remote diago.DialogSession
			if inbound {
				client, server := establishSIPInfoCall(t, ctx, peer, inst)
				local, remote = server, client
			} else {
				client, err := inst.UA.NewDialog(peerAddr, diago.NewDialogOptions{Transport: "tls"})
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = client.Close() })
				if _, err := client.Invite(ctx, diago.InviteClientOptions{}); err != nil {
					t.Fatal(err)
				}
				if err := client.Ack(ctx); err != nil {
					t.Fatal(err)
				}
				select {
				case remote = <-accepted:
				case <-ctx.Done():
					t.Fatal("TLS peer did not confirm the original INVITE")
				}
				local = client
			}

			engine, events := NewEngine(nil), &TestEventEmitter{}
			engine.SetContext(ctx)
			engine.SetEventEmitter(events)
			ex := NewExecutor(engine, engine.im)
			engine.executor = ex
			const call = "lost-response"
			ex.sessions.StoreDialog(inst.Config.ID, call, local)
			releaseCtx, stopRelease := context.WithTimeout(ctx, 500*time.Millisecond)
			err := ex.executeRelease(releaseCtx, inst.Config.ID, &GraphNode{ID: "release-on-wire", CallID: call})
			stopRelease()
			if !errors.Is(err, sipgo.ErrDialogByeOutcomeUnknown) {
				t.Fatalf("expected an unknown BYE outcome rather than success or rejection: %v", err)
			}
			select {
			case drop := <-lost:
				if drop.err != nil {
					t.Fatal(drop.err)
				}
				if drop.response.CallID().Value() != local.DialogSIP().InviteRequest.CallID().Value() || remote.DialogSIP().LoadState() != sip.DialogStateEnded {
					t.Fatal("the original peer did not process BYE and terminate its dialog")
				}
			case <-ctx.Done():
				t.Fatal("peer never processed the original BYE")
			}
			if _, active := ex.sessions.GetDialog(inst.Config.ID, call); active {
				t.Error("release left the local dialog active after a BYE with no final response")
			}

			engine.cleanup()
			if err := local.Hangup(ctx); !errors.Is(err, sipgo.ErrDialogByeOutcomeUnknown) {
				t.Errorf("another hangup must retain the unknown BYE outcome: %v", err)
			}
			if got := byes.Load(); got != 1 {
				t.Errorf("peer received %d BYEs; cleanup replayed a request with an unknown outcome", got)
			}
			for _, event := range events.GetEventsByName(EventActionLog) {
				if event.Data["nodeId"] == "release-on-wire" && event.Data["message"] == "Release succeeded" {
					t.Error("release logged success without a final response")
				}
			}
			options, err := inst.newRequestClient("tls", sipContactURI(inst.Config.DN, "127.0.0.1", inst.Port, "tls"))
			if err != nil {
				t.Fatal(err)
			}
			defer options.Close()
			req := sip.NewRequest(sip.OPTIONS, peerAddr)
			res, err := options.Do(ctx, req)
			requireSIPInfoStatus(t, res, err, sip.StatusOK)
			if res.Transport() != "TLS" || byes.Load() != 1 {
				t.Fatal("reconnecting for a new SIP request replayed the original BYE or dropped TLS")
			}
		})
	}
}

type lostByeResponse struct {
	response *sip.Response
	err      error
}

type suppressByeOK struct {
	sip.ServerTransaction
	response *sip.Response
}

func (tx *suppressByeOK) Respond(res *sip.Response) error {
	if res.StatusCode == sip.StatusOK {
		tx.response = res
		return nil
	}
	return tx.ServerTransaction.Respond(res)
}

func startTLSLostByePeer(t *testing.T, ctx context.Context, config SipInstanceConfig) (*diago.Diago, sip.Uri, <-chan *diago.DialogServerSession, <-chan lostByeResponse, *atomic.Int32) {
	t.Helper()
	outbound, listener, err := loadSIPTLSConfigs(config)
	if err != nil {
		t.Fatal(err)
	}
	ua, err := sipgo.NewUA(sipgo.WithUserAgenTLSConfig(outbound))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ua.Close() })
	accepted := make(chan *diago.DialogServerSession, 1)
	lost := make(chan lostByeResponse, 1)
	byes := new(atomic.Int32)
	peer := diago.NewDiago(ua,
		diago.WithTransport(diago.Transport{Transport: "tls", BindHost: "127.0.0.1", TLSConf: listener, RewriteContact: true}),
		diago.WithServerRequestMiddleware(func(next sipgo.RequestHandler) sipgo.RequestHandler {
			return func(req *sip.Request, tx sip.ServerTransaction) {
				if req.Method != sip.BYE || byes.Add(1) != 1 {
					next(req, tx)
					return
				}
				gate := &suppressByeOK{ServerTransaction: tx}
				next(req, gate)
				if gate.response == nil {
					lost <- lostByeResponse{err: fmt.Errorf("peer did not generate a final BYE 200 response")}
					return
				}
				original, ok := tx.(*sip.ServerTx)
				if !ok {
					lost <- lostByeResponse{err: fmt.Errorf("expected a real SIP server transaction, got %T", tx)}
					return
				}
				stream, ok := original.Connection().(*sip.TCPConnection)
				if !ok {
					lost <- lostByeResponse{err: fmt.Errorf("expected the original TLS socket")}
					return
				}
				secure := stream.Conn.(*tls.Conn)
				socket := secure.NetConn().(*net.TCPConn)
				if err := socket.SetLinger(0); err != nil {
					lost <- lostByeResponse{err: err}
					return
				}
				lost <- lostByeResponse{response: gate.response, err: socket.Close()}
			}
		}),
	)
	if err := peer.ServeBackground(ctx, func(dialog *diago.DialogServerSession) {
		if _, err := dialog.Answer(diago.AnswerOptions{}); err != nil {
			t.Error(err)
			return
		}
		accepted <- dialog
		<-dialog.Context().Done()
	}); err != nil {
		t.Fatal(err)
	}
	addr := boundSIPInfoContact(t, peer, "tls")
	return peer, sipContactURI("peer", "127.0.0.1", addr.Port, "tls"), accepted, lost, byes
}
