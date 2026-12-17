package sipgo

import (
	"context"
	"errors"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
)

func TestInviteForkAcknowledgesEveryAnsweredDialog(t *testing.T) {
	proxy, winner, loser := inviteWireSocket(t), inviteWireSocket(t), inviteWireSocket(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	dialog := startWireInvite(t, ctx, proxy)
	invite, source := readInviteWireRequest(t, proxy, sip.INVITE)
	answered := make(chan error, 1)
	go func() { answered <- dialog.WaitAnswer(ctx, AnswerOptions{}) }()
	writeInviteWireResponse(t, proxy, source, invite, 200, "winner", winner)
	if err := <-answered; err != nil {
		t.Fatal(err)
	}
	writeInviteWireResponse(t, proxy, source, invite, 200, "loser", loser)
	loserACK := assertInviteWireACK(t, loser, invite, "loser")
	bye, from := readInviteWireRequest(t, loser, sip.BYE)
	if bye.To().Params.GetOr("tag", "") != "loser" || bye.CSeq().SeqNo != invite.CSeq().SeqNo+1 {
		t.Fatalf("wrong fork BYE: %s", bye.StartLine())
	}
	writeInviteWireResponse(t, loser, from, bye, 200, "loser", nil)
	if err := dialog.Ack(ctx); err != nil {
		t.Fatal(err)
	}
	assertInviteWireACK(t, winner, invite, "winner")
	writeInviteWireResponse(t, proxy, source, invite, 200, "loser", loser)
	if resend := assertInviteWireACK(t, loser, invite, "loser"); resend.Via().Value() != loserACK.Via().Value() {
		t.Fatal("fork ACK retransmission changed its Via")
	}
	writeInviteWireResponse(t, proxy, source, invite, 200, "winner", winner)
	assertInviteWireACK(t, winner, invite, "winner")
}

func TestInviteForkCleanupUsesStrictRecordRoute(t *testing.T) {
	proxy, first, next, winner, loser := inviteWireSocket(t), inviteWireSocket(t), inviteWireSocket(t), inviteWireSocket(t), inviteWireSocket(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	dialog := startWireInvite(t, ctx, proxy)
	invite, source := readInviteWireRequest(t, proxy, sip.INVITE)
	answered := make(chan error, 1)
	go func() { answered <- dialog.WaitAnswer(ctx, AnswerOptions{}) }()
	writeInviteWireResponse(t, proxy, source, invite, 200, "winner", winner)
	if err := <-answered; err != nil {
		t.Fatal(err)
	}
	if err := dialog.Ack(ctx); err != nil {
		t.Fatal(err)
	}
	assertInviteWireACK(t, winner, invite, "winner")
	strictHop := fmt.Sprintf("sip:first@%s", first.LocalAddr())
	nextHop := fmt.Sprintf("sip:next@%s;lr", next.LocalAddr())
	remote := fmt.Sprintf("sip:loser@%s", loser.LocalAddr())
	writeInviteWireResponse(t, proxy, source, invite, 200, "loser", loser,
		sip.NewHeader("Record-Route", "<"+nextHop+">"),
		sip.NewHeader("Record-Route", "<"+strictHop+">"))
	check := func(req *sip.Request, seq uint32) {
		t.Helper()
		routes := req.GetHeaders("Route")
		if req.Recipient.String() != strictHop || len(routes) != 2 || routes[0].Value() != "<"+nextHop+">" || routes[1].Value() != "<"+remote+">" ||
			req.CSeq().SeqNo != seq || req.To().Params.GetOr("tag", "") != "loser" {
			t.Fatalf("incorrect strict route for %s: %s", req.Method, req.String())
		}
	}
	ack, _ := readInviteWireRequest(t, first, sip.ACK)
	check(ack, invite.CSeq().SeqNo)
	bye, from := readInviteWireRequest(t, first, sip.BYE)
	check(bye, invite.CSeq().SeqNo+1)
	writeInviteWireResponse(t, first, from, bye, 200, "loser", nil)
}

func TestInviteSuccessCrossingCancelIsAcknowledgedAndReleased(t *testing.T) {
	proxy, peer := inviteWireSocket(t), inviteWireSocket(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dialog := startWireInvite(t, ctx, proxy)
	invite, source := readInviteWireRequest(t, proxy, sip.INVITE)
	answered := make(chan error, 1)
	go func() {
		answered <- dialog.WaitAnswer(ctx, AnswerOptions{OnResponse: func(r *sip.Response) error {
			if r.StatusCode == 180 {
				cancel()
			}
			return nil
		}})
	}()
	writeInviteWireResponse(t, proxy, source, invite, 180, "late", nil)
	cancelRequest, cancelSource := readInviteWireRequest(t, proxy, sip.CANCEL)
	if cancelRequest.CSeq().SeqNo != invite.CSeq().SeqNo || cancelRequest.CSeq().MethodName != sip.CANCEL || cancelRequest.MaxForwards() == nil ||
		cancelRequest.Via().Params.GetOr("branch", "") != invite.Via().Params.GetOr("branch", "") {
		t.Fatal("CANCEL did not match the original INVITE transaction")
	}
	writeInviteWireResponse(t, proxy, source, invite, 200, "late", peer)
	assertInviteWireACK(t, peer, invite, "late")
	bye, byeSource := readInviteWireRequest(t, peer, sip.BYE)
	if bye.To().Params.GetOr("tag", "") != "late" {
		t.Fatal("BYE did not target the cancelled INVITE's successful dialog")
	}
	writeInviteWireResponse(t, peer, byeSource, bye, 200, "late", nil)
	writeInviteWireResponse(t, proxy, cancelSource, cancelRequest, 481, "late", nil)
	select {
	case err := <-answered:
		if !errors.Is(err, context.Canceled) || dialog.LoadState() == sip.DialogStateConfirmed {
			t.Fatalf("expected cancelled attempt with no confirmed app dialog: state=%v err=%v", dialog.LoadState(), err)
		}
	case <-time.After(time.Second):
		t.Fatal("INVITE cancellation did not finish")
	}
}

func TestInviteCancelledBeforeProvisionalStillReleasesSuccessfulFinal(t *testing.T) {
	proxy, peer := inviteWireSocket(t), inviteWireSocket(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dialog := startWireInvite(t, ctx, proxy)
	invite, source := readInviteWireRequest(t, proxy, sip.INVITE)
	cancel()
	answered := make(chan error, 1)
	go func() { answered <- dialog.WaitAnswer(ctx, AnswerOptions{}) }()
	writeInviteWireResponse(t, proxy, source, invite, 200, "early-final", peer)
	assertInviteWireACK(t, peer, invite, "early-final")
	bye, from := readInviteWireRequest(t, peer, sip.BYE)
	writeInviteWireResponse(t, peer, from, bye, 200, "early-final", nil)
	select {
	case err := <-answered:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected cancelled attempt, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("cancel did not finish after the final response")
	}
	if err := proxy.SetReadDeadline(time.Now().Add(20 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	var b [4096]byte
	if n, _, err := proxy.ReadFromUDP(b[:]); err == nil {
		t.Fatalf("sent traffic after an INVITE completed without provisional response: %q", b[:n])
	}
}

func startWireInvite(t *testing.T, ctx context.Context, proxy *net.UDPConn) *DialogClientSession {
	t.Helper()
	ua, err := NewUA()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ua.Close() })
	client, err := NewClient(ua, WithClientNAT())
	if err != nil {
		t.Fatal(err)
	}
	dialer := DialogUA{Client: client, ContactHDR: sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: "caller", Host: "127.0.0.1"}}}
	dialog, err := dialer.Invite(ctx, sip.Uri{Scheme: "sip", User: "callee", Host: "127.0.0.1", Port: proxy.LocalAddr().(*net.UDPAddr).Port}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return dialog
}

func inviteWireSocket(t *testing.T) *net.UDPConn {
	t.Helper()
	socket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = socket.Close() })
	return socket
}

func readInviteWireRequest(t *testing.T, socket *net.UDPConn, method sip.RequestMethod) (*sip.Request, *net.UDPAddr) {
	t.Helper()
	if err := socket.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var packet [4096]byte
	n, source, err := socket.ReadFromUDP(packet[:])
	if err != nil {
		t.Fatalf("waiting for %s on %s: %v", method, socket.LocalAddr(), err)
	}
	msg, err := sip.ParseMessage(packet[:n])
	if err != nil {
		t.Fatal(err)
	}
	req, ok := msg.(*sip.Request)
	if !ok || req.Method != method {
		t.Fatalf("received %T, want %s request", msg, method)
	}
	return req, source
}

func writeInviteWireResponse(t *testing.T, socket *net.UDPConn, addr *net.UDPAddr, req *sip.Request, status int, tag string, contact *net.UDPConn, headers ...sip.Header) {
	t.Helper()
	res := sip.NewResponseFromRequest(req, status, "Fixture", nil)
	res.To().Params.Add("tag", tag)
	if contact != nil {
		res.AppendHeader(&sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: tag, Host: "127.0.0.1", Port: contact.LocalAddr().(*net.UDPAddr).Port}})
	}
	for _, header := range headers {
		res.AppendHeader(header)
	}
	if _, err := socket.WriteToUDP([]byte(res.String()), addr); err != nil {
		t.Fatal(err)
	}
}

func assertInviteWireACK(t *testing.T, socket *net.UDPConn, invite *sip.Request, tag string) *sip.Request {
	t.Helper()
	ack, _ := readInviteWireRequest(t, socket, sip.ACK)
	if ack.To().Params.GetOr("tag", "") != tag || ack.Recipient.User != tag || ack.CSeq().SeqNo != invite.CSeq().SeqNo {
		t.Fatalf("ACK did not match accepted leg %s: %s", tag, ack.StartLine())
	}
	return ack
}
