package diago

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/go-audio/audio"
	"github.com/go-audio/wav"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
)

func TestManagedPRACKOnWire(t *testing.T) {
	for _, tc := range []struct {
		name  string
		code  int
		optIn bool
	}{
		{"reliable ringing", 180, true},
		{"reliable early media", 183, true},
		{"ordinary ringing", 180, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			if tc.optIn {
				ctx = ports.WithPRACKChecks(ctx)
			}
			if tc.code == 183 {
				ctx = ports.WithEarlyMediaChecks(ctx)
			}
			local := ringGroupLoopbackPorts(t)
			ex, base := newCorrelationWireExecutor(t, ctx, local[0],
				SipInstanceConfig{ID: "caller", DN: "100", Codecs: []string{"PCMU"}, UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: local[1]},
				SipInstanceConfig{ID: "receiver", DN: "200", Codecs: []string{"PCMU"}, UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: local[2]},
			)
			events := &ringGroupWireEvents{events: base, changed: make(chan struct{}, 1)}
			ex.engine.SetEventEmitter(events)
			ex.engine.executor = ex
			if tc.code == 183 {
				prackReceived := make(chan struct{})
				prackSent := make(chan struct{})
				signalReceived := sync.OnceFunc(func() { close(prackReceived) })
				signalSent := sync.OnceFunc(func() { close(prackSent) })
				ex.im.SetSIPTraceHandler(func(observed time.Time, instance, direction string, msg sip.Message, wire sipTraceWire) {
					if response, ok := msg.(*sip.Response); ok && instance == "receiver" && direction == "sent" &&
						response.StatusCode == 183 && response.CSeq().MethodName == sip.INVITE {
						select {
						case <-prackSent:
						case <-ctx.Done():
						}
					}
					request, isPRACK := msg.(*sip.Request)
					isPRACK = isPRACK && request.Method == sip.PRACK
					if isPRACK && instance == "caller" && direction == "sent" {
						select {
						case <-prackReceived:
						case <-ctx.Done():
						}
					}
					ex.engine.emitTracedSIPMessage(observed, instance, direction, msg, wire)
					switch {
					case isPRACK && instance == "receiver" && direction == "received":
						signalReceived()
					case isPRACK && instance == "caller" && direction == "sent":
						signalSent()
					}
				})
			}
			if err := ex.executeMakeCall(ctx, "caller", &GraphNode{TargetURI: fmt.Sprintf("sip:200@127.0.0.1:%d", local[2]), Timeout: 3 * time.Second}); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeIncoming(ctx, "receiver", &GraphNode{CalledNumber: "200"}, 2*time.Second); err != nil {
				t.Fatal(err)
			}
			ring := &GraphNode{SIPHeaders: wireStageHeaders("ringing")}
			if tc.code == 183 {
				ring.FilePath = prackAudioFixture(t)
			}
			if err := ex.executeRinging(ctx, "receiver", ring); err != nil {
				t.Fatal(err)
			}
			invite := events.message(t, ctx, "caller", "sent", "INVITE", 0)
			provisional := events.message(t, ctx, "receiver", "sent", "INVITE", tc.code)
			assertWireStages(t, provisional.detail["raw"].(string), "ringing")
			if tc.optIn {
				if invite.detail["supported100rel"] != true || provisional.detail["require100rel"] != true {
					t.Fatalf("missing reliable provision negotiation: INVITE %v, provisional %v", invite.detail, provisional.detail)
				}
				if got := provisional.detail["hasSDP"] == true; got != (tc.code == 183) {
					t.Fatalf("provisional SDP presence = %t: %v", got, provisional.detail)
				}
				prack := events.message(t, ctx, "receiver", "received", "PRACK", 0)
				prackOK := events.message(t, ctx, "receiver", "sent", "PRACK", 200)
				assertWireStages(t, prack.detail["raw"].(string))
				assertWireStages(t, prackOK.detail["raw"].(string))
				assertRingGroupDialog(t, provisional, prack)
				assertRingGroupTransaction(t, prack, prackOK)
				if prack.detail["rackRSeq"] != provisional.detail["rseq"] || prack.detail["rackCSeq"] != invite.detail["cseq"] || prack.detail["rackMethod"] != "INVITE" || prack.detail["cseq"] == invite.detail["cseq"] {
					t.Fatalf("PRACK not acknowledging original reliable provisional: %v / %v", prack.detail, provisional.detail)
				}
			}
			if tc.code == 183 {
				prackSent := events.message(t, ctx, "caller", "sent", "PRACK", 0)
				prackReceived := events.message(t, ctx, "receiver", "received", "PRACK", 0)
				progressStart, progressStamped := provisional.event["prackSIPSequence"].(int64)
				prackStart, prackStamped := prackSent.event["prackSIPSequence"].(int64)
				if !progressStamped || !prackStamped || progressStart >= prackStart || prackStart >= prackReceived.event["sequence"].(int64) ||
					provisional.event["sequence"].(int64) <= prackSent.event["sequence"].(int64) || prackSent.event["sequence"].(int64) <= prackReceived.event["sequence"].(int64) {
					t.Fatalf("send stamps did not preserve causality across inverted wire callbacks")
				}
			}
			if err := ex.executeAnswer(ctx, "receiver", &GraphNode{SIPHeaders: wireStageHeaders("answer")}); err != nil {
				t.Fatal(err)
			}
			answer := events.message(t, ctx, "caller", "received", "INVITE", 200)
			assertWireStages(t, answer.detail["raw"].(string), "answer")
			ack := events.message(t, ctx, "receiver", "received", "ACK", 0)
			assertWireStages(t, ack.detail["raw"].(string))
			assertRingGroupDialog(t, provisional, ack, "cseq")
			if err := ex.executeConnected(ctx, "caller", &GraphNode{}, 2*time.Second); err != nil {
				t.Fatal(err)
			}
			if tc.code == 183 {
				event := base.GetEventsByName(ports.EventEarlyMedia)
				if len(event) == 0 || event[0].Data["toTag"] != provisional.detail["toTag"] || event[0].Data["callId"] != provisional.detail["callId"] {
					t.Fatalf("reliable 183 did not preserve fork-scoped received early media: %v", event)
				}
			}
			if err := ex.executeRelease(ctx, "caller", &GraphNode{}); err != nil {
				t.Fatal(err)
			}
			bye := events.message(t, ctx, "receiver", "received", "BYE", 0)
			if tc.optIn {
				prack := events.message(t, ctx, "receiver", "received", "PRACK", 0)
				if bye.detail["cseq"].(uint32) != prack.detail["cseq"].(uint32)+1 {
					t.Fatalf("BYE did not advance the winning dialog's sequence: PRACK %v then BYE %v", prack.detail, bye.detail)
				}
				rules := make([]sipcheck.Expectation, 0, 2)
				for _, rule := range []string{
					fmt.Sprintf("PRACK RX INVITE=%d ON caller <= 1000ms", tc.code),
					fmt.Sprintf("PRACK TX INVITE=%d ON receiver <= 1000ms", tc.code),
				} {
					expectation, err := sipcheck.Parse(rule)
					if err != nil {
						t.Fatal(err)
					}
					rules = append(rules, expectation)
				}
				tracker := sipcheck.NewTracker(rules, false)
				for _, event := range base.GetEventsByName(EventActionLog) {
					tracker.Observe(event.Data)
				}
				result := tracker.Finish("completed", "", nil)
				if !result.Passed || len(result.CallChecks) != len(rules) {
					t.Fatalf("on-wire PRACK did not satisfy both endpoint rules: %+v", result.CallChecks)
				}
			} else {
				if invite.detail["supported100rel"] == true || provisional.detail["require100rel"] == true {
					t.Fatalf("ordinary call enabled 100rel: INVITE %v, provisional %v", invite.detail, provisional.detail)
				}
				for _, event := range base.GetEventsByName(EventActionLog) {
					if detail, ok := event.Data["sipMessage"].(map[string]any); ok && detail["method"] == "PRACK" {
						t.Fatalf("unexpected PRACK in ordinary call: %v", detail)
					}
				}
			}
		})
	}
}

func prackAudioFixture(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "prack-early-media.wav")
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	const rate = 8000
	samples := make([]int, rate/10)
	for i := range samples {
		samples[i] = 4096
		if i/10%2 != 0 {
			samples[i] = -4096
		}
	}
	encoder := wav.NewEncoder(file, rate, 16, 1, 1)
	if err := encoder.Write(&audio.IntBuffer{Data: samples, Format: &audio.Format{SampleRate: rate, NumChannels: 1}}); err != nil {
		t.Fatal(err)
	}
	if err := encoder.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}
