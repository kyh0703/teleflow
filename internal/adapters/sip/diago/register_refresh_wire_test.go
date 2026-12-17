package diago

import (
	"context"
	"errors"
	"net"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestRegisterRefreshWireKeepaliveRecovers(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	im, config, requests := startRefreshWireRegistrar(t, ctx, refreshWireReply{status: 503})
	responses := make(chan *sip.Response, 8)
	im.SetSIPTraceHandler(func(_ time.Time, _, direction string, msg sip.Message, _ sipTraceWire) {
		if res, ok := msg.(*sip.Response); ok && direction == "received" {
			select {
			case responses <- res:
			default:
			}
		}
	})
	keepalive, err := im.StartRegistration(ctx, config.ID, true)
	if err != nil {
		t.Fatalf("initial registration: %v", err)
	}
	initial := awaitRefreshWireRequest(t, ctx, requests)
	failed := awaitRefreshWireRequest(t, ctx, requests)
	var retried refreshWireRequest
	select {
	case retried = <-requests:
	case err := <-keepalive:
		t.Fatalf("keepalive stopped after the first refresh got SIP 503: %v", err)
	case <-ctx.Done():
		t.Fatalf("keepalive did not retry the refresh: %v", ctx.Err())
	}
	assertRefreshWireProgress(t, initial, failed)
	assertRefreshWireProgress(t, failed, retried)
	if elapsed := retried.at.Sub(failed.at); elapsed >= time.Second {
		t.Errorf("REGISTER after SIP 503 arrived %s later, not before the next regular refresh", elapsed)
	}
	for {
		select {
		case res := <-responses:
			if cseq := res.CSeq(); cseq == nil || cseq.SeqNo != retried.cseq {
				continue
			}
			if res.StatusCode != sip.StatusOK {
				t.Fatalf("retried refresh got %s", res.StartLine())
			}
		case err := <-keepalive:
			t.Fatalf("keepalive stopped before accepting the retried refresh: %v", err)
		case <-ctx.Done():
			t.Fatal("keepalive did not receive the successful refresh response")
		}
		break
	}
	assertRefreshedContactReceivesInvite(t, ctx, im, config.ID, retried.contactURI)
}

func TestRegisterRefreshWirePoolKeepaliveHonorsRetryAfter(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	im, config, requests := startRefreshWireRegistrar(t, ctx, refreshWireReply{status: 503, retryAfter: "1"})
	const dn = "4201"
	tx, err := im.StartPoolRegistrationTx(ctx, config.ID, dn)
	if err != nil {
		t.Fatalf("initial pool registration: %v", err)
	}
	initial := awaitRefreshWireRequest(t, ctx, requests)
	if got := initial.contactURI.User; got != dn {
		t.Fatalf("pool REGISTER Contact user = %q, want %q", got, dn)
	}
	if err := (registerQualifyTx{dn: dn, tx: tx}).Run(ctx); err != nil {
		t.Fatalf("pool keepalive did not recover after SIP 503: %v", err)
	}
	failed := awaitRefreshWireRequest(t, ctx, requests)
	retried := awaitRefreshWireRequest(t, ctx, requests)
	assertRefreshWireProgress(t, initial, failed)
	assertRefreshWireProgress(t, failed, retried)
	if elapsed := retried.at.Sub(failed.at); elapsed < time.Second {
		t.Errorf("retried after %s, before the registrar's Retry-After: 1 elapsed", elapsed)
	}
	assertNoRefreshWireRequest(t, requests)
}

func TestRegisterRefreshWireStopsOnTerminalFailure(t *testing.T) {
	for _, tc := range []struct {
		name    string
		replies []refreshWireReply
	}{
		{name: "forbidden", replies: []refreshWireReply{{status: 403}}},
		{name: "retry limit", replies: []refreshWireReply{{status: 503}, {status: 503, reason: "Still Unavailable"}}},
		{name: "retry after exceeds budget", replies: []refreshWireReply{{status: 503, retryAfter: "3"}}},
		{name: "invalid retry after", replies: []refreshWireReply{{status: 503, retryAfter: "invalid"}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			im, config, requests := startRefreshWireRegistrar(t, ctx, tc.replies...)
			tx := startRefreshWireRegistration(t, ctx, im, config.ID)
			prev := awaitRefreshWireRequest(t, ctx, requests)
			err := tx.Qualify(ctx)
			want := tc.replies[len(tc.replies)-1]
			var responseErr *diago.RegisterResponseError
			if !errors.As(err, &responseErr) || responseErr.RegisterRes == nil || responseErr.StatusCode() != want.status {
				t.Fatalf("Qualify error = %v, want typed SIP %d response", err, want.status)
			}
			if got := responseErr.RegisterRes.Reason; got != want.reasonPhrase() {
				t.Errorf("final SIP response reason = %q, want %q", got, want.reasonPhrase())
			}
			if got := headerValue(responseErr.RegisterRes.GetHeader("Retry-After")); got != want.retryAfter {
				t.Errorf("final SIP Retry-After = %q, want %q", got, want.retryAfter)
			}
			for range tc.replies {
				attempt := awaitRefreshWireRequest(t, ctx, requests)
				assertRefreshWireProgress(t, prev, attempt)
				prev = attempt
			}
			assertNoRefreshWireRequest(t, requests)
		})
	}
}

func TestRegisterRefreshWireCleanupStopsPendingRetry(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	im, config, requests := startRefreshWireRegistrar(t, ctx, refreshWireReply{status: 503, retryAfter: "1"})
	failureReceived := make(chan struct{}, 1)
	im.SetSIPTraceHandler(func(_ time.Time, _, direction string, msg sip.Message, _ sipTraceWire) {
		if res, ok := msg.(*sip.Response); ok && direction == "received" && res.StatusCode == sip.StatusServiceUnavailable {
			select {
			case failureReceived <- struct{}{}:
			default:
			}
		}
	})
	tx := startRefreshWireRegistration(t, ctx, im, config.ID)
	initial := awaitRefreshWireRequest(t, ctx, requests)
	refreshDone := make(chan error, 1)
	go func() { refreshDone <- tx.Qualify(ctx) }()
	failed := awaitRefreshWireRequest(t, ctx, requests)
	assertRefreshWireProgress(t, initial, failed)
	select {
	case <-failureReceived:
	case <-ctx.Done():
		t.Fatal("refresh did not receive the registrar's SIP 503")
	}
	if err := im.Cleanup(); err != nil {
		t.Fatalf("cleanup during refresh retry: %v", err)
	}
	unregister := awaitRefreshWireRequest(t, ctx, requests)
	if unregister.expires != "0" || unregister.contactExpiry != "0" {
		t.Fatalf("next REGISTER after SIP 503 was not an unregister: %+v", unregister)
	}
	if unregister.aor != initial.aor || unregister.contactURI.String() != initial.contactURI.String() || unregister.callID != initial.callID || unregister.cseq <= failed.cseq {
		t.Errorf("unregister did not remove the same binding after the failed refresh: initial=%+v failed=%+v unregister=%+v", initial, failed, unregister)
	}
	select {
	case err := <-refreshDone:
		if !errors.Is(err, context.Canceled) {
			t.Errorf("pending refresh returned %v, want context cancellation", err)
		}
	case <-ctx.Done():
		t.Fatal("cleanup left the refresh running")
	}
	if err := tx.Qualify(ctx); !errors.Is(err, context.Canceled) {
		t.Errorf("Qualify after unregister returned %v, want context cancellation", err)
	}
	retryWindow := time.NewTimer(time.Until(failed.at.Add(time.Second + 100*time.Millisecond)))
	defer retryWindow.Stop()
	select {
	case extra := <-requests:
		t.Errorf("received a REGISTER after removing the binding: %+v", extra)
	case <-retryWindow.C:
		assertNoRefreshWireRequest(t, requests)
	case <-ctx.Done():
		t.Fatal("retry observation window did not finish")
	}
}

type refreshWireReply struct {
	status     int
	reason     string
	retryAfter string
}

func (r refreshWireReply) reasonPhrase() string {
	if r.reason != "" {
		return r.reason
	}
	switch r.status {
	case sip.StatusForbidden:
		return "Forbidden"
	case sip.StatusServiceUnavailable:
		return "Service Unavailable"
	default:
		return "OK"
	}
}

type refreshWireRequest struct {
	at                           time.Time
	aor, contact, callID, branch string
	expires, contactExpiry       string
	contactURI                   sip.Uri
	cseq                         uint32
}

func startRefreshWireRegistrar(t *testing.T, ctx context.Context, replies ...refreshWireReply) (*InstanceManager, SipInstanceConfig, <-chan refreshWireRequest) {
	t.Helper()
	requireUDPNetworking(t)
	const host = "127.0.0.1"
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	server, err := sipgo.NewServer(newSIPInfoTestUA(t))
	if err != nil {
		t.Fatal(err)
	}
	requests := make(chan refreshWireRequest, 8)
	var registrations atomic.Int32
	server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		if req.Contact() == nil || req.To() == nil || req.CallID() == nil || req.CSeq() == nil || req.Via() == nil {
			t.Error("REGISTER did not carry Contact, To, Call-ID, CSeq and Via headers")
			_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
			return
		}
		reply := refreshWireReply{status: sip.StatusOK}
		expires := headerValue(req.GetHeader("Expires"))
		if expires != "0" {
			if n := int(registrations.Add(1)) - 2; n >= 0 && n < len(replies) {
				reply = replies[n]
			}
		}
		res := sip.NewResponseFromRequest(req, reply.status, reply.reasonPhrase(), nil)
		if reply.retryAfter != "" {
			res.AppendHeader(sip.NewHeader("Retry-After", reply.retryAfter))
		}
		branch, _ := req.Via().Params.Get("branch")
		contactExpiry, _ := req.Contact().Params.Get("expires")
		select {
		case requests <- refreshWireRequest{
			at: time.Now(), aor: req.To().Address.String(), contact: req.Contact().Value(),
			callID: req.CallID().Value(), branch: branch, expires: expires, contactExpiry: contactExpiry,
			contactURI: req.Contact().Address, cseq: req.CSeq().SeqNo,
		}:
		default:
			t.Error("too many REGISTER requests")
		}
		if err := tx.Respond(res); err != nil {
			t.Errorf("send registrar reply: %v", err)
		}
	})
	serveDone := make(chan error, 1)
	go func() { serveDone <- server.ServeUDP(conn) }()
	t.Cleanup(func() {
		_ = conn.Close()
		select {
		case err := <-serveDone:
			if err != nil && !errors.Is(err, net.ErrClosed) {
				t.Errorf("serve registrar: %v", err)
			}
		case <-time.After(time.Second):
			t.Error("registrar did not stop")
		}
	})
	config := SipInstanceConfig{
		ID: "refresh-phone", DN: "4200", Register: true, RegisterIntervalSeconds: 1,
		PBXHost: host, PBXPort: strconv.Itoa(conn.LocalAddr().(*net.UDPAddr).Port), PBXTransport: "UDP",
	}
	im := NewInstanceManager()
	t.Cleanup(func() {
		if err := im.Cleanup(); err != nil {
			t.Errorf("cleanup instance: %v", err)
		}
	})
	if err := im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{config.ID: {Config: config}}}); err != nil {
		t.Fatal(err)
	}
	if err := im.StartServing(ctx); err != nil {
		t.Fatal(err)
	}
	return im, config, requests
}

