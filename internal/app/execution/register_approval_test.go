package execution

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"log/slog"
	"path/filepath"
	"testing"

	logs "teleflow/internal/adapters/sqlite/runlog"
	"teleflow/internal/app/execution/testsuite"
	app "teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
)

type approvalCaptureRunner struct {
	ctx          context.Context
	emitter      EventEmitter
	flow         string
	approvals    []*ports.RegisterApproval
	scheduledErr error
}

func (r *approvalCaptureRunner) SetContext(ctx context.Context)                            { r.ctx = ctx }
func (r *approvalCaptureRunner) SetEventEmitter(emitter EventEmitter)                      { r.emitter = emitter }
func (*approvalCaptureRunner) SetLoggerFactory(func(context.Context, string) *slog.Logger) {}
func (*approvalCaptureRunner) DescribeScenarioLabel(_ context.Context, id string) string   { return id }
func (r *approvalCaptureRunner) StartScenario(id string) error {
	r.approvals = append(r.approvals, ports.RegisterApprovalFromContext(r.ctx))
	if r.flow != "" {
		r.scheduledErr = ports.CheckApprovedFlow(r.ctx, r.flow)
	}
	r.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{
		"direction": "received", "messageType": "response", "method": "INVITE", "responseCode": 200,
	}})
	r.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
	return nil
}
func (*approvalCaptureRunner) StopScenario() error { return nil }
func (*approvalCaptureRunner) IsRunning() bool     { return false }

func TestRegisterProfileApprovalFlowsThroughSavedExecutionEntries(t *testing.T) {
	approval := &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: "flow-digest", ProfileID: "profile", Revision: "revision"}
	runner := &approvalCaptureRunner{}
	service := NewService(runner)
	service.SetContext(t.Context())
	if err := service.StartScenario("saved", approval); err != nil {
		t.Fatal(err)
	}
	if len(runner.approvals) != 1 || runner.approvals[0] != approval {
		t.Fatalf("start approval = %+v", runner.approvals)
	}

	runner = &approvalCaptureRunner{}
	service = NewService(runner)
	service.SetContext(t.Context())
	outcome, err := service.RunMonitoredTest("saved", []string{"INVITE=200"}, "", "monitored", approval)
	if err != nil || !outcome.Result.Passed || len(runner.approvals) != 1 || runner.approvals[0] != approval {
		t.Fatalf("monitored approval path: %+v %+v %v", outcome, runner.approvals, err)
	}

	flow := " { \"nodes\":[],\"edges\":[] } "
	sum := sha256.Sum256([]byte(flow))
	approval = &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: hex.EncodeToString(sum[:]), ProfileID: "profile", Revision: "revision"}
	runner = &approvalCaptureRunner{flow: flow}
	service = NewService(runner)
	service.SetContext(t.Context())
	outcome, err = service.RunScheduledTest("saved", []string{"INVITE=200"}, "", "scheduled", approval.FlowSHA256, approval)
	if err != nil || !outcome.Result.Passed || runner.scheduledErr != nil || len(runner.approvals) != 1 || runner.approvals[0] != approval {
		t.Fatalf("scheduled approval path: %+v %+v %v %v", outcome, runner.approvals, runner.scheduledErr, err)
	}
}

func TestRegisterProfileApprovalFlowsThroughSuiteItems(t *testing.T) {
	approval := &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: "digest", ProfileID: "profile", Revision: "revision"}
	runner := &approvalCaptureRunner{}
	service := NewService(runner)
	service.SetContext(t.Context())
	summary, err := service.RunMonitoredSuite("suite", []testsuite.Item{{ScenarioID: "saved", Expectations: []string{"INVITE=200"}, RegisterApproval: approval}})
	if err != nil || len(summary.Results) != 1 || summary.Results[0].State != "passed" || len(runner.approvals) != 1 || runner.approvals[0] != approval {
		t.Fatalf("suite approval path: %+v %+v %v", summary, runner.approvals, err)
	}
}

