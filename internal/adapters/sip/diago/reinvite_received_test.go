package diago

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

func TestReInviteReceived(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	ex, _ := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	wait := &GraphNode{ID: "refresh", Type: "event", CallID: "primary", Event: "ReInviteReceived", Timeout: 500 * time.Millisecond}
	wantTimeout := func(instance string) {
		t.Helper()
		short := *wait
		short.Timeout = 10 * time.Millisecond
		err := ex.executeEvent(ctx, instance, &short)
		if !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "ReInviteReceived event timeout") {
			t.Fatalf("%s: expected a re-INVITE timeout, got %v", instance, err)
		}
	}
	caller, _ := ex.sessions.GetDialog("caller", "primary")
	client := caller.(*diago.DialogClientSession)
	target := client.RemoteContact().Address
	refresh := sip.NewRequest(sip.INVITE, target)
	refresh.AppendHeader(client.LocalContact())
	refresh.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	refresh.SetBody(client.InviteRequest.Body())
	res, err := client.Do(ctx, refresh)
	requireSIPInfoStatus(t, res, err, sip.StatusOK)
	wantTimeout("receiver")
	ack := sip.NewRequest(sip.ACK, target)
	ack.AppendHeader(&sip.CSeqHeader{SeqNo: refresh.CSeq().SeqNo, MethodName: sip.ACK})
	if err := client.DialogClientSession.WriteAck(ctx, ack); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeEvent(ctx, "receiver", wait); err != nil {
		t.Fatalf("unchanged SDP refresh: %v", err)
	}
	wantTimeout("caller")
	wantTimeout("receiver")

	offerless := sip.NewRequest(sip.INVITE, target)
	offerless.AppendHeader(client.LocalContact())
	res, err = client.Do(ctx, offerless)
	requireSIPInfoStatus(t, res, err, sip.StatusOK)
	answer := sip.NewRequest(sip.ACK, target)
	answer.AppendHeader(&sip.CSeqHeader{SeqNo: offerless.CSeq().SeqNo, MethodName: sip.ACK})
	answer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	answer.SetBody(client.InviteRequest.Body())
	if err := client.DialogClientSession.WriteAck(ctx, answer); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeEvent(ctx, "receiver", wait); err != nil {
		t.Fatalf("offerless re-INVITE: %v", err)
	}

	for _, step := range []struct{ command, event string }{{"Hold", "Held"}, {"Retrieve", "Retrieved"}} {
		if err := ex.executeCommand(ctx, "receiver", &GraphNode{CallID: "primary", Command: step.command}); err != nil {
			t.Fatal(err)
		}
		if err := ex.executeEvent(ctx, "caller", &GraphNode{CallID: "primary", Event: step.event, Timeout: time.Second}); err != nil {
			t.Fatalf("%s should still be delivered independently: %v", step.event, err)
		}
	}
	for i := range 2 {
		if err := ex.executeEvent(ctx, "caller", wait); err != nil {
			t.Fatalf("buffered re-INVITE %d: %v", i+1, err)
		}
	}
	wantTimeout("caller")
	stopped, stop := context.WithCancel(ctx)
	stop()
	if err := ex.executeEvent(stopped, "receiver", wait); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled wait: %v", err)
	}
	if err := ex.executeRelease(ctx, "caller", &GraphNode{CallID: "primary"}); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeEvent(ctx, "receiver", wait); err == nil || errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("ended call should fail without timing out: %v", err)
	}
}