func startRefreshWireRegistration(t *testing.T, ctx context.Context, im *InstanceManager, id string) registerTransaction {
	t.Helper()
	if _, err := im.StartRegistration(ctx, id, false); err != nil {
		t.Fatalf("initial registration: %v", err)
	}
	inst, err := im.GetInstance(id)
	if err != nil {
		t.Fatal(err)
	}
	return inst.registerTx
}

func awaitRefreshWireRequest(t *testing.T, ctx context.Context, requests <-chan refreshWireRequest) refreshWireRequest {
	t.Helper()
	select {
	case req := <-requests:
		return req
	case <-ctx.Done():
		t.Fatalf("registrar did not receive the expected REGISTER: %v", ctx.Err())
		return refreshWireRequest{}
	}
}

func assertNoRefreshWireRequest(t *testing.T, requests <-chan refreshWireRequest) {
	t.Helper()
	select {
	case extra := <-requests:
		t.Errorf("registrar received an unexpected REGISTER: %+v", extra)
	default:
	}
}

func assertRefreshWireProgress(t *testing.T, previous, current refreshWireRequest) {
	t.Helper()
	if current.aor != previous.aor || current.contact != previous.contact || current.callID != previous.callID || current.callID == "" {
		t.Errorf("refresh changed the registration identity: previous=%+v current=%+v", previous, current)
	}
	if current.cseq <= previous.cseq || current.branch == previous.branch || current.branch == "" || previous.branch == "" {
		t.Errorf("refresh did not start a new SIP transaction: previous=%+v current=%+v", previous, current)
	}
	if current.expires == "0" || current.contactExpiry == "0" {
		t.Errorf("refresh unexpectedly removed the binding: %+v", current)
	}
}

