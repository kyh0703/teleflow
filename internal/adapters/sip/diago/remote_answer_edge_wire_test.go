package diago

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type remoteWireCall struct {
	dialog *diago.DialogClientSession
	result chan error
	answer chan error
	cancel context.CancelFunc
	ok     atomic.Bool
}

func TestRemoteAnswerNotifyCallMatchingOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t), SipInstanceConfig{ID: "receiver", DN: "200", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	receiver, _ := ex.im.GetInstance("receiver")
	target := sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1", Port: receiver.Port}
	ua := newSIPInfoTestUA(t)
	peer := diago.NewDiago(ua, diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"}))
	client, err := sipgo.NewClient(ua)
	if err != nil {
		t.Fatal(err)
	}
	notify := func(call *remoteWireCall) int {
		t.Helper()
		req := sip.NewRequest(sip.NOTIFY, target)
		req.AppendHeader(sip.NewHeader("Event", "talk"))
		if call != nil {
			req.AppendHeader(sip.HeaderClone(call.dialog.InviteRequest.CallID()))
		}
		res, err := client.Do(ctx, req, sipgo.ClientRequestBuild)
		if err != nil {
			t.Fatal(err)
		}
		return res.StatusCode
	}
	if got := notify(nil); got != 481 {
		t.Fatalf("zero waiting calls: NOTIFY response %d", got)
	}
	calls := make([]*remoteWireCall, 0, 2)
	for i := range 2 {
		call := startRemoteWireCall(t, ctx, peer, target)
		calls = append(calls, call)
		id := fmt.Sprint(i)
		if err := ex.executeIncoming(ctx, "receiver", &GraphNode{CallID: id}, time.Second); err != nil {
			t.Fatal(err)
		}
		node := &GraphNode{ID: id, CallID: id, AnswerTrigger: "notify-talk", Timeout: 800 * time.Millisecond}
		go func() { call.answer <- ex.executeAnswer(ctx, "receiver", node) }()
		waitRemoteAnswerLogCount(t, events, "Waiting for NOTIFY Event: talk", i+1, time.Second)
	}
	if got := notify(nil); got != 481 {
		t.Fatalf("ambiguous NOTIFY response %d", got)
	}
	for _, call := range calls {
		if call.ok.Load() {
			t.Fatal("ambiguous NOTIFY answered a call")
		}
	}
	if got := notify(calls[1]); got != 200 {
		t.Fatalf("Call-ID matched NOTIFY response %d", got)
	}
	if err := <-calls[1].answer; err != nil {
		t.Fatal(err)
	}
	if err := <-calls[1].result; err != nil {
		t.Fatal(err)
	}
	if calls[0].ok.Load() {
		t.Fatal("Call-ID matched NOTIFY answered the other call")
	}
	if err := <-calls[0].answer; err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("unmatched call result: %v", err)
	}
	if err := ex.executeRelease(ctx, "receiver", &GraphNode{CallID: "1"}); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeReject(ctx, "receiver", &GraphNode{CallID: "0", ResponseCode: 486}); err != nil {
		t.Fatal(err)
	}
	<-calls[0].result
}

func TestRemoteAnswerCancelledOnWire(t *testing.T) {
	for _, notifyFirst := range []bool{false, true} {
		t.Run(fmt.Sprint("after trigger=", notifyFirst), func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t), SipInstanceConfig{ID: "receiver", DN: "200", Codecs: []string{"PCMU"}})
			ex.engine.executor = ex
			receiver, _ := ex.im.GetInstance("receiver")
			ua := newSIPInfoTestUA(t)
			peer := diago.NewDiago(ua, diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"}))
			target := sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1", Port: receiver.Port}
			call := startRemoteWireCall(t, ctx, peer, target)
			if err := ex.executeIncoming(ctx, "receiver", &GraphNode{}, time.Second); err != nil {
				t.Fatal(err)
			}
			go func() {
				call.answer <- ex.executeAnswer(ctx, "receiver", &GraphNode{AnswerTrigger: "notify-talk", Timeout: time.Second})
			}()
			waitRemoteAnswerLog(t, events, "Waiting for NOTIFY Event: talk", time.Second)
			if notifyFirst {
				client, err := sipgo.NewClient(ua)
				if err != nil {
					t.Fatal(err)
				}
				req := sip.NewRequest(sip.NOTIFY, target)
				req.AppendHeader(sip.NewHeader("Event", "talk"))
				if _, err := client.Do(ctx, req, sipgo.ClientRequestBuild); err != nil {
					t.Fatal(err)
				}
				waitRemoteAnswerLog(t, events, "Remote answer: NOTIFY Event: talk received", time.Second)
			}
			call.cancel()
			if err := <-call.answer; err == nil || !strings.Contains(err.Error(), "cancelled") {
				t.Fatalf("cancelled call: %v", err)
			}
			<-call.result
			if call.ok.Load() {
				t.Fatal("cancelled INVITE answered")
			}
		})
	}
}

func startRemoteWireCall(t *testing.T, ctx context.Context, peer *diago.Diago, target sip.Uri) *remoteWireCall {
	t.Helper()
	dialog, err := peer.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		t.Fatal(err)
	}
	callCtx, cancel := context.WithCancel(ctx)
	call := &remoteWireCall{dialog: dialog, cancel: cancel, result: make(chan error, 1), answer: make(chan error, 1)}
	t.Cleanup(func() { cancel(); _ = dialog.Close() })
	go func() {
		_, err := dialog.Invite(callCtx, diago.InviteClientOptions{OnResponse: func(res *sip.Response) error {
			if res.StatusCode == 200 {
				call.ok.Store(true)
			}
			return nil
		}})
		if err == nil {
			err = dialog.Ack(ctx)
		}
		call.result <- err
	}()
	return call
}

func waitRemoteAnswerLogCount(t *testing.T, events *TestEventEmitter, message string, count int, timeout time.Duration) {
	t.Helper()
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	ticker := time.NewTicker(5 * time.Millisecond)
	defer ticker.Stop()
	for {
		found := 0
		for _, event := range events.GetEventsByName(EventActionLog) {
			if strings.Contains(fmt.Sprint(event.Data["message"]), message) {
				found++
			}
		}
		if found >= count {
			return
		}
		select {
		case <-ticker.C:
		case <-deadline.C:
			t.Fatalf("missing %d logs %q", count, message)
		}
	}
}
