package diago

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/emiago/sipgo/siptest"
)

func TestSIPInfoOvertakesACK(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		inst := &ManagedInstance{UA: diago.NewDiago(newSIPInfoTestUA(t))}
		defer inst.sipInfo.close()
		msg, err := sipWireParser.ParseSIP([]byte("INVITE sip:200@localhost SIP/2.0\r\nVia: SIP/2.0/UDP localhost;branch=z9hG4bK-first\r\nFrom: <sip:100@localhost>;tag=caller\r\nTo: <sip:200@localhost>;tag=receiver\r\nCall-ID: info-before-ack\r\nCSeq: 42 INVITE\r\nContent-Length: 0\r\n\r\n"))
		if err != nil {
			t.Fatal(err)
		}
		invite := msg.(*sip.Request)
		id, err := sip.DialogIDFromRequestUAS(invite)
		if err != nil {
			t.Fatal(err)
		}
		server := &diago.DialogServerSession{DialogServerSession: &sipgo.DialogServerSession{
			Dialog: sipgo.Dialog{ID: id, InviteRequest: invite},
		}}
		server.DialogSIP().InitWithState(sip.DialogStateEstablished)
		if err := inst.UA.DialogCacheServer().DialogStore(t.Context(), id, server); err != nil {
			t.Fatal(err)
		}
		inst.trackSIPInfoDialog(server)
		info := makeSIPInfoRequest(invite.Recipient, sipInfoDTMFSimple, "1")
		for _, h := range []sip.Header{invite.Via(), invite.From(), invite.To(), invite.CallID()} {
			info.AppendHeader(sip.HeaderClone(h))
		}
		info.AppendHeader(&sip.CSeqHeader{SeqNo: 43, MethodName: sip.INFO})
		tx := siptest.NewServerTxRecorder(info)
		defer tx.Terminate()
		status := make(chan int, 1)
		go func() { status <- inst.handleSIPInfoDTMF(info, tx) }()
		synctest.Wait()
		select {
		case code := <-status:
			t.Fatalf("INFO completed before INVITE confirmation with %d", code)
		default:
		}
		ack := invite.Clone()
		ack.Method, ack.CSeq().MethodName = sip.ACK, sip.ACK
		if err := server.DialogServerSession.ReadAck(ack, nil); err != nil {
			t.Fatal(err)
		}
		if code := <-status; code != sip.StatusOK {
			t.Fatalf("INFO after ACK: %d", code)
		}
		requireSIPInfoDigit(t, t.Context(), inst, server, "", '1')
	})
}

