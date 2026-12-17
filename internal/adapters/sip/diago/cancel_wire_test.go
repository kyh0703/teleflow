package diago

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type cancelWireCall struct {
	ex     *Executor
	events *TestEventEmitter
	peer   *net.UDPConn
	addr   *net.UDPAddr
	invite *sip.Request
}

func startCancelWireCall(t *testing.T, ctx context.Context) cancelWireCall {
	t.Helper()
	requireUDPNetworking(t)
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = peer.Close() })
	if err := peer.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	ex, events := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port, SipInstanceConfig{ID: "caller", DN: "1001"})
	t.Cleanup(ex.sessions.CloseAll)
	if err := ex.executeMakeCall(ctx, "caller", &GraphNode{Number: "600", CallID: "pending"}); err != nil {
		t.Fatal(err)
	}
	invite, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
	return cancelWireCall{ex, events, peer, addr, invite}
}

func (c cancelWireCall) respond(t *testing.T, req *sip.Request, code int) {
	t.Helper()
	res := sip.NewResponseFromRequest(req, code, sipResponseReasonPhrase(code), nil)
	res.To().Params.Add("tag", "peer")
	if req.IsInvite() && code == 200 {
		res.AppendHeader(&sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: "600", Host: "127.0.0.1", Port: c.peer.LocalAddr().(*net.UDPAddr).Port}})
		res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		res.SetBody(req.Body())
	}
	if _, err := c.peer.WriteToUDP([]byte(res.String()), c.addr); err != nil {
		t.Fatal(err)
	}
}

func (c cancelWireCall) startCancel(ctx context.Context, timeout time.Duration) <-chan error {
	result := make(chan error, 1)
	go func() {
		result <- c.ex.executeCommand(ctx, "caller", &GraphNode{Command: "Cancel", CallID: "pending", Timeout: timeout})
	}()
	return result
}

func (c cancelWireCall) readMatched(t *testing.T, method sip.RequestMethod) *sip.Request {
	t.Helper()
	r, addr := readCorrelationWireRequest(t, c.peer, method)
	if addr.String() != c.addr.String() || r.CallID().Value() != c.invite.CallID().Value() || r.CSeq().SeqNo != c.invite.CSeq().SeqNo ||
		r.CSeq().MethodName != method || r.Via().Params.GetOr("branch", "") != c.invite.Via().Params.GetOr("branch", "") ||
		r.From().Value() != c.invite.From().Value() || r.Recipient.String() != c.invite.Recipient.String() {
		t.Fatalf("%s did not match INVITE: %s", method, r)
	}
	if method == sip.CANCEL && r.To().Value() != c.invite.To().Value() || method == sip.ACK && r.To().Params.GetOr("tag", "") != "peer" {
		t.Fatalf("wrong To on %s: %s", method, r.To())
	}
	return r
}

