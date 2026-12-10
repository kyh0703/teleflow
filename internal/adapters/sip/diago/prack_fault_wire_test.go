package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func TestManagedUASRejectsWrongPRACKOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(ports.WithPRACKChecks(t.Context()), 4*time.Second)
	defer cancel()
	local := ringGroupLoopbackPorts(t)
	peer := prackWireSocket(t, ctx)
	receiver := &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: local[2]}
	ex, _ := newCorrelationWireExecutor(t, ctx, local[0], SipInstanceConfig{
		ID: "receiver", DN: "200", UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: receiver.Port,
	})
	invite := prackWireInvite(peer, receiver, "mismatched-rack-wire")
	writePRACKWire(t, peer, receiver, invite)
	if err := ex.executeIncoming(ctx, "receiver", &GraphNode{}, 3*time.Second); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- ex.executeRinging(ctx, "receiver", &GraphNode{}) }()
	first := readPRACKWireResponse(t, peer, sip.INVITE, 180)
	rseq := first.GetHeader("RSeq")
	if rseq == nil {
		t.Fatalf("first provisional response is not reliable: %s", first)
	}
	rack := rseq.Value() + " 0 INVITE"
	for _, tc := range []struct {
		tag, branch, rack string
		code              int
	}{
		{"", "malformed", "+" + rack, 400},
		{"other-fork", "wrong-fork", rack, 481},
		{"", "wrong-cseq", rseq.Value() + " 1 INVITE", 481},
		{"", "wrong-method", rseq.Value() + " 0 invite", 481},
	} {
		request := prackWireRequest(invite, first, sip.PRACK, 1, tc.branch)
		if tc.tag != "" {
			request.To().Params.Add("tag", tc.tag)
		}
		request.AppendHeader(sip.NewHeader("RAck", tc.rack))
		writePRACKWire(t, peer, receiver, request)
		readPRACKWireResponse(t, peer, sip.PRACK, tc.code)
	}
	select {
	case err := <-done:
		t.Fatalf("Ringing advanced without a matching PRACK: %v", err)
	default:
	}
	retry := readPRACKWireResponse(t, peer, sip.INVITE, 180)
	if retry.GetHeader("RSeq").Value() != rseq.Value() || retry.To().Value() != first.To().Value() {
		t.Fatalf("retransmission changed the reliable provisional identity: %s", retry)
	}
	request := prackWireRequest(invite, first, sip.PRACK, 1, "correct-prack")
	request.AppendHeader(sip.NewHeader("RAck", rack))
	writePRACKWire(t, peer, receiver, request)
	readPRACKWireResponse(t, peer, sip.PRACK, 200)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	writePRACKWire(t, peer, receiver, request)
	readPRACKWireResponse(t, peer, sip.PRACK, 200)
	stale := prackWireRequest(invite, first, sip.PRACK, 2, "stale-prack")
	stale.AppendHeader(sip.NewHeader("RAck", rack))
	writePRACKWire(t, peer, receiver, stale)
	readPRACKWireResponse(t, peer, sip.PRACK, 481)
	cancelReq := prackWireRequest(invite, first, sip.CANCEL, 0, "invite-prack-test")
	cancelReq.To().Params.Remove("tag")
	writePRACKWire(t, peer, receiver, cancelReq)
	readPRACKWireResponse(t, peer, sip.CANCEL, 200)
	failed := readPRACKWireResponse(t, peer, sip.INVITE, 487)
	writePRACKWire(t, peer, receiver, prackWireRequest(invite, failed, sip.ACK, 0, "invite-prack-test"))
}

func TestManagedUACForkPRACKOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(ports.WithPRACKChecks(t.Context()), 4*time.Second)
	defer cancel()
	peer, loose, strict := prackWireSocket(t, ctx), prackWireSocket(t, ctx), prackWireSocket(t, ctx)
	listener := peer.LocalAddr().(*net.UDPAddr)
	local := ringGroupLoopbackPorts(t)
	ex, _ := newCorrelationWireExecutor(t, ctx, listener.Port, SipInstanceConfig{
		ID: "caller", DN: "100", Codecs: []string{"PCMU"}, UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: local[1],
	})
	if err := ex.executeMakeCall(ctx, "caller", &GraphNode{TargetURI: fmt.Sprintf("sip:200@%s", listener), Timeout: 4 * time.Second}); err != nil {
		t.Fatal(err)
	}
	invite, caller := readCorrelationWireRequest(t, peer, sip.INVITE)
	if invite.GetHeader("Supported").Value() != "100rel" {
		t.Fatalf("initial INVITE did not advertise 100rel: %s", invite)
	}
	forkA := prackWireProvisional(invite, "fork-a", 180, "12", peer)
	routeA := fmt.Sprintf("<sip:proxy@%s;lr>", loose.LocalAddr())
	forkA.AppendHeader(sip.NewHeader("Record-Route", "<sip:downstream@invalid.example;lr>, "+routeA))
	writePRACKWire(t, peer, caller, forkA)
	prackA, addr := readCorrelationWireRequest(t, loose, sip.PRACK)
	assertPRACKWireRequest(t, invite, prackA, "fork-a", "12", 1, "target", listener.Port)
	routes := prackA.GetHeaders("Route")
	if len(routes) != 2 || routes[0].Value() != routeA || routes[1].Value() != "<sip:downstream@invalid.example;lr>" {
		t.Fatalf("loose routing did not reverse the early dialog route set: %v", routes)
	}
	writePRACKWire(t, loose, addr, sip.NewResponseFromRequest(prackA, 200, "OK", nil))
	for range 12 {
		writePRACKWire(t, peer, caller, forkA)
	}
	gap := prackWireProvisional(invite, "fork-a", 180, "14", peer)
	writePRACKWire(t, peer, caller, gap)
	malformed := prackWireProvisional(invite, "fork-a", 180, "13", peer)
	malformed.AppendHeader(sip.NewHeader("rseq", "13"))
	writePRACKWire(t, peer, caller, malformed)

	forkB := prackWireProvisional(invite, "fork-b", 180, "12", peer)
	contactB := fmt.Sprintf("<sip:target@%s>", listener)
	forkB.AppendHeader(sip.NewHeader("Record-Route", fmt.Sprintf("<sip:strict@%s>", strict.LocalAddr())))
	writePRACKWire(t, peer, caller, forkB)
	prackB, addr := readCorrelationWireRequest(t, strict, sip.PRACK)
	assertPRACKWireRequest(t, invite, prackB, "fork-b", "12", 1, "strict", strict.LocalAddr().(*net.UDPAddr).Port)
	if routes := prackB.GetHeaders("Route"); len(routes) != 1 || routes[0].Value() != contactB {
		t.Fatalf("strict routing did not append the remote target to the route set: %v", routes)
	}
	writePRACKWire(t, strict, addr, sip.NewResponseFromRequest(prackB, 200, "OK", nil))

	next := prackWireProvisional(invite, "fork-a", 180, "13", peer)
	writePRACKWire(t, peer, caller, next)
	nextPRACK, addr := readCorrelationWireRequest(t, loose, sip.PRACK)
	assertPRACKWireRequest(t, invite, nextPRACK, "fork-a", "13", 2, "target", listener.Port)
	writePRACKWire(t, loose, addr, sip.NewResponseFromRequest(nextPRACK, 200, "OK", nil))
	body := []byte(fmt.Sprintf("v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=sendrecv\r\n", listener.Port))
	answer := sip.NewSDPResponseFromRequest(invite, body)
	answer.To().Params.Add("tag", "fork-b")
	answer.AppendHeader(sip.NewHeader("Contact", contactB))
	writePRACKWire(t, peer, caller, answer)
	ack, _ := readCorrelationWireRequest(t, peer, sip.ACK)
	if ack.CSeq().SeqNo != invite.CSeq().SeqNo || ack.To().Value() != answer.To().Value() {
		t.Fatalf("final ACK lost the winning fork or original CSeq: %s", ack)
	}
	if err := ex.executeConnected(ctx, "caller", &GraphNode{}, 2*time.Second); err != nil {
		t.Fatal(err)
	}
	finished := make(chan error, 1)
	go func() { finished <- ex.executeRelease(ctx, "caller", &GraphNode{}) }()
	bye, addr := readCorrelationWireRequest(t, peer, sip.BYE)
	if bye.CSeq().SeqNo != invite.CSeq().SeqNo+2 {
		t.Fatalf("CSeq included PRACKs from a losing fork: %s", bye)
	}
	writePRACKWire(t, peer, addr, sip.NewResponseFromRequest(bye, 200, "OK", nil))
	select {
	case err := <-finished:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if err := loose.SetReadDeadline(time.Now().Add(75 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	var discard [2048]byte
	if n, _, err := loose.ReadFromUDP(discard[:]); !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("duplicate or invalid provisional emitted an extra PRACK: %s (%v)", discard[:n], err)
	}
}

func TestManagedReliableInviteFailureOnWire(t *testing.T) {
	for _, tc := range []struct {
		name         string
		optIn, audio bool
		code         int
	}{
		{"required extension without opt-in", false, false, 420},
		{"reliable early media with delayed offer", true, true, 488},
		{"cancelled PRACK wait", true, false, 500},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
			defer cancel()
			if tc.optIn {
				ctx = ports.WithPRACKChecks(ctx)
			}
			local := ringGroupLoopbackPorts(t)
			peer := prackWireSocket(t, ctx)
			receiver := &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: local[2]}
			ex, _ := newCorrelationWireExecutor(t, ctx, local[0], SipInstanceConfig{
				ID: "receiver", DN: "200", UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: receiver.Port,
			})
			invite := prackWireInvite(peer, receiver, "prack-invite-failure")
			invite.AppendHeader(sip.NewHeader("Require", "100rel"))
			writePRACKWire(t, peer, receiver, invite)
			var done chan error
			if tc.optIn {
				if err := ex.executeIncoming(ctx, "receiver", &GraphNode{}, 2*time.Second); err != nil {
					t.Fatal(err)
				}
				wait, cancelWait := context.WithCancel(ctx)
				defer cancelWait()
				node := &GraphNode{}
				if tc.audio {
					node.FilePath = prackAudioFixture(t)
				}
				done = make(chan error, 1)
				go func() { done <- ex.executeRinging(wait, "receiver", node) }()
				if !tc.audio {
					readPRACKWireResponse(t, peer, sip.INVITE, 180)
					cancelWait()
				}
			}
			failure := readPRACKWireResponse(t, peer, sip.INVITE, tc.code)
			if !tc.optIn {
				unsupported := failure.GetHeader("Unsupported")
				if unsupported == nil || unsupported.Value() != "100rel" {
					t.Fatalf("420 did not identify the unsupported extension: %s", failure)
				}
			}
			writePRACKWire(t, peer, receiver, prackWireRequest(invite, failure, sip.ACK, 0, "invite-prack-test"))
			if done != nil {
				select {
				case err := <-done:
					if err == nil || !tc.audio && !errors.Is(err, context.Canceled) {
						t.Fatalf("expected failed reliable Ringing, got %v", err)
					}
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				}
			}
		})
	}
}