func TestSIPInfoManagedListenerAcknowledgesDTMF(t *testing.T) {
	ctx, inst := newSIPInfoManagedListener(t, "udp")
	peer, _, _ := newSIPInfoPeer(t, ctx, "udp", nil)
	client, server := establishSIPInfoCall(t, ctx, peer, inst)
	otherClient, otherServer := establishSIPInfoCall(t, ctx, peer, inst)

	options, err := client.Do(ctx, sip.NewRequest(sip.OPTIONS, client.RemoteContact().Address))
	requireSIPInfoStatus(t, options, err, 200)
	for _, tt := range []struct {
		name, mediaType, body string
		want                  int
	}{
		{"missing content type", "", "Signal=8", 400},
		{"empty body", "application/dtmf-relay", "", 400},
		{"unsupported media", "text/plain", "8", 415},
		{"invalid digit", "application/dtmf-relay", "Signal=Z\r\nDuration=120\r\n", 400},
		{"invalid duration", "application/dtmf-relay", "Signal=8\r\nDuration=-120\r\n", 400},
		{"duplicate signal", "application/dtmf-relay", "Signal=1\r\nSignal=8\r\n", 400},
		{"relay digit", "Application/DTMF-Relay; charset=us-ascii", "signal = 8\nDuration=120\n", 200},
		{"single digit", "application/dtmf", " d\r\n", 200},
	} {
		t.Run(tt.name, func(t *testing.T) {
			peerSIPInfo(t, ctx, client, client.RemoteContact().Address, tt.mediaType, tt.body, tt.want)
		})
	}
	last := peerSIPInfo(t, ctx, client, client.RemoteContact().Address, "application/dtmf", "#", 200)
	peerSIPInfo(t, ctx, otherClient, otherClient.RemoteContact().Address, "application/dtmf", "2", 200)

	for _, tt := range []struct {
		name string
		edit func(*sip.Request)
		want int
	}{
		{"wrong local tag", func(req *sip.Request) { req.To().Params.Add("tag", "unknown") }, 481},
		{"wrong remote tag", func(req *sip.Request) { req.From().Params.Add("tag", "unknown") }, 481},
		{"stale CSeq", func(req *sip.Request) { req.CSeq().SeqNo-- }, 500},
		{"reused CSeq", func(*sip.Request) {}, 500},
	} {
		t.Run(tt.name, func(t *testing.T) {
			req := last.Clone()
			req.RemoveHeader("Via")
			tt.edit(req)
			res, err := client.UA.Client.Do(ctx, req, sipgo.ClientRequestAddVia)
			requireSIPInfoStatus(t, res, err, tt.want)
		})
	}

	for _, tt := range []struct {
		name string
		edit func(*sip.Request)
	}{
		{"missing CSeq", func(req *sip.Request) { req.RemoveHeader("CSeq") }},
		{"mismatched CSeq method", func(req *sip.Request) { req.CSeq().MethodName = sip.OPTIONS }},
		{"out-of-range CSeq", func(req *sip.Request) { req.CSeq().SeqNo = 1 << 31 }},
	} {
		t.Run(tt.name, func(t *testing.T) {
			req := last.Clone()
			tx := siptest.NewServerTxRecorder(req)
			defer tx.Terminate()
			tt.edit(req)
			inst.requestMiddleware(nil)(func(*sip.Request, sip.ServerTransaction) {
				t.Fatal("invalid INFO reached Diago's fallback handler")
			})(req, tx)
			if responses := tx.Result(); len(responses) != 1 || responses[0].StatusCode != 400 {
				t.Fatalf("invalid fixture response = %v; want one SIP 400", responses)
			}
		})
	}

	var foreign ManagedInstance
	if digit, err := foreign.receiveSIPInfoDTMF(ctx, server, ""); digit != 0 || !errors.Is(err, context.Canceled) {
		t.Fatalf("unrelated instance: digit = %q, err = %v; want cancellation", digit, err)
	}

	requireSIPInfoDigit(t, ctx, inst, otherServer, "", '2')
	requireSIPInfoDigit(t, ctx, inst, server, "D", 'D')
	requireSIPInfoDigit(t, ctx, inst, server, "", '#')
	waitCtx, cancel := context.WithTimeout(ctx, 20*time.Millisecond)
	defer cancel()
	if digit, err := inst.receiveSIPInfoDTMF(waitCtx, server, ""); digit != 0 || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("after buffered digits: digit = %q, err = %v; want timeout", digit, err)
	}
}

