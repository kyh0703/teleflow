package diago

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
)

type sessionTimerTick struct {
	after   time.Duration
	fire    func()
	stopped atomic.Bool
	done    chan struct{}
}

func sessionTimerTestSchedule(ticks chan<- *sessionTimerTick) func(time.Duration, func()) func() {
	return func(after time.Duration, fire func()) func() {
		tick := &sessionTimerTick{after: after, fire: fire, done: make(chan struct{})}
		ticks <- tick
		return func() {
			if tick.stopped.CompareAndSwap(false, true) {
				close(tick.done)
			}
		}
	}
}

func awaitSessionTimerTick(t *testing.T, ctx context.Context, ticks <-chan *sessionTimerTick, after time.Duration) *sessionTimerTick {
	t.Helper()
	select {
	case tick := <-ticks:
		if tick.after > after || tick.after < after-500*time.Millisecond {
			t.Fatalf("scheduled SIP timer after %s, want %s", tick.after, after)
		}
		return tick
	case <-ctx.Done():
		t.Fatal("did not schedule negotiated session timer")
		return nil
	}
}

func TestManagedSessionTimerWire(t *testing.T) {
	for _, tc := range []struct {
		name, method, refresher        string
		retry, expire, stop, raceReply bool
		terminal, observe, override    bool
	}{
		{name: "terminal refresh without assertions", method: "UPDATE", refresher: "uac", terminal: true},
		{name: "assertions observe terminal refresh", method: "UPDATE", refresher: "uac", terminal: true, observe: true},
		{name: "explicit command overrides terminal OPTIONS", method: "INVITE", refresher: "uas", override: true},
		{name: "UPDATE after 422", method: "UPDATE", refresher: "uac", retry: true},
		{name: "callee re-INVITE", method: "INVITE", refresher: "uas"},
		{name: "UPDATE response wins over prior expiry", method: "UPDATE", refresher: "uac", raceReply: true},
		{name: "re-INVITE response wins over prior expiry", method: "INVITE", refresher: "uac", raceReply: true},
		{name: "expiry BYE", method: "UPDATE", refresher: "uac", expire: true},
		{name: "scenario stop cancels timer work", method: "UPDATE", refresher: "uac", stop: true},
		{name: "opt out"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
			defer cancel()
			if tc.method != "" && (!tc.terminal || tc.observe) {
				ctx = ports.WithSessionTimerChecks(ctx)
			}
			if tc.retry {
				ctx = ports.WithPRACKChecks(ctx)
			}
			local := ringGroupLoopbackPorts(t)
			callerConfig := SipInstanceConfig{ID: "caller", DN: "100", Codecs: []string{"PCMU"}, UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: local[1]}
			receiverConfig := SipInstanceConfig{ID: "receiver", DN: "200", Codecs: []string{"PCMU"}, UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: local[2]}
			proposal := uint32(90)
			if tc.terminal {
				callerConfig.SessionRefreshMethod, callerConfig.SessionRefreshIntervalSeconds = "UPDATE", 300
				receiverConfig.SessionRefreshMethod, receiverConfig.SessionRefreshIntervalSeconds = "INVITE", 240
				proposal = 300
			} else if tc.override {
				callerConfig.SessionRefreshMethod, receiverConfig.SessionRefreshMethod = "OPTIONS", "OPTIONS"
			}
			ex, base := newCorrelationWireExecutor(t, ctx, local[0], callerConfig, receiverConfig)
			events := &ringGroupWireEvents{events: base, changed: make(chan struct{}, 1)}
			ex.engine.SetEventEmitter(events)
			ex.engine.executor = ex
			caller, err := ex.im.GetInstance("caller")
			if err != nil {
				t.Fatal(err)
			}
			receiver, err := ex.im.GetInstance("receiver")
			if err != nil {
				t.Fatal(err)
			}
			callerTicks := make(chan *sessionTimerTick, 8)
			receiverTicks := make(chan *sessionTimerTick, 8)
			caller.sessionTimerSchedule = sessionTimerTestSchedule(callerTicks)
			receiver.sessionTimerSchedule = sessionTimerTestSchedule(receiverTicks)
			outbound := &GraphNode{TargetURI: fmt.Sprintf("sip:200@127.0.0.1:%d", local[2]), SIPHeaders: wireStageHeaders("initial"),
				Data: map[string]any{"sessionRefreshMethod": tc.method, "sessionRefresher": tc.refresher}}
			incoming := &GraphNode{CalledNumber: "200", Data: map[string]any{"sessionRefreshMethod": tc.method}}
			if tc.expire {
				outbound.Data["skipSessionRefresh"] = true
			}
			interval := uint32(90)
			if tc.terminal {
				outbound.Data, incoming.Data = nil, nil
				interval = 240
			}
			if tc.retry {
				incoming.Data["sessionMinSE"] = float64(120)
				interval = 120
			}
			if err := ex.executeMakeCall(ctx, "caller", outbound); err != nil {
				t.Fatal(err)
			}
			initial := events.message(t, ctx, "receiver", "received", "INVITE", 0)
			assertWireStages(t, initial.detail["raw"].(string), "initial")
			if tc.method != "" && (initial.detail["supportsTimer"] != true || initial.detail["sessionExpires"] != proposal || initial.detail["minSE"] != uint32(90)) {
				t.Fatalf("illegal or absent initial proposal: %v", initial.detail)
			}
			if err := ex.executeIncoming(ctx, "receiver", incoming, time.Second); err != nil {
				t.Fatal(err)
			}
			if tc.retry {
				small := events.message(t, ctx, "receiver", "sent", "INVITE", 422)
				ack := events.message(t, ctx, "receiver", "received", "ACK", 0)
				assertRingGroupTransaction(t, initial, small)
				assertRingGroupTransaction(t, initial, ack)
				assertRingGroupFields(t, small, ack, "toTag")
				if small.detail["minSE"] != uint32(120) || small.detail["minSEPresent"] != true {
					t.Fatalf("422 omitted corrected minimum: %v", small.detail)
				}
				if err := ex.executeRinging(ctx, "receiver", &GraphNode{}); err != nil {
					t.Fatal(err)
				}
				prack := events.message(t, ctx, "receiver", "received", "PRACK", 0)
				if prack.detail["rackCSeq"] != initial.detail["cseq"].(uint32)+1 {
					t.Fatalf("PRACK did not acknowledge the retried INVITE: %v", prack.detail)
				}
			}
			if err := ex.executeAnswer(ctx, "receiver", &GraphNode{SIPHeaders: wireStageHeaders("answer")}); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeConnected(ctx, "caller", &GraphNode{}, time.Second); err != nil {
				t.Fatal(err)
			}
			answer := events.message(t, ctx, "caller", "received", "INVITE", 200)
			assertWireStages(t, answer.detail["raw"].(string), "answer")
			if tc.method == "" {
				if initial.detail["supportsTimer"] == true || initial.detail["sessionExpiresPresent"] == true || answer.detail["sessionExpiresPresent"] == true {
					t.Fatalf("timer negotiated without an assertion: %v / %v", initial.detail, answer.detail)
				}
				return
			}
			if answer.detail["sessionExpires"] != interval || answer.detail["sessionRefresher"] != tc.refresher || answer.detail["requiresTimer"] != true {
				t.Fatalf("invalid session timer answer: %v", answer.detail)
			}
			if tc.retry {
				found := false
				for _, record := range base.GetEventsByName(EventActionLog) {
					detail, _ := record.Data["sipMessage"].(map[string]any)
					if record.Data["source"] != "sip" || record.Data["instanceId"] != "receiver" || detail["method"] != "INVITE" || detail["direction"] != "received" || detail["cseq"] != answer.detail["cseq"] {
						continue
					}
					if detail["minSE"] != interval || detail["sessionExpires"] != interval || detail["fromTag"] != initial.detail["fromTag"] || detail["callId"] != initial.detail["callId"] || detail["branch"] == initial.detail["branch"] || detail["inDialog"] == true {
						t.Fatalf("bad 422 retry: %v", detail)
					}
					assertWireStages(t, detail["raw"].(string), "initial")
					found = true
					break
				}
				if !found {
					t.Fatal("missing corrected INVITE on the wire")
				}
			}
			refresher, peer := "caller", "receiver"
			refresherTicks, peerTicks := callerTicks, receiverTicks
			if tc.refresher == "uas" {
				refresher, peer = peer, refresher
				refresherTicks, peerTicks = peerTicks, refresherTicks
			}
			intervalDuration := time.Duration(interval) * time.Second
			deadline := awaitSessionTimerTick(t, ctx, peerTicks, intervalDuration)
			if tc.expire {
				deadline.fire()
				bye := events.message(t, ctx, refresher, "received", "BYE", 0)
				assertWireStages(t, bye.detail["raw"].(string))
				if bye.detail["sessionExpired"] != true || bye.detail["callId"] != initial.detail["callId"] || bye.detail["inDialog"] != true {
					t.Fatalf("missing actual session-expired BYE evidence: %v", bye.detail)
				}
				answer := events.message(t, ctx, peer, "received", "BYE", 200)
				assertRingGroupTransaction(t, bye, answer)
				select {
				case <-refresherTicks:
					t.Fatal("skipSessionRefresh still scheduled a refresh")
				default:
				}
				for _, id := range []string{refresher, peer} {
					if err := ex.executeDisconnected(ctx, id, &GraphNode{}, time.Second); err != nil {
						t.Fatalf("%s did not observe the expired dialog close: %v", id, err)
					}
				}
				return
			}
			midpoint := awaitSessionTimerTick(t, ctx, refresherTicks, intervalDuration/2)
			if tc.stop {
				cancel()
				waitCtx, stop := context.WithTimeout(t.Context(), time.Second)
				defer stop()
				for _, tick := range []*sessionTimerTick{midpoint, deadline} {
					select {
					case <-tick.done:
						tick.fire()
					case <-waitCtx.Done():
						t.Fatal("scenario stop did not cancel scheduled SIP timer")
					}
				}
				for _, record := range base.GetEventsByName(EventActionLog) {
					detail, _ := record.Data["sipMessage"].(map[string]any)
					if record.Data["source"] == "sip" && (detail["method"] == "UPDATE" || detail["sessionExpired"] == true) {
						t.Fatalf("a stopped timer generated traffic: %v", detail)
					}
				}
				return
			}
			inDialog := func(msg map[string]any) bool { return msg["inDialog"] == true }
			var refreshed ringGroupWireTrace
			if tc.raceReply {
				traceHeld, releaseTrace := make(chan struct{}), make(chan struct{})
				signalSent := sync.OnceFunc(func() { close(traceHeld) })
				unblock := sync.OnceFunc(func() { close(releaseTrace) })
				defer unblock()
				ex.im.SetSIPTraceHandler(func(observed time.Time, instance, direction string, msg sip.Message, wire sipTraceWire) {
					if res, ok := msg.(*sip.Response); ok && instance == peer && direction == "sent" &&
						res.IsSuccess() && res.CSeq() != nil && string(res.CSeq().MethodName) == tc.method &&
						res.CSeq().SeqNo != answer.detail["cseq"] {
						signalSent()
						select {
						case <-releaseTrace:
						case <-ctx.Done():
						}
					}
					ex.engine.emitTracedSIPMessage(observed, instance, direction, msg, wire)
				})
				go midpoint.fire()
				select {
				case <-traceHeld:
				case <-ctx.Done():
					t.Fatalf("the receiver did not send refresh %s 2xx", tc.method)
				}
				refreshed = events.messageWhen(t, ctx, peer, "received", tc.method, 0, inDialog)
				events.messageWhen(t, ctx, refresher, "received", tc.method, 200, func(msg map[string]any) bool {
					return msg["branch"] == refreshed.detail["branch"] && msg["cseq"] == refreshed.detail["cseq"]
				})
				expiryReturned := make(chan struct{})
				go func() {
					deadline.fire()
					close(expiryReturned)
				}()
				select {
				case <-expiryReturned:
				case <-ctx.Done():
					t.Fatal("the old expiry callback blocked while refresh 2xx was already on the wire")
				}
				for _, record := range base.GetEventsByName(EventActionLog) {
					detail, _ := record.Data["sipMessage"].(map[string]any)
					if record.Data["source"] == "sip" && detail["method"] == "BYE" {
						t.Fatal("old timer sent BYE after the peer received a successful refresh")
					}
				}
				unblock()
			} else {
				midpoint.fire()
				refreshed = events.messageWhen(t, ctx, peer, "received", tc.method, 0, inDialog)
			}
			refreshAnswer := events.messageWhen(t, ctx, peer, "sent", tc.method, 200, func(msg map[string]any) bool {
				return msg["branch"] == refreshed.detail["branch"] && msg["cseq"] == refreshed.detail["cseq"]
			})
			assertRingGroupTransaction(t, refreshed, refreshAnswer)
			assertWireStages(t, refreshed.detail["raw"].(string))
			assertWireStages(t, refreshAnswer.detail["raw"].(string))
			if refreshed.detail["inDialog"] != true || refreshed.detail["callId"] != initial.detail["callId"] || refreshAnswer.detail["sessionExpires"] != interval || refreshAnswer.detail["sessionRefresher"] != "uac" {
				t.Fatalf("invalid refresh transaction (roles are relative to the request): %v / %v", refreshed.detail, refreshAnswer.detail)
			}
			nextMidpoint := awaitSessionTimerTick(t, ctx, refresherTicks, intervalDuration/2)
			awaitSessionTimerTick(t, ctx, peerTicks, intervalDuration)
			if !deadline.stopped.Load() {
				t.Fatal("successful refresh did not replace the old deadline")
			}
			cycles := 1
			retryRule := ""
			if tc.retry {
				nextMidpoint.fire()
				nextMidpoint = awaitSessionTimerTick(t, ctx, refresherTicks, intervalDuration/2)
				awaitSessionTimerTick(t, ctx, peerTicks, intervalDuration)
				cycles, retryRule = 2, " RETRY422"
			}
			if tc.method == "INVITE" {
				for _, endpoint := range []struct{ instance, direction string }{{refresher, "sent"}, {peer, "received"}} {
					ack := events.messageWhen(t, ctx, endpoint.instance, endpoint.direction, "ACK", 0, func(msg map[string]any) bool {
						return msg["callId"] == refreshed.detail["callId"] && msg["cseq"] == refreshed.detail["cseq"] &&
							msg["fromTag"] == refreshed.detail["fromTag"] && msg["toTag"] == refreshAnswer.detail["toTag"]
					})
					if ack.detail["branch"] == refreshed.detail["branch"] {
						t.Fatal("successful re-INVITE ACK reused the INVITE branch")
					}
				}
			}
			var rules []sipcheck.Expectation
			for _, endpoint := range []string{"TX INVITE ON caller", "RX INVITE ON receiver"} {
				rule, err := sipcheck.Parse(fmt.Sprintf("SESSION %s REFRESH %s CYCLES %d%s", endpoint, tc.method, cycles, retryRule))
				if err != nil {
					t.Fatal(err)
				}
				rules = append(rules, rule)
			}
			tracker := sipcheck.NewTracker(rules, false)
			for _, event := range base.GetEventsByName(EventActionLog) {
				tracker.Observe(event.Data)
			}
			if report := tracker.Finish("completed", "", nil); !report.Passed {
				t.Fatalf("actual refresh packets did not satisfy both direction rules: %+v", report.CallChecks)
			}
			if err := ex.executeRelease(ctx, refresher, &GraphNode{}); err != nil {
				t.Fatal(err)
			}
			bye := events.message(t, ctx, peer, "received", "BYE", 0)
			if bye.detail["sessionExpired"] == true || !nextMidpoint.stopped.Load() {
				t.Fatalf("ordinary release was marked as timer expiry or did not cancel refresh: %v", bye.detail)
			}
			audio := negotiatedAudioLogs(t, base)
			if len(audio) != 2 {
				t.Fatalf("expected only initial negotiation on each leg, not timer refreshes: %v", audio)
			}
			for _, log := range audio {
				if log["negotiatedAudio"].(map[string]any)["cseq"] != answer.detail["cseq"] {
					t.Fatalf("codec selection must refer to the accepted INVITE, got %v", log)
				}
			}
			nextMidpoint.fire()
		})
	}
}
