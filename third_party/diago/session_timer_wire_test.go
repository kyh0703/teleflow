package diago

import (
	"bytes"
	"context"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

const sessionTimerPeerSDP = "v=0\r\no=- 777 778 IN IP4 127.0.0.1\r\ns=loopback\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 43102 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=sendrecv\r\n"

func TestSessionTimerRetriesDigestAndInDialog422OnWire(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), sip.T2+3*time.Second)
	defer cancel()
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	deadline, _ := ctx.Deadline()
	if err := peer.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatal(err)
	}
	defer ua.Close()
	dg := NewDiago(ua, WithTransport(Transport{Transport: "udp", BindHost: "127.0.0.1"}))
	if err := dg.ServeBackground(ctx, func(*DialogServerSession) {}); err != nil {
		t.Fatal(err)
	}
	var target sip.Uri
	if err := sip.ParseUri(fmt.Sprintf("sip:peer@%s", peer.LocalAddr()), &target); err != nil {
		t.Fatal(err)
	}
	dialog, err := dg.NewDialog(target, NewDialogOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer dialog.Close()
	ticks := make(chan func(), 4)
	dialog.EnableSessionTimer(ctx, SessionTimerOptions{Refresher: "uac", Method: sip.UPDATE, Schedule: func(_ time.Duration, fire func()) func() {
		ticks <- fire
		return func() {}
	}})
	connected := make(chan error, 1)
	go func() {
		if _, err := dialog.Invite(ctx, InviteClientOptions{Username: "loopback", Password: "correct"}); err != nil {
			connected <- err
			return
		}
		connected <- dialog.Ack(ctx)
	}()

	invite1, addr := readSessionTimerRequest(t, peer, sip.INVITE)
	assertSessionTimerHeader(t, invite1, "Session-Expires", "90;refresher=uac")
	challenge := sip.NewHeader("WWW-Authenticate", `Digest realm="loopback", nonce="first-challenge", algorithm=MD5`)
	res := sendSessionTimerResponse(t, peer, addr, invite1, 401, nil, challenge)
	ack, _ := readSessionTimerRequest(t, peer, sip.ACK)
	assertSessionTimerFailureACK(t, invite1, res, ack)
	invite2, _ := readSessionTimerRequest(t, peer, sip.INVITE)
	assertSessionTimerRetry(t, invite1, invite2)
	if invite2.GetHeader("Authorization") == nil {
		t.Fatal("no credentials on challenged INVITE")
	}
	res = sendSessionTimerResponse(t, peer, addr, invite2, 422, nil, sip.NewHeader("Min-SE", "120"))
	ack, _ = readSessionTimerRequest(t, peer, sip.ACK)
	assertSessionTimerFailureACK(t, invite2, res, ack)
	invite3, _ := readSessionTimerRequest(t, peer, sip.INVITE)
	assertSessionTimerRetry(t, invite2, invite3)
	assertSessionTimerHeader(t, invite3, "Session-Expires", "120;refresher=uac")
	assertSessionTimerHeader(t, invite3, "Min-SE", "120")
	challenge = sip.NewHeader("WWW-Authenticate", `Digest realm="loopback", nonce="second-challenge", algorithm=MD5`)
	res = sendSessionTimerResponse(t, peer, addr, invite3, 401, nil, challenge)
	ack, _ = readSessionTimerRequest(t, peer, sip.ACK)
	assertSessionTimerFailureACK(t, invite3, res, ack)
	invite4, _ := readSessionTimerRequest(t, peer, sip.INVITE)
	assertSessionTimerRetry(t, invite3, invite4)
	if invite4.GetHeader("Authorization") == nil {
		t.Fatal("new challenge after 422 did not receive credentials")
	}
	answer := sendSessionTimerResponse(t, peer, addr, invite4, 200, []byte(sessionTimerPeerSDP), sip.NewHeader("Session-Expires", "120;refresher=uac"), sip.NewHeader("Allow", "INVITE, ACK, BYE"))
	ack, _ = readSessionTimerRequest(t, peer, sip.ACK)
	if ack.CSeq().SeqNo != invite4.CSeq().SeqNo || ack.To().Value() != answer.To().Value() {
		t.Fatalf("wrong initial 2xx ACK: %s", ack)
	}
	select {
	case err := <-connected:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	var fire func()
	select {
	case fire = <-ticks:
	case <-ctx.Done():
		t.Fatal("no scheduled refresh")
	}
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		fire()
	}()
	refresh, _ := readSessionTimerRequest(t, peer, sip.INVITE)
	if refresh.To().Value() != answer.To().Value() || refresh.CSeq().SeqNo != invite4.CSeq().SeqNo+1 || len(refresh.Body()) == 0 {
		t.Fatalf("unexpected fallback re-INVITE: %s", refresh)
	}
	if !bytes.Equal(refresh.Body(), invite4.Body()) {
		t.Fatalf("timer-only refresh changed the existing SDP offer/version: %s", refresh.Body())
	}
	assertSessionTimerHeader(t, refresh, "Session-Expires", "120;refresher=uac")
	res = sendSessionTimerResponse(t, peer, addr, refresh, 422, nil, sip.NewHeader("Min-SE", "150"))
	ack, _ = readSessionTimerRequest(t, peer, sip.ACK)
	assertSessionTimerFailureACK(t, refresh, res, ack)
	retry, _ := readSessionTimerRequest(t, peer, sip.INVITE)
	assertSessionTimerRetry(t, refresh, retry)
	assertSessionTimerHeader(t, retry, "Session-Expires", "150;refresher=uac")
	assertSessionTimerHeader(t, retry, "Min-SE", "150")
	if _, err := peer.WriteToUDP([]byte(res.String()), addr); err != nil {
		t.Fatal(err)
	}
	accepted := sendSessionTimerResponse(t, peer, addr, retry, 200, []byte(sessionTimerPeerSDP), sip.NewHeader("Session-Expires", "150;refresher=uac"))
	ack, _ = readSessionTimerRequest(t, peer, sip.ACK)
	if ack.CSeq().SeqNo != retry.CSeq().SeqNo || ack.To().Value() != retry.To().Value() || sessionTimerBranch(ack) == sessionTimerBranch(retry) {
		t.Fatalf("wrong refresh 2xx ACK: %s", ack)
	}
	refreshAck := ack.String()
	ack, _ = readSessionTimerRequest(t, peer, sip.ACK)
	assertSessionTimerFailureACK(t, refresh, res, ack)
	select {
	case <-finished:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if _, err := peer.WriteToUDP([]byte(accepted.String()), addr); err != nil {
		t.Fatal(err)
	}
	ack, _ = readSessionTimerRequest(t, peer, sip.ACK)
	if ack.String() != refreshAck {
		t.Fatal("timer refresh 2xx retransmission did not receive the same ACK")
	}
}

func readSessionTimerRequest(t *testing.T, peer *net.UDPConn, method sip.RequestMethod) (*sip.Request, *net.UDPAddr) {
	t.Helper()
	var buf [4096]byte
	n, addr, err := peer.ReadFromUDP(buf[:])
	if err != nil {
		t.Fatalf("read %s: %v", method, err)
	}
	msg, err := sip.ParseMessage(buf[:n])
	if err != nil {
		t.Fatal(err)
	}
	request, ok := msg.(*sip.Request)
	if !ok || request.Method != method {
		t.Fatalf("want %s, got %s", method, msg)
	}
	return request, addr
}

func sendSessionTimerResponse(t *testing.T, peer *net.UDPConn, addr *net.UDPAddr, req *sip.Request, code int, body []byte, headers ...sip.Header) *sip.Response {
	t.Helper()
	res := sip.NewResponseFromRequest(req, code, "Loopback", body)
	if !req.To().Params.Has("tag") {
		res.To().Params.Add("tag", "timer-peer")
	}
	if body != nil {
		res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		res.AppendHeader(sip.NewHeader("Contact", fmt.Sprintf("<sip:peer@%s>", peer.LocalAddr())))
	}
	for _, h := range headers {
		res.AppendHeader(h)
	}
	if _, err := peer.WriteToUDP([]byte(res.String()), addr); err != nil {
		t.Fatal(err)
	}
	return res
}

func assertSessionTimerHeader(t *testing.T, req *sip.Request, name, want string) {
	t.Helper()
	if h := req.GetHeader(name); h == nil || h.Value() != want {
		t.Fatalf("wrong %s (want %q): %s", name, want, req)
	}
}

func sessionTimerBranch(req *sip.Request) string {
	value, _ := req.Via().Params.Get("branch")
	return value
}

func assertSessionTimerFailureACK(t *testing.T, invite *sip.Request, res *sip.Response, ack *sip.Request) {
	t.Helper()
	if sessionTimerBranch(ack) != sessionTimerBranch(invite) || ack.CSeq().SeqNo != invite.CSeq().SeqNo || ack.To().Value() != res.To().Value() || ack.From().Value() != invite.From().Value() || ack.CallID().Value() != invite.CallID().Value() {
		t.Fatalf("wrong non-2xx ACK for %s: %s", res.StartLine(), ack)
	}
}

func assertSessionTimerRetry(t *testing.T, first, retry *sip.Request) {
	t.Helper()
	if retry.CSeq().SeqNo != first.CSeq().SeqNo+1 || sessionTimerBranch(first) == sessionTimerBranch(retry) || first.From().Value() != retry.From().Value() || first.To().Value() != retry.To().Value() || first.CallID().Value() != retry.CallID().Value() {
		t.Fatalf("retry did not preserve original identity and advance the transaction:\n%s\n%s", first, retry)
	}
}