func assertRefreshedContactReceivesInvite(t *testing.T, ctx context.Context, im *InstanceManager, id string, contact sip.Uri) {
	t.Helper()
	inst, err := im.GetInstance(id)
	if err != nil {
		t.Fatal(err)
	}
	peer := diago.NewDiago(newSIPInfoTestUA(t), diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"}))
	call, err := peer.NewDialog(contact, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		t.Fatal(err)
	}
	defer call.Close()
	inviteCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	responded := make(chan error, 1)
	go func() {
		select {
		case incoming := <-inst.incomingCh:
			responded <- incoming.dialog.Respond(sip.StatusBusyHere, "Busy Here", nil)
		case <-inviteCtx.Done():
			responded <- inviteCtx.Err()
		}
	}()
	_, err = call.Invite(inviteCtx, diago.InviteClientOptions{})
	var response *sipgo.ErrDialogResponse
	if !errors.As(err, &response) || response.Res.StatusCode != sip.StatusBusyHere {
		t.Fatalf("INVITE to the refreshed Contact got %v, want the running phone's SIP 486", err)
	}
	select {
	case err := <-responded:
		if err != nil {
			t.Fatalf("the running phone could not respond to the new INVITE: %v", err)
		}
	case <-ctx.Done():
		t.Fatal("INVITE did not reach the running phone")
	}
}