func TestCancelRequiresBothFinalResponsesOnWire(t *testing.T) {
	for _, tc := range []struct {
		name                   string
		cancelCode, inviteCode int
		inviteFirst            bool
		failure                int
	}{
		{"CANCEL first", 200, 487, false, 0},
		{"INVITE first", 200, 487, true, 0},
		{"CANCEL rejected first", 481, 487, false, 481},
		{"CANCEL rejected after ACK", 481, 487, true, 481},
		{"CANCEL accepted but not OK", 202, 487, false, 202},
		{"INVITE busy", 200, 486, false, 486},
		{"no CANCEL final", 0, 487, true, 0},
		{"no INVITE final", 200, 0, false, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, stop := context.WithTimeout(t.Context(), 3*time.Second)
			defer stop()
			c := startCancelWireCall(t, ctx)
			node := &GraphNode{Command: "Cancel", CallID: "other"}
			if err := c.ex.executeCommand(ctx, "caller", node); err == nil {
				t.Fatal("Cancel accepted a different logical call")
			}
			node.CallID = "pending"
			if err := c.ex.executeCommand(ctx, "other", node); err == nil {
				t.Fatal("Cancel accepted a different instance")
			}
			c.respond(t, c.invite, 100)
			result := c.startCancel(ctx, 300*time.Millisecond)
			cancel := c.readMatched(t, sip.CANCEL)
			if !tc.inviteFirst {
				c.respond(t, cancel, tc.cancelCode)
			}
			if tc.inviteCode != 0 {
				c.respond(t, c.invite, tc.inviteCode)
				c.readMatched(t, sip.ACK)
			}
			if tc.inviteFirst && tc.cancelCode != 0 {
				c.respond(t, cancel, tc.cancelCode)
			}
			err := <-result
			switch {
			case tc.cancelCode == 0 || tc.inviteCode == 0:
				if !errors.Is(err, context.DeadlineExceeded) || ctx.Err() != nil {
					t.Fatalf("missing final: expected Cancel deadline, got %v", err)
				}
			case tc.failure != 0:
				response, ok := errors.AsType[*sipgo.ErrDialogResponse](err)
				if !ok || response.Res.StatusCode != tc.failure {
					t.Fatalf("expected SIP %d, got %v", tc.failure, err)
				}
			default:
				if err != nil {
					t.Fatal(err)
				}
				if _, ok := c.ex.sessions.GetDialog("caller", "pending"); ok {
					t.Fatal("canceled dialog still active")
				}
				if err := c.ex.executeCommand(ctx, "caller", node); err == nil {
					t.Fatal("repeated Cancel succeeded")
				}
				markers := 0
				for _, log := range c.events.GetEventsByName(EventActionLog) {
					if log.Data["level"] == "error" {
						t.Errorf("unexpected cancellation failure: %v", log.Data["message"])
					}
					msg, _ := log.Data["sipMessage"].(map[string]any)
					if log.Data["source"] == "action" && msg["method"] == "CANCEL" {
						markers++
						if msg["responseCode"] != 200 || msg["direction"] != "received" || msg["callId"] != c.invite.CallID().Value() || log.Data["callId"] != "pending" {
							t.Errorf("unmatched cancellation log: %v", log.Data)
						}
					}
				}
				if markers != 1 {
					t.Errorf("expected one cancellation action, got %d", markers)
				}
			}
		})
	}
}

func TestCancelAlertedRequiresActualRingingOnWire(t *testing.T) {
	ctx, stop := context.WithTimeout(t.Context(), 3*time.Second)
	defer stop()
	c := startCancelWireCall(t, ctx)
	c.respond(t, c.invite, 100)
	alerted := &GraphNode{Event: "Alerted", CallID: "pending", Data: map[string]any{"requireRinging": true}, Timeout: 50 * time.Millisecond}
	if err := c.ex.executeEvent(ctx, "caller", alerted); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("100 Trying must not complete Alerted, got %v", err)
	}
	c.respond(t, c.invite, 180)
	alerted.Timeout = time.Second
	if err := c.ex.executeEvent(ctx, "caller", alerted); err != nil {
		t.Fatal(err)
	}
	c.respond(t, c.invite, 180)
	result := c.startCancel(ctx, 0)
	cancel := c.readMatched(t, sip.CANCEL)
	c.respond(t, cancel, 200)
	c.respond(t, c.invite, 487)
	c.readMatched(t, sip.ACK)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
}

func TestCancelLoopbackWaitsForTryingOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, stop := context.WithTimeout(t.Context(), 3*time.Second)
	defer stop()
	ex, events := newCorrelationWireExecutor(t, ctx, 5060,
		SipInstanceConfig{ID: "caller", Kind: "trunk", ANI: "1001", LoopbackPeerID: "receiver"},
		SipInstanceConfig{ID: "receiver", Kind: "trunk"})
	if err := ex.executeMakeCall(ctx, "caller", &GraphNode{Number: "600"}); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeEvent(ctx, "receiver", &GraphNode{Event: "Incoming"}); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeCommand(ctx, "caller", &GraphNode{Command: "Cancel"}); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeEvent(ctx, "receiver", &GraphNode{Event: "Disconnected", Data: map[string]any{"requireCancel": true}}); err != nil {
		t.Fatal(err)
	}
	trying := false
	for _, event := range events.GetEventsByName(EventActionLog) {
		data := event.Data
		if data["instanceId"] != "caller" || data["source"] != "sip" {
			continue
		}
		msg := data["sipMessage"].(map[string]any)
		if msg["method"] == "INVITE" && msg["responseCode"] == 100 {
			trying = true
		}
		if msg["method"] == "CANCEL" && msg["direction"] == "sent" {
			if !trying {
				t.Fatal("CANCEL sent before 100 Trying")
			}
			return
		}
	}
	t.Fatal("no CANCEL on the loopback wire")
}

