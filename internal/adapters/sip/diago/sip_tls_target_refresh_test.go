package diago

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestTLSByeUsesRefreshedContactAfterDisconnect(t *testing.T) {
	for _, inbound := range []bool{true, false} {
		name := "outgoing"
		if inbound {
			name = "incoming"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			certFile, keyFile := newSIPTLSFixture(t)
			config := SipInstanceConfig{PBXTransport: "tls", PBXHost: "localhost", TLSCertFile: certFile, TLSKeyFile: keyFile, TLSCAFile: certFile}
			caller := newSIPTLSManagedInstance(t, config, ctx)
			callee := newSIPTLSManagedInstance(t, config, ctx)
			client, server := establishSIPInfoCall(t, ctx, caller.UA, callee)

			refreshed, received := listenTLSForRefreshedBye(t, certFile, keyFile)
			var target interface {
				diago.DialogSession
				RemoteContact() *sip.ContactHeader
				OnReInviteAck(func(*sip.Response))
			}
			var sender diago.DialogSession
			var sendACK func(context.Context, *sip.Request) error
			var current sip.Uri
			var offer []byte
			inst := caller
			oldPeer := client.InviteResponse.Source()
			if inbound {
				target, sender = server, client
				current, offer = client.RemoteContact().Address, client.InviteRequest.Body()
				sendACK = client.DialogClientSession.WriteAck
				inst, oldPeer = callee, server.InviteRequest.Source()
			} else {
				target, sender = client, server
				current, offer = server.RemoteContact().Address, server.InviteResponse.Body()
				sendACK = func(_ context.Context, req *sip.Request) error { return server.DialogServerSession.WriteRequest(req) }
			}
			initialContact := target.RemoteContact().Address
			if initialContact.Port == refreshed.Port {
				t.Fatal("fixture requires distinct initial and refreshed Contact ports")
			}
			acked := make(chan uint32, 1)
			target.OnReInviteAck(func(res *sip.Response) { acked <- res.CSeq().SeqNo })
			refresh := sip.NewRequest(sip.INVITE, current)
			refresh.AppendHeader(&sip.ContactHeader{Address: refreshed})
			refresh.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
			refresh.SetBody(append(bytes.Clone(offer), "a=x-teleflow-contact-refresh\r\n"...))
			res, err := sender.Do(ctx, refresh)
			requireSIPInfoStatus(t, res, err, sip.StatusOK)
			ack := sip.NewRequest(sip.ACK, current)
			ack.AppendHeader(&sip.CSeqHeader{SeqNo: refresh.CSeq().SeqNo, MethodName: sip.ACK})
			if err := sendACK(ctx, ack); err != nil {
				t.Fatal(err)
			}
			select {
			case seq := <-acked:
				if seq != refresh.CSeq().SeqNo {
					t.Fatal("ACK did not match the target refresh")
				}
			case <-ctx.Done():
				t.Fatal("target refresh ACK did not arrive")
			}
			rejected := sip.NewRequest(sip.INVITE, current)
			rejected.AppendHeader(&sip.ContactHeader{Address: initialContact})
			rejected.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
			rejected.SetBody([]byte("not an SDP offer"))
			res, err = sender.Do(ctx, rejected)
			requireSIPInfoStatus(t, res, err, sip.StatusBadRequest)
			closeOriginalTLSDialogFlow(t, ctx, inst, oldPeer)
			if err := target.Hangup(ctx); err != nil {
				t.Fatalf("BYE did not reach the refreshed TLS Contact: %v", err)
			}
			select {
			case req := <-received:
				if req.Recipient.String() != refreshed.String() || req.CallID().Value() != target.DialogSIP().InviteRequest.CallID().Value() || req.Transport() != "TLS" {
					t.Fatal("BYE changed original dialog identity, Contact, or TLS transport")
				}
			default:
				t.Fatal("old Contact received BYE instead of the refreshed TLS Contact")
			}
		})
	}
}

func listenTLSForRefreshedBye(t *testing.T, certFile, keyFile string) (sip.Uri, <-chan *sip.Request) {
	t.Helper()
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := tls.Listen("tcp4", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{cert}})
	if err != nil {
		t.Fatal(err)
	}
	server, err := sipgo.NewServer(newSIPInfoTestUA(t))
	if err != nil {
		_ = listener.Close()
		t.Fatal(err)
	}
	received := make(chan *sip.Request, 1)
	server.OnBye(func(req *sip.Request, tx sip.ServerTransaction) {
		received <- req
		_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil))
	})
	done := make(chan error, 1)
	go func() { done <- server.ServeTLS(listener) }()
	t.Cleanup(func() {
		_ = listener.Close()
		if err := <-done; !errors.Is(err, net.ErrClosed) {
			t.Errorf("refreshed TLS listener: %v", err)
		}
	})
	return sipContactURI("refreshed", "127.0.0.1", listener.Addr().(*net.TCPAddr).Port, "tls"), received
}

func closeOriginalTLSDialogFlow(t *testing.T, ctx context.Context, inst *ManagedInstance, peer string) {
	t.Helper()
	pool := inst.SIPUA.TransportLayer().Pool("tls")
	conn := pool.Get(peer)
	if conn == nil {
		t.Fatalf("no original TLS socket for %s", peer)
	}
	err := conn.Close()
	_, _ = conn.TryClose()
	if err != nil {
		t.Fatal(err)
	}
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for {
		conn := pool.Get(peer)
		if conn == nil {
			return
		}
		_, _ = conn.TryClose()
		select {
		case <-ctx.Done():
			t.Fatal("closed TLS socket was not removed from the pool")
		case <-ticker.C:
		}
	}
}