func prackWireSocket(t *testing.T, ctx context.Context) *net.UDPConn {
	t.Helper()
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	return conn
}

func prackWireInvite(peer *net.UDPConn, dest *net.UDPAddr, id string) *sip.Request {
	source := peer.LocalAddr().(*net.UDPAddr)
	recipient := sip.Uri{Scheme: "sip", User: "200", Host: dest.IP.String(), Port: dest.Port}
	caller := sip.Uri{Scheme: "sip", User: "100", Host: source.IP.String(), Port: source.Port}
	req := sip.NewRequest(sip.INVITE, recipient)
	callID, forwards := sip.CallIDHeader(id), sip.MaxForwardsHeader(70)
	via := &sip.ViaHeader{ProtocolName: "SIP", ProtocolVersion: "2.0", Transport: "UDP", Host: source.IP.String(), Port: source.Port}
	via.Params.Add("branch", "z9hG4bK-invite-prack-test")
	via.Params.Add("rport", "")
	from := &sip.FromHeader{Address: caller}
	from.Params.Add("tag", "prack-caller")
	req.AppendHeader(via)
	req.AppendHeader(from)
	req.AppendHeader(&sip.ToHeader{Address: recipient})
	req.AppendHeader(&callID)
	req.AppendHeader(&sip.CSeqHeader{SeqNo: 0, MethodName: sip.INVITE})
	req.AppendHeader(&forwards)
	req.AppendHeader(&sip.ContactHeader{Address: caller})
	req.AppendHeader(sip.NewHeader("Supported", "timer, 100REL"))
	req.SetBody(nil)
	return req
}

