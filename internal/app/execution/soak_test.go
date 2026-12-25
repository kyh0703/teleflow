package execution

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	logs "teleflow/internal/adapters/sqlite/runlog"
	"teleflow/internal/app/entitlement"
	"teleflow/internal/app/runlog"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/version"
)

func soakRequest() templates.SoakRequest {
	return templates.SoakRequest{Mode: "call", DurationSeconds: 259200, Phone: &templates.Request{
		PBXInstanceID: "lab", PBXHost: "127.0.0.1", PBXPort: 5060, Extension: "100", TargetNumber: "200", AuthID: "operator", AuthPassword: "secret-pass",
	}}
}

func TestSoakRefreshEvidenceAndTerminalAlerts(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		runner := &testRunner{}
		service := NewService(runner)
		response := func(method string, cseq uint32, code int, cleanup bool) {
			msg := map[string]any{"direction": "received", "messageType": "response", "method": method, "responseCode": code, "callId": "call", "cseq": cseq}
			if method == "REGISTER" {
				msg["callId"] = "reg"
			} else {
				msg["sessionExpires"], msg["sessionRefresher"] = uint32(1800), "uac"
			}
			runner.emitter.Emit(EventActionLog, map[string]any{"instanceId": "pbx-phone", "source": "sip", "sipMessage": msg, "scenarioCleanup": cleanup, "timestamp": time.Now().UnixMilli()})
		}
		runner.start = func(id string) error {
			response("REGISTER", 1, 401, false)
			response("REGISTER", 2, 200, false)
			runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
			response("INVITE", 11, 200, false)
			runner.emitter.Emit(EventNodeState, map[string]any{"nodeId": "hold-1", "newState": "running"})
			return nil
		}
		started, err := service.StartSoak(soakRequest())
		if err != nil || started.State != "running" || started.RunID == "" {
			t.Fatalf("starting soak: %+v %v", started, err)
		}
		time.Sleep(71 * time.Hour)
		response("REGISTER", 3, 503, false)
		response("REGISTER", 3, 503, false)
		response("REGISTER", 4, 200, false)
		response("UPDATE", 12, 200, false)
		response("UPDATE", 12, 200, false)
		response("INVITE", 13, 200, false)
		response("REGISTER", 5, 200, true)
		runner.emitter.Emit(ports.EventRTPTraffic, map[string]any{"instanceId": "pbx-phone", "sent": uint64(103), "received": uint64(87), "final": true})
		runner.emitter.Emit(EventFailed, map[string]any{"error": "unexpected BYE"})
		time.Sleep(time.Hour)
		got := service.GetSoakStatus()
		if got.State != "failed" || got.ElapsedSeconds != 71*3600 || got.RegisterOK != 2 || got.SessionRefreshes != 2 || got.SIPFailures != 1 || got.AlertCount < 2 || got.Error != "unexpected BYE" || got.Sent != 103 || got.Received != 87 {
			t.Fatalf("failed soak must keep its original counts and alert: %+v", got)
		}
		payload, err := json.Marshal(got)
		if err != nil || strings.Contains(string(payload), "secret-pass") || strings.Contains(string(payload), "operator") {
			t.Fatalf("status exposed credentials: %s (%v)", payload, err)
		}
		runner.start = func(id string) error { return nil }
		if err := service.StartScenario("ordinary", nil); err != nil {
			t.Fatal(err)
		}
		response("REGISTER", 6, 403, false)
		if err := service.StopSoak(got.RunID); err == nil {
			t.Fatal("stale soak stop reached an unrelated run")
		}
		runner.emitter.Emit(EventCompleted, nil)
		if after := service.GetSoakStatus(); after.State != "failed" || after.SIPFailures != 1 {
			t.Fatalf("unrelated run changed soak evidence: %+v", after)
		}
	})
}

