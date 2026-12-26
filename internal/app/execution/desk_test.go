package execution

import (
	"context"
	"testing"
	"testing/synctest"

	"teleflow/internal/core/execution/ports"
)

func TestDeskDoesNotPassPartialCallFailure(t *testing.T) {
	for _, sample := range []ports.PoolLoadSample{{Failed: 1}, {TimedOut: 1}, {OneWay: 1}, {}} {
		runner := &testRunner{}
		service := NewService(runner)
		runner.start = func(id string) error {
			runner.emitter.Emit(EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{
				"direction": "received", "messageType": "response", "method": "INVITE", "responseCode": 200, "callId": "ok",
			}})
			sample.Planned, sample.Final, sample.PoolID = 2, true, "caller"
			runner.emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": sample})
			runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}
		out, err := service.RunDeskTest("Group", `{}`, []string{"INVITE=200"}, "66c11752-376c-4613-95c9-ed4d37593a13", nil)
		if err != nil || out.Result.Passed != (sample.Failed+sample.TimedOut+sample.OneWay == 0) {
			t.Fatalf("unexpected verdict %+v: %v", out.Result, err)
		}
	}
}

func TestDeskRunOwnsEarlyRegistrationAndCancellation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		runner := &startingSoakRunner{}
		s := NewService(runner)
		const flow = `{"nodes":[],"edges":[]}`
		const id = "66c11752-376c-4613-95c9-ed4d37593a13"
		s.SetEventEmitter(emitFunc(func(event string, data map[string]any) {
			if data["runId"] != id {
				t.Errorf("%s attributed to %v", event, data["runId"])
			}
		}))
		runner.start = func(key string) error {
			plan, err := WithRunScenarios(nil).LoadScenario(runner.ctx, key)
			if err != nil || key != "desk-"+id || plan.FlowData != flow || plan.Name != "Load" {
				t.Errorf("wrong run plan: %v", err)
			}
			runner.emitter.Emit(EventActionLog, map[string]any{"message": "registering"})
			runner.emitter.Emit(ports.EventRTPTraffic, map[string]any{})
			<-runner.ctx.Done()
			return runner.ctx.Err()
		}
		go func() {
			out, err := s.RunDeskTest("Load", flow, []string{"REGISTER=200"}, id, nil)
			if err != nil || out.Result.Execution != "stopped" {
				t.Errorf("stop reported %v %v", out.Result.Execution, err)
			}
		}()
		synctest.Wait()
		if err := s.StopMonitoredTest("stale"); err == nil || runner.ctx.Err() != nil {
			t.Fatal("stale stop crossed run boundary")
		}
		if err := s.StopMonitoredTest(id); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if runner.ctx.Err() != context.Canceled || s.WorkspaceBusy() {
			t.Fatal("registration still running")
		}
	})
}