func prackWireRequest(invite *sip.Request, res *sip.Response, method sip.RequestMethod, seq uint32, branch string) *sip.Request {
	req := sip.NewRequest(method, invite.Recipient)
	via := sip.HeaderClone(invite.Via()).(*sip.ViaHeader)
	via.Params.Add("branch", "z9hG4bK-"+branch)
	req.AppendHeader(via)
	req.AppendHeader(sip.HeaderClone(invite.From()))
	req.AppendHeader(sip.HeaderClone(res.To()))
	req.AppendHeader(sip.HeaderClone(invite.CallID()))
	req.AppendHeader(sip.HeaderClone(invite.MaxForwards()))
	req.AppendHeader(&sip.CSeqHeader{SeqNo: seq, MethodName: method})
	req.SetBody(nil)
	return req
}

func prackWireProvisional(invite *sip.Request, tag string, code int, rseq string, contact *net.UDPConn) *sip.Response {
	res := sip.NewResponseFromRequest(invite, code, "Ringing", nil)
	res.To().Params.Add("tag", tag)
	res.AppendHeader(sip.NewHeader("Contact", fmt.Sprintf("<sip:target@%s>", contact.LocalAddr())))
	res.AppendHeader(sip.NewHeader("Require", "100rel"))
	res.AppendHeader(sip.NewHeader("RSeq", rseq))
	return res
}

func writePRACKWire(t *testing.T, from *net.UDPConn, to *net.UDPAddr, msg sip.Message) {
	t.Helper()
	if _, err := from.WriteToUDP([]byte(msg.String()), to); err != nil {
		t.Fatal(err)
	}
}

func readPRACKWireResponse(t *testing.T, socket *net.UDPConn, method sip.RequestMethod, code int) *sip.Response {
	t.Helper()
	var packet [4096]byte
	for {
		n, _, err := socket.ReadFromUDP(packet[:])
		if err != nil {
			t.Fatalf("read %d %s: %v", code, method, err)
		}
		message, err := sip.ParseMessage(packet[:n])
		if err != nil {
			t.Fatal(err)
		}
		res, ok := message.(*sip.Response)
		if !ok {
			t.Fatalf("expected %d %s, got %s", code, method, message)
		}
		if res.CSeq().MethodName == method && res.StatusCode != 100 {
			if res.StatusCode != code {
				t.Fatalf("expected %d %s, got %s", code, method, res)
			}
			return res
		}
	}
}

func assertPRACKWireRequest(t *testing.T, invite, req *sip.Request, tag, rseq string, offset uint32, user string, port int) {
	t.Helper()
	rack := fmt.Sprintf("%s %d INVITE", rseq, invite.CSeq().SeqNo)
	if actual, _ := req.To().Params.Get("tag"); actual != tag || req.Recipient.User != user || req.Recipient.Port != port ||
		req.CSeq().SeqNo != invite.CSeq().SeqNo+offset || req.GetHeader("RAck").Value() != rack ||
		req.CallID().Value() != invite.CallID().Value() || req.From().Value() != invite.From().Value() {
		t.Fatalf("expected fork %s, CSeq +%d, RAck %s, target %s:%d; got %s", tag, offset, rack, user, port, req)
	}
}
