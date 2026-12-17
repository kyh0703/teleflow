package diago

import (
	"context"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

type monitorWire struct {
	pairWire
	results chan map[string]any
}

func (w *monitorWire) Emit(name string, data map[string]any) {
	w.pairWire.Emit(name, data)
	if name == "scenario:pbx-monitor" {
		w.results <- data
	}
}

func startMonitorWire(t *testing.T, policy string) *monitorWire {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	w := &monitorWire{results: make(chan map[string]any, 32)}
	w.Engine, w.ctx = NewEngine(nil), ctx
	w.primary = prackWireSocket(t, ctx)
	w.states, w.updates = make(chan map[string]any, 32), make(chan map[string]any, 32)
	w.im.nextPort = nextAvailableUDPPort(t)
	lines := phoneTestLines(w.primary, "200")
	cfg := lines["200"]
	cfg.Kind, cfg.RegistrationPolicy = "phone", policy
	cfg.MonitorEnabled, cfg.MonitorIntervalSeconds, cfg.MonitorFailureLimit = true, 1, 2
	if policy != "single" {
		w.secondary = prackWireSocket(t, ctx)
		cfg.SecondaryHost, cfg.SecondaryPort = "localhost", w.secondary.LocalAddr().(*net.UDPAddr).Port
	}
	lines["200"] = cfg
	w.SetContext(ports.WithPhoneLines(ctx, lines, nil))
	w.SetEventEmitter(w)
	w.started = pairWireAsync(func() error { return w.StartScenario("phone") })
	t.Cleanup(func() {
		cancel()
		if w.IsRunning() {
			_ = w.StopScenario()
		}
	})
	return w
}

func (w *monitorWire) expectMonitor(t *testing.T, role, status string, code, failures int) {
	t.Helper()
	peer, host := w.primary, "127.0.0.1"
	if role == "secondary" {
		peer, host = w.secondary, "localhost"
	}
	select {
	case event := <-w.results:
		rtt, hasRTT := event["rttMs"].(int64)
		at, _ := event["timestamp"].(int64)
		if event["instanceId"] != "200" || event["scenarioId"] != "phone" || event["role"] != role || event["host"] != host ||
			event["port"] != peer.LocalAddr().(*net.UDPAddr).Port || event["status"] != status || event["code"] != code ||
			event["failures"] != failures || event["limit"] != 2 || event["interval"] != 1 || !hasRTT || rtt < 0 || at <= 0 {
			t.Fatalf("expected %s %s %d after %d failures, got %v", role, status, code, failures, event)
		}
	case <-w.ctx.Done():
		t.Fatalf("waiting for %s %s: %v", role, status, w.ctx.Err())
	}
}

func (w *monitorWire) stopped(t *testing.T, done <-chan error, count int) {
	t.Helper()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if events := w.GetEventsByName("scenario:pbx-monitor"); len(events) != count {
		t.Fatalf("expected %d completed probes, got %v", count, events)
	}
	for _, item := range w.GetEventsByName(EventActionLog) {
		msg, _ := item.Data["sipMessage"].(map[string]any)
		if msg["method"] == "OPTIONS" {
			t.Fatalf("monitor leaked into call timeline: %v", msg)
		}
	}
}

func TestPBXMonitorSingleOnWire(t *testing.T) {
	w := startMonitorWire(t, "single")
	reg, addr := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	writePRACKWire(t, w.primary, addr, sip.NewResponseFromRequest(reg, 200, "OK", nil))
	w.ready(t)
	probe, from := readCorrelationWireRequest(t, w.primary, sip.OPTIONS)
	if probe.Recipient.String() != reg.Recipient.String() || from.String() != addr.String() || probe.To().Params.Has("tag") || probe.CallID().Value() == reg.CallID().Value() {
		t.Fatalf("expected an out-of-dialog probe from the registered socket: %v", probe)
	}
	writePRACKWire(t, w.primary, from, sip.NewResponseFromRequest(probe, 503, "Unavailable", nil))
	w.expectMonitor(t, "primary", "warning", 503, 1)
	unanswered, _ := readCorrelationWireRequest(t, w.primary, sip.OPTIONS)
	w.expectMonitor(t, "primary", "failed", 0, 2)
	for {
		next, from := readCorrelationWireRequest(t, w.primary, sip.OPTIONS)
		if next.CallID().Value() != unanswered.CallID().Value() {
			writePRACKWire(t, w.primary, from, sip.NewResponseFromRequest(next, 200, "OK", nil))
			break
		}
	}
	w.expectMonitor(t, "primary", "recovered", 200, 0)
	readCorrelationWireRequest(t, w.primary, sip.OPTIONS)
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, reg)
	w.stopped(t, done, 3)
}

func TestPBXMonitorIndependentOnWire(t *testing.T) {
	w := startMonitorWire(t, "independent")
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 200, "OK", nil))
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 200, "OK", nil))
	w.ready(t)
	for i, status := range []string{"warning", "failed", "failed", "failed", "failed"} {
		p, from := readCorrelationWireRequest(t, w.primary, sip.OPTIONS)
		writePRACKWire(t, w.primary, from, sip.NewResponseFromRequest(p, 503, "Unavailable", nil))
		w.expectMonitor(t, "primary", status, 503, i+1)
		s, from := readCorrelationWireRequest(t, w.secondary, sip.OPTIONS)
		writePRACKWire(t, w.secondary, from, sip.NewResponseFromRequest(s, 200, "OK", nil))
		w.expectMonitor(t, "secondary", "ok", 200, 0)
	}
	w.hangup(t, w.primary, w.dial(t, w.primary))
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, primary)
	unregisterPairWire(t, w.secondary, secondary)
	w.stopped(t, done, 10)
}