func TestSoakRegistrationFailureIsLoggedWithoutCredentials(t *testing.T) {
	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{start: func(string) error { return errors.New("REGISTER: 403 Forbidden") }}
	service := NewService(runner)
	service.SetLogSink(store)
	if _, err := service.StartSoak(soakRequest()); err == nil {
		t.Fatal("startup failure reported success")
	}
	got := service.GetSoakStatus()
	if got.State != "failed" || got.AlertCount != 1 || got.LogRunID == "" || !strings.Contains(got.Error, "403") {
		t.Fatalf("missing failed run evidence: %+v", got)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	page, err := store.ListRuns(t.Context(), runlog.RunFilter{Outcome: "failed"})
	if err != nil || len(page.Runs) != 1 || page.Runs[0].ID != got.LogRunID || page.Runs[0].EventCount == 0 || strings.Contains(page.Runs[0].ScenarioName, "secret-pass") {
		t.Fatalf("missing or unsafe failed run log: %+v %v", page, err)
	}
}

func TestSoakHonorsExecutionEntitlement(t *testing.T) {
	date := version.ReleaseDate
	t.Cleanup(func() { version.ReleaseDate = date })
	version.ReleaseDate = "2026-12-12"
	service := NewService(&testRunner{start: func(string) error { t.Fatal("started without entitlement"); return nil }})
	for _, req := range []templates.SoakRequest{soakRequest(), {Mode: "loopback", DurationSeconds: 2}} {
		if _, err := service.StartSoak(req); !errors.Is(err, entitlement.ErrProLicenseRequired) {
			t.Fatalf("%s bypassed normal entitlement: %v", req.Mode, err)
		}
	}
}

type startingSoakRunner struct {
	testRunner
	ctx context.Context
}

func (r *startingSoakRunner) SetContext(ctx context.Context) { r.ctx = ctx }

func TestSoakFailsWhenBothRegistrarsAreLost(t *testing.T) {
	runner := &startingSoakRunner{}
	service := NewService(runner)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		runner.emitter.Emit(EventNodeState, map[string]any{"nodeId": "hold-1", "newState": "running"})
		return nil
	}
	req := soakRequest()
	req.Mode, req.Phone.TargetNumber = "registration", ""
	req.Phone.RegistrationPolicy, req.Phone.SecondaryHost, req.Phone.SecondaryPort = "dual", "127.0.0.1", 5070
	if _, err := service.StartSoak(req); err != nil {
		t.Fatal(err)
	}
	publish := func(primary, secondary string) {
		runner.emitter.Emit("scenario:registrar", map[string]any{"role": "primary", "status": primary})
		runner.emitter.Emit("scenario:registrar", map[string]any{"role": "secondary", "status": secondary})
	}
	publish("failed", "registered")
	if runner.ctx.Err() != nil {
		t.Fatal("one active binding must sustain the test")
	}
	publish("failed", "failed")
	if runner.ctx.Err() == nil {
		t.Fatal("full registrar outage silently continued the test")
	}
	runner.emitter.Emit(EventFailed, map[string]any{"error": "context canceled"})
	got := service.GetSoakStatus()
	if got.State != "failed" || !strings.Contains(got.Error, "registration") || got.AlertCount == 0 {
		t.Fatalf("registration failure was hidden: %+v", got)
	}
}

func TestSoakStopInterruptsPendingRegistration(t *testing.T) {
	runner := &startingSoakRunner{}
	service := NewService(runner)
	started := make(chan struct{})
	runner.start = func(string) error {
		close(started)
		<-runner.ctx.Done()
		return runner.ctx.Err()
	}
	finished := make(chan error, 1)
	go func() {
		_, err := service.StartSoak(soakRequest())
		finished <- err
	}()
	<-started
	status := service.GetSoakStatus()
	if status.State != "starting" || status.RunID == "" {
		t.Fatalf("pending run not stoppable: %+v", status)
	}
	if err := service.StopSoak(status.RunID); err != nil {
		t.Fatal(err)
	}
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	if got := service.GetSoakStatus(); got.State != "stopped" || got.AlertCount != 0 || got.Error != "" {
		t.Fatalf("manual cancellation reported failure: %+v", got)
	}
}