func TestSIPInfoDTMFUsesClientDialogContact(t *testing.T) {
	ctx, inst := newSIPInfoManagedListener(t, "tcp")
	received := make(chan *sip.Request, 2)
	middleware := func(next sipgo.RequestHandler) sipgo.RequestHandler {
		return func(req *sip.Request, tx sip.ServerTransaction) {
			if req.Method != sip.INFO {
				next(req, tx)
				return
			}
			received <- req.Clone()
			code, reason := 202, "Accepted"
			if strings.Contains(string(req.Body()), "Signal=#") {
				code, reason = 488, "Not Acceptable Here"
			}
			if err := tx.Respond(sip.NewResponseFromRequest(req, code, reason, nil)); err != nil {
				t.Error(err)
			}
		}
	}
	_, recipient, incoming := newSIPInfoPeer(t, ctx, "tcp", middleware)
	client, err := inst.UA.NewDialog(recipient, diago.NewDialogOptions{Transport: "tcp"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })
	inst.trackSIPInfoDialog(client)
	if _, err := client.Invite(ctx, diago.InviteClientOptions{}); err != nil {
		t.Fatal(err)
	}
	if err := client.Ack(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Hangup(ctx) })

	for _, digit := range []rune{'A', '#'} {
		err := sendSIPInfoDTMF(ctx, client, digit)
		if digit == '#' {
			if err == nil || !strings.Contains(err.Error(), "488") || strings.Contains(err.Error(), "#") {
				t.Fatalf("rejected INFO error = %v; want SIP 488 without the digit", err)
			}
		} else if err != nil {
			t.Fatal(err)
		}
		select {
		case req := <-received:
			if got, want := req.Recipient.String(), client.InviteResponse.Contact().Address.String(); got != want {
				t.Errorf("INFO Request-URI = %s; want remote Contact %s", got, want)
			}
			if req.Transport() != "TCP" || *req.CallID() != *client.InviteRequest.CallID() {
				t.Errorf("INFO not sent inside TCP dialog: %s", req.String())
			}
			if got := req.ContentType().Value(); got != "application/dtmf-relay" {
				t.Errorf("INFO Content-Type = %s", got)
			}
			got := string(req.Body())
			value, found := strings.CutPrefix(got, "Signal="+string(digit)+"\r\nDuration=")
			duration, err := strconv.Atoi(strings.TrimSpace(value))
			if !found || err != nil || duration <= 0 {
				t.Errorf("INFO body = %q; want signal %q and positive duration", got, digit)
			}
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}

	select {
	case server := <-incoming:
		peerSIPInfo(t, ctx, server, server.RemoteContact().Address, "application/dtmf-relay", "Signal=7\r\nDuration=120\r\n", 200)
		requireSIPInfoDigit(t, ctx, inst, client, "", '7')
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}

func TestSIPInfoDTMFBoundsQueueAndDiscardsItOnClose(t *testing.T) {
	ctx, inst := newSIPInfoManagedListener(t, "udp")
	peer, _, _ := newSIPInfoPeer(t, ctx, "udp", nil)
	client, server := establishSIPInfoCall(t, ctx, peer, inst)
	addr := client.RemoteContact().Address
	full := false
	for range 128 {
		info := makeSIPInfoRequest(addr, "application/dtmf", "1")
		res, err := client.Do(ctx, info)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode == 503 {
			full = true
			break
		}
		requireSIPInfoStatus(t, res, nil, 200)
	}
	if !full {
		t.Fatal("undrained SIP INFO queue accepted all requests")
	}
	requireSIPInfoDigit(t, ctx, inst, server, "", '1')
	peerSIPInfo(t, ctx, client, addr, "application/dtmf", "#", 200)
	if err := server.Close(); err != nil {
		t.Fatal(err)
	}
	peerSIPInfo(t, ctx, client, addr, "application/dtmf", "7", 481)
	if digit, err := inst.receiveSIPInfoDTMF(ctx, server, ""); digit != 0 || !errors.Is(err, context.Canceled) {
		t.Fatalf("after dialog close: digit = %q, err = %v; want cancellation", digit, err)
	}
}

func makeSIPInfoRequest(addr sip.Uri, mediaType, body string) *sip.Request {
	req := sip.NewRequest(sip.INFO, addr)
	if mediaType != "" {
		req.AppendHeader(sip.NewHeader("Content-Type", mediaType))
	}
	req.SetBody([]byte(body))
	return req
}

func peerSIPInfo(t *testing.T, ctx context.Context, dialog diago.DialogSession, addr sip.Uri, mediaType, body string, want int) *sip.Request {
	t.Helper()
	req := makeSIPInfoRequest(addr, mediaType, body)
	res, err := dialog.Do(ctx, req)
	requireSIPInfoStatus(t, res, err, want)
	return req
}

func requireSIPInfoStatus(t *testing.T, res *sip.Response, err error, want int) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != want {
		t.Fatalf("response = %s; want %d", res.StartLine(), want)
	}
}

