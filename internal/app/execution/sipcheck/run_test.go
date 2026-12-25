package sipcheck_test

import (
	"context"
	"log/slog"
	"slices"
	"testing"

	"teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestRunObservationPolicyAcrossFrontends(t *testing.T) {
	values := []string{
		"INVITE=183",
		"CALL TX INVITE -> RX INVITE=183 SDP=PCMU -> RX EARLY-AUDIO=PCMU <= 200ms",
		"CALL TX INVITE -> RX INVITE=200",
	}
	const gate = "loss<=5"
	for _, frontend := range []string{"HTTP", "GUI"} {
		t.Run(frontend, func(t *testing.T) {
			runner := &observationRunner{t: t}
			service := execution.NewService(runner)
			service.SetContext(t.Context())
			var result sipcheck.Result
			var err error
			if frontend == "HTTP" {
				result, err = service.RunTest("fixture", values, gate)
			} else {
				outcome, runErr := service.RunMonitoredTest("fixture", values, gate, "gui-run", nil)
				result, err = outcome.Result, runErr
			}
			if err != nil {
				t.Fatal(err)
			}
			assertObservationVerdict(t, result, true)
		})
	}
	expectations := make([]sipcheck.Expectation, 0, len(values))
	for _, value := range values {
		expectation, err := sipcheck.Parse(value)
		if err != nil {
			t.Fatal(err)
		}
		expectations = append(expectations, expectation)
	}
	gates, err := sipcheck.ParseGates(gate)
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []struct {
		name            string
		captureEvidence bool
	}{
		{"CLI standard verdict", false},
		{"CLI HTML verdict", true},
	} {
		t.Run(mode.name, func(t *testing.T) {
			checker := sipcheck.NewRunChecker(expectations, gates, mode.captureEvidence)
			assertObservationFlags(t, checker.WithContext(t.Context()))
			emitObservationFixture(checker.Observe)
			var failures []sipcheck.CallFailure
			result := checker.Finish("completed", "", func(failure sipcheck.CallFailure) {
				failures = append(failures, failure)
			})
			assertObservationVerdict(t, result, mode.captureEvidence)
			if len(failures) != 1 || failures[0].CallID != "call-1" || failures[0].Step != "RX INVITE=200" {
				t.Errorf("expected the missing final response in CLI call diagnostics: %+v", failures)
			}
		})
	}
}

func assertObservationFlags(t *testing.T, ctx context.Context) {
	t.Helper()
	if !ports.EarlyMediaChecks(ctx) {
		t.Error("the early-audio expectation did not enable early-media capture")
	}
	if ports.LinkMarkers(ctx) || ports.ConnectedAudioChecks(ctx) || ports.ResumeAudioChecks(ctx) ||
		ports.TransferChecks(ctx) || ports.RingGroupChecks(ctx) || ports.PRACKChecks(ctx) ||
		ports.SessionTimerChecks(ctx) || ports.RoutingHeaderChecks(ctx) || ports.NATChecks(ctx) || ports.LocalOnly(ctx) {
		t.Error("the early-audio expectation enabled an unrelated execution feature")
	}
}

func assertObservationVerdict(t *testing.T, result sipcheck.Result, captureEvidence bool) {
	t.Helper()
	if result.Passed || result.Execution != "completed" {
		t.Fatalf("expected a completed run with a failing final-response check: %+v", result)
	}
	if checks := result.Checks; len(checks) != 1 || !checks[0].Passed || !slices.Equal(checks[0].ObservedCodes, []int{183}) {
		t.Errorf("unexpected response checks: %+v", checks)
	}
	if checks := result.CallChecks; len(checks) != 2 || !checks[0].Passed || checks[1].Passed ||
		len(checks[1].Failures) != 1 || checks[1].Failures[0].CallID != "call-1" {
		t.Errorf("expected early audio to pass and the unobserved SIP 200 to fail: %+v", checks)
	}
	if gates := result.Gates; len(gates) != 1 || !gates[0].Passed || gates[0].Actual == nil || *gates[0].Actual != 4 || result.Metrics.RTP.Windows != 1 {
		t.Errorf("expected a single measured RTP window with 4%% loss: gates=%+v, RTP=%+v", gates, result.Metrics.RTP)
	}
	if pools := result.Metrics.Pools; len(pools) != 1 || pools[0].PoolID != "trunk" || pools[0].Planned != 2 || pools[0].Failed != 1 || pools[0].Succeeded != 1 {
		t.Errorf("expected the final pool outcomes, got %+v", pools)
	}
	if captureEvidence {
		if evidence := result.Evidence["INVITE"]; len(evidence) != 2 || evidence[1].CallID != "call-1" || evidence[1].Code != 183 {
			t.Errorf("missing SIP response evidence: %+v", evidence)
		}
	} else if result.Evidence != nil {
		t.Errorf("retained SIP response evidence without capture enabled: %+v", result.Evidence)
	}
}

func emitObservationFixture(emit func(string, map[string]any)) {
	emitSIP := func(event, direction, kind string, code int, at int64) {
		emit(event, map[string]any{"source": "sip", "instanceId": "trunk", "timestamp": at, "sipMessage": map[string]any{
			"callId": "call-1", "branch": "via", "cseq": uint32(1), "toTag": "peer", "direction": direction,
			"method": "INVITE", "messageType": kind, "responseCode": code, "audioCodecs": "PCMU",
		}})
	}
	emitSIP(execution.EventActionLog, "sent", "request", 0, 1000)
	emitSIP(execution.EventActionLog, "received", "response", 183, 1050)
	emit(ports.EventEarlyMedia, map[string]any{
		"source": "early-media", "instanceId": "trunk", "callId": "call-1", "branch": "via", "cseq": uint32(1), "toTag": "peer",
		"signalAt": int64(1050), "timestamp": int64(1100), "kind": "audio", "codec": "PCMU", "payloadType": 0,
	})
	emit(ports.EventRTPQuality, map[string]any{"rtpQuality": rtpquality.Sample{Received: 96, Lost: 4, ExpectedForLoss: 100}})
	emitSIP(execution.EventNodeState, "received", "response", 200, 1150)
	emit(execution.EventNodeState, map[string]any{"rtpQuality": rtpquality.Sample{Received: 1, Lost: 9, ExpectedForLoss: 10}})
	emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{
		PoolID: "trunk", Planned: 2, Started: 2, Succeeded: 1, Failed: 1, Final: true,
	}})
}

type observationRunner struct {
	t       *testing.T
	ctx     context.Context
	emitter execution.EventEmitter
}

func (r *observationRunner) SetContext(ctx context.Context)                            { r.ctx = ctx }
func (r *observationRunner) SetEventEmitter(emitter execution.EventEmitter)            { r.emitter = emitter }
func (*observationRunner) SetLoggerFactory(func(context.Context, string) *slog.Logger) {}
func (*observationRunner) DescribeScenarioLabel(_ context.Context, id string) string   { return id }
func (*observationRunner) StopScenario() error                                         { return nil }
func (*observationRunner) IsRunning() bool                                             { return false }

func (r *observationRunner) StartScenario(id string) error {
	assertObservationFlags(r.t, r.ctx)
	emitObservationFixture(r.emitter.Emit)
	r.emitter.Emit(execution.EventCompleted, map[string]any{"scenarioId": id})
	return nil
}