func TestRegisterOverlayDeskRunCarriesApprovalForTheExactDraft(t *testing.T) {
	const flow = " {\"nodes\":[],\n\"edges\":[]} "
	const id = "66c11752-376c-4613-95c9-ed4d37593a13"
	sum := sha256.Sum256([]byte(flow))
	approval := &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: hex.EncodeToString(sum[:]), ProfileID: "profile", Revision: "revision"}
	runner := &testRunner{}
	var ctx context.Context
	capture := &contextRunner{testRunner: runner, ctx: &ctx}
	service := NewService(capture)
	service.SetContext(t.Context())
	runner.start = func(key string) error {
		if got := ports.RegisterApprovalFromContext(ctx); got != approval {
			t.Errorf("desk run approval = %+v", got)
		}
		draft, err := WithRunScenarios(nil).LoadScenario(ctx, key)
		if err != nil {
			t.Errorf("desk draft unavailable: %v", err)
		} else if digest := sha256.Sum256([]byte(draft.FlowData)); hex.EncodeToString(digest[:]) != approval.FlowSHA256 {
			t.Errorf("desk draft was rewritten before the run: %q", draft.FlowData)
		}
		runner.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{
			"direction": "received", "messageType": "response", "method": "REGISTER", "responseCode": 200,
		}})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": key})
		return nil
	}
	out, err := service.RunDeskTest("Load", flow, []string{"REGISTER=200"}, id, approval)
	if err != nil || !out.Result.Passed {
		t.Fatalf("desk run with approval: %+v %v", out.Result, err)
	}
	ctx = nil
	runner.start = func(key string) error {
		if got := ports.RegisterApprovalFromContext(ctx); got != nil {
			t.Errorf("unapproved desk run carried %+v", got)
		}
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": key})
		return nil
	}
	if _, err := service.RunDeskTest("Load", flow, []string{"REGISTER=200"}, id, nil); err != nil {
		t.Fatal(err)
	}
	if ctx == nil {
		t.Fatal("unapproved desk run did not reach the runner")
	}
}

type contextRunner struct {
	*testRunner
	ctx *context.Context
}

func (r *contextRunner) SetContext(ctx context.Context) { *r.ctx = ctx }

func TestRegisterOverlayRegistrationEventsReachFrontendWithoutChangingResults(t *testing.T) {
	run := func(registration bool) (received []map[string]any, sequences []any, eventCount int64, passed bool) {
		store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer store.Close()
		runner := &testRunner{}
		service := NewService(runner)
		service.SetLogSink(store)
		service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
			if name == ports.EventRegistration {
				received = append(received, data)
			} else if name != EventSuiteStep {
				sequences = append(sequences, data["sequence"])
			}
		}))
		runner.start = func(id string) error {
			if registration {
				runner.emitter.Emit(ports.EventRegistration, map[string]any{
					"scenarioId": id, "instanceId": "pool", "total": 2, "registered": 1, "failed": 0, "done": false,
					"items": []map[string]any{{"dn": "0200", "status": "registered", "code": 200, "reason": "", "authUser": "alice", "registrar": "127.0.0.1:5060", "expires": 120}},
				})
			}
			runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
			runner.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{
				"direction": "received", "messageType": "response", "method": "REGISTER", "responseCode": 200, "callId": "reg",
			}})
			if registration {
				runner.emitter.Emit(ports.EventRegistration, map[string]any{"scenarioId": id, "instanceId": "pool", "total": 2, "registered": 2, "failed": 0, "done": true, "items": []map[string]any{}})
			}
			runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}
		outcome, err := service.RunMonitoredTest("saved", []string{"REGISTER=200"}, "", "run-1", nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := store.Flush(t.Context()); err != nil {
			t.Fatal(err)
		}
		page, err := store.ListRuns(t.Context(), app.RunFilter{})
		if err != nil || len(page.Runs) != 1 {
			t.Fatalf("runs: %+v %v", page, err)
		}
		return received, sequences, page.Runs[0].EventCount, outcome.Result.Passed
	}
	_, baselineSequences, baselineCount, baselinePassed := run(false)
	received, sequences, count, passed := run(true)
	if len(received) != 2 || received[0]["runId"] != "run-1" || received[0]["registered"] != 1 || received[1]["done"] != true || received[1]["total"] != 2 {
		t.Fatalf("frontend registration events = %+v", received)
	}
	if !passed || !baselinePassed || count != baselineCount || len(sequences) != len(baselineSequences) {
		t.Fatalf("registration events changed the run: passed=%v events=%d/%d sequences=%v/%v", passed, count, baselineCount, sequences, baselineSequences)
	}
	for i := range sequences {
		first, _ := baselineSequences[0].(int64)
		base, _ := baselineSequences[i].(int64)
		start, _ := sequences[0].(int64)
		got, _ := sequences[i].(int64)
		if got-start != base-first {
			t.Fatalf("registration events consumed log sequence numbers: %v vs %v", sequences, baselineSequences)
		}
	}
}