func requireSIPInfoDigit(t *testing.T, ctx context.Context, inst *ManagedInstance, dialog diago.DialogSession, expected string, want rune) {
	t.Helper()
	got, err := inst.receiveSIPInfoDTMF(ctx, dialog, expected)
	if err != nil || got != want {
		t.Fatalf("digit = %q, err = %v; want %q", got, err, want)
	}
}

func newSIPInfoManagedListener(t *testing.T, transport string) (context.Context, *ManagedInstance) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	inst := &ManagedInstance{
		Config:     SipInstanceConfig{PBXTransport: transport},
		SIPUA:      newSIPInfoTestUA(t),
		incomingCh: make(chan incomingCall, 4),
	}
	t.Cleanup(func() {
		cancel()
		inst.sipInfo.close()
	})
	inst.initDiago(nil, diago.WithTransport(diago.Transport{Transport: transport, BindHost: "127.0.0.1", RewriteContact: true}))
	if err := inst.serve(ctx); err != nil {
		t.Fatal(err)
	}
	inst.Port = boundSIPInfoContact(t, inst.UA, transport).Port
	return ctx, inst
}

func newSIPInfoPeer(t *testing.T, ctx context.Context, transport string, middleware func(sipgo.RequestHandler) sipgo.RequestHandler) (*diago.Diago, sip.Uri, <-chan *diago.DialogServerSession) {
	t.Helper()
	peer := diago.NewDiago(newSIPInfoTestUA(t),
		diago.WithTransport(diago.Transport{Transport: transport, BindHost: "127.0.0.1"}),
		diago.WithServerRequestMiddleware(middleware),
	)
	answered := make(chan *diago.DialogServerSession, 1)
	if err := peer.ServeBackground(ctx, func(dialog *diago.DialogServerSession) {
		if _, err := dialog.Answer(diago.AnswerOptions{}); err != nil {
			t.Error(err)
			return
		}
		answered <- dialog
		select {
		case <-ctx.Done():
		case <-dialog.Context().Done():
		}
	}); err != nil {
		t.Fatal(err)
	}
	addr := boundSIPInfoContact(t, peer, transport)
	addr.User = "402"
	return peer, addr, answered
}

func newSIPInfoTestUA(t *testing.T) *sipgo.UserAgent {
	t.Helper()
	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ua.Close() })
	return ua
}

func boundSIPInfoContact(t *testing.T, dg *diago.Diago, transport string) sip.Uri {
	t.Helper()
	probe, err := dg.NewDialog(sip.Uri{Scheme: "sip", Host: "127.0.0.1"}, diago.NewDialogOptions{Transport: transport})
	if err != nil {
		t.Fatal(err)
	}
	contact := probe.UA.ContactHDR.Address
	if err := probe.Close(); err != nil {
		t.Fatal(err)
	}
	return contact
}

func establishSIPInfoCall(t *testing.T, ctx context.Context, peer *diago.Diago, inst *ManagedInstance) (*diago.DialogClientSession, *diago.DialogServerSession) {
	t.Helper()
	recipient := sip.Uri{Scheme: "sip", User: "401", Host: "127.0.0.1", Port: inst.Port}
	client, err := peer.NewDialog(recipient, diago.NewDialogOptions{Transport: inst.Config.PBXTransport})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })
	answered := make(chan error, 1)
	incoming := make(chan *diago.DialogServerSession, 1)
	go func() {
		select {
		case call := <-inst.incomingCh:
			incoming <- call.dialog
			m, err := call.dialog.Answer(diago.AnswerOptions{})
			if err == nil {
				inst.bindSIPInfoMedia(call.dialog, m)
			}
			answered <- err
		case <-ctx.Done():
			answered <- ctx.Err()
		}
	}()
	if _, err := client.Invite(ctx, diago.InviteClientOptions{}); err != nil {
		t.Fatal(err)
	}
	if err := client.Ack(ctx); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-answered:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	server := <-incoming
	t.Cleanup(func() { _ = server.Hangup(ctx) })
	return client, server
}