func TestCancelBeforeProvisionalIsBoundedOnWire(t *testing.T) {
	ctx, stop := context.WithTimeout(t.Context(), 2*time.Second)
	defer stop()
	c := startCancelWireCall(t, ctx)
	pending := c.ex.sessions.outboundInvite("caller", "pending")
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if err := <-c.startCancel(canceled, 0); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected caller cancellation, got %v", err)
	}
	if err := <-c.startCancel(ctx, 50*time.Millisecond); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected Cancel deadline, got %v", err)
	}
	select {
	case <-pending.done:
		if !errors.Is(pending.err, context.DeadlineExceeded) {
			t.Fatalf("INVITE waiter failed with %v", pending.err)
		}
	case <-ctx.Done():
		t.Fatal("INVITE waiter still running after Cancel deadline")
	}
	if err := c.peer.SetReadDeadline(time.Now().Add(20 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	var packet [4096]byte
	if n, _, err := c.peer.ReadFromUDP(packet[:]); err == nil {
		t.Fatalf("sent before provisional response: %s", packet[:n])
	} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
		t.Fatal(err)
	}
}

func TestCancelRejectsWrongWireCallOnWire(t *testing.T) {
	ctx, stop := context.WithTimeout(t.Context(), 3*time.Second)
	defer stop()
	c := startCancelWireCall(t, ctx)
	c.respond(t, c.invite, 100)
	result := c.startCancel(ctx, time.Second)
	cancel := c.readMatched(t, sip.CANCEL)
	*cancel.CallID() = "different-call"
	c.respond(t, cancel, 200)
	c.respond(t, c.invite, 487)
	c.readMatched(t, sip.ACK)
	if err := <-result; err == nil || errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected mismatched CANCEL response to fail, got %v", err)
	}
}

func TestCancelContextStopsPendingTransactionsOnWire(t *testing.T) {
	ctx, stop := context.WithTimeout(t.Context(), 2*time.Second)
	defer stop()
	c := startCancelWireCall(t, ctx)
	pending := c.ex.sessions.outboundInvite("caller", "pending")
	c.respond(t, c.invite, 180)
	wait, cancel := context.WithCancel(ctx)
	defer cancel()
	result := c.startCancel(wait, time.Second)
	c.readMatched(t, sip.CANCEL)
	cancel()
	if err := <-result; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected Cancel to stop, got %v", err)
	}
	select {
	case <-pending.done:
		if !errors.Is(pending.err, context.Canceled) {
			t.Fatalf("expected INVITE to stop, got %v", pending.err)
		}
	case <-ctx.Done():
		t.Fatal("INVITE waiter outlived cancellation")
	}
}

func TestCancelCannotSucceedOnAnsweredInviteOnWire(t *testing.T) {
	for _, crossing := range []bool{false, true} {
		name := "answered before Cancel"
		if crossing {
			name = "answer crosses CANCEL"
		}
		t.Run(name, func(t *testing.T) {
			ctx, stop := context.WithTimeout(t.Context(), 3*time.Second)
			defer stop()
			c := startCancelWireCall(t, ctx)
			var result <-chan error
			if crossing {
				c.respond(t, c.invite, 180)
				result = c.startCancel(ctx, time.Second)
				cancel := c.readMatched(t, sip.CANCEL)
				c.respond(t, cancel, 200)
			}
			c.respond(t, c.invite, 200)
			ack, _ := readCorrelationWireRequest(t, c.peer, sip.ACK)
			if !crossing {
				if err := c.ex.executeConnected(ctx, "caller", &GraphNode{CallID: "pending"}, time.Second); err != nil {
					t.Fatal(err)
				}
				if err := <-c.startCancel(ctx, time.Second); err == nil {
					t.Fatal("Cancel succeeded after answer")
				}
				return
			}
			bye, _ := readCorrelationWireRequest(t, c.peer, sip.BYE)
			c.respond(t, bye, 200)
			if err := <-result; err == nil || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
				t.Fatalf("expected crossed answer failure, not timeout or Stop, got %v", err)
			}
			c.respond(t, c.invite, 200)
			duplicate, _ := readCorrelationWireRequest(t, c.peer, sip.ACK)
			if duplicate.Via().Value() != ack.Via().Value() || duplicate.CallID().Value() != ack.CallID().Value() {
				t.Fatal("duplicate answer did not replay ACK")
			}
		})
	}
}
