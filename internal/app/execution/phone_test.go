package execution

import (
	"context"
	"strings"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/ports"
	"testing"
)

type phoneRunner struct {
	testRunner
	ctx context.Context
}

func (r *phoneRunner) SetContext(ctx context.Context) { r.ctx = ctx }
func TestPhoneDualLine(t *testing.T) {
	r := new(phoneRunner)
	s := NewService(r)
	r.start = func(_ string) error {
		lines := ports.PhoneLines(r.ctx)
		if len(lines) != 1 || lines["4000"].SecondaryPort != 5098 || lines["4000"].RegistrationPolicy != "dual" || !ports.PhoneRecording(r.ctx, "4000") {
			t.Fatal("same-DN backup must be attached to one recorded phone")
		}
		return nil
	}
	req := templates.Request{PBXInstanceID: "lab", PBXHost: "127.0.0.1", PBXPort: 5097, Transport: "UDP", Extension: "4000", RecordAudio: true, RegistrationPolicy: "dual", SecondaryHost: "127.0.0.1", SecondaryPort: 5098, SecondaryRegisterIntervalSeconds: 120}
	if err := s.StartPhone([]templates.Request{req}); err != nil {
		t.Fatal(err)
	}
	if !s.WorkspaceBusy() {
		t.Fatal("workspace switch allowed with registered lines")
	}
	r.emitter.Emit(EventStopped, nil)
	if s.WorkspaceBusy() {
		t.Fatal("workspace switch blocked after phone stopped")
	}
	if err := s.SelectPhoneRegistrar("4000", true); err == nil {
		t.Fatal("changed route of a stopped phone")
	}
}
func TestPhoneSessionScope(t *testing.T) {
	r := new(phoneRunner)
	s := NewService(r)
	var events []string
	s.SetEventEmitter(emitFunc(func(name string, data map[string]any) { events = append(events, name) }))
	a := templates.Request{PBXInstanceID: "pbx", PBXHost: "127.0.0.1", PBXPort: 5071, Transport: "UDP", Extension: "4000", AuthID: "line", AuthPassword: "private", RecordAudio: true}
	b := a
	b.Extension = "5000"
	b.RecordAudio = false
	for _, bad := range [][]templates.Request{nil, {a, a}, {a, {Extension: "invalid"}}} {
		if err := s.StartPhone(bad); err == nil || strings.Contains(err.Error(), a.AuthPassword) {
			t.Fatalf("bad input error: %v", err)
		}
	}
	r.start = func(id string) error {
		lines := ports.PhoneLines(r.ctx)
		first := lines["4000"]
		if len(lines) != 2 || first.ID != "4000" || !first.Register || first.AuthPassword != "private" || first.PBXPort != "5071" || !ports.PhoneRecording(r.ctx, "4000") || ports.PhoneRecording(r.ctx, "5000") {
			t.Fatal("phone config lost")
		}
		return nil
	}
	if err := s.StartPhone([]templates.Request{a, b}); err != nil {
		t.Fatal(err)
	}
	if err := s.StartScenario("other", nil); err == nil {
		t.Fatal("concurrent start accepted")
	}
	before := s.logSequence.Load()
	r.emitter.Emit("scenario:phone-audio", map[string]any{"pcm": "private"})
	if s.logSequence.Load() != before || len(events) != 1 || events[0] != "scenario:phone-audio" {
		t.Fatal("device audio must be forwarded outside the log stream")
	}
	r.emitter.Emit(EventStopped, nil)
	r.start = func(id string) error {
		if ports.PhoneLines(r.ctx) != nil {
			t.Fatal("credentials leaked into next run")
		}
		return nil
	}
	if err := s.StartScenario("other", nil); err != nil {
		t.Fatal(err)
	}
	if err := s.StopPhone(); err == nil {
		t.Fatal("phone stop must not stop a scenario")
	}
	r.emitter.Emit(EventCompleted, nil)
}
