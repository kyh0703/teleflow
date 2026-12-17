package diago

import (
	"context"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/app/execution"
	"teleflow/internal/app/scenario/templates"
)

func newSoakWire(t *testing.T) (*execution.Service, *TestEventEmitter, *Engine) {
	t.Helper()
	requireUDPNetworking(t)
	engine := NewEngine(execution.WithRunScenarios(nil))
	engine.im.nextPort = nextAvailableUDPPort(t)
	service := execution.NewService(engine)
	service.SetContext(t.Context())
	events := &TestEventEmitter{}
	service.SetEventEmitter(events)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := service.Shutdown(ctx); err != nil {
			t.Errorf("shutting down soak: %v", err)
		}
	})
	return service, events, engine
}

func TestSoakLoopbackWire(t *testing.T) {
	service, events, _ := newSoakWire(t)
	run, err := service.StartSoak(templates.SoakRequest{Mode: "loopback", DurationSeconds: 1, DelayMS: 40, JitterMS: 20, LossPercent: 20})
	if err != nil {
		t.Fatal(err)
	}
	if !waitForEvent(t, events, EventCompleted, 3*time.Second) {
		t.Fatalf("local call failed: %+v", service.GetSoakStatus())
	}
	got := service.GetSoakStatus()
	if got.RunID != run.RunID || got.State != "completed" || got.ElapsedSeconds != 1 || got.Sent < 20 || got.Received < 20 || got.Dropped < 5 || got.Lost < 4 || got.JitterMS == nil || *got.JitterMS <= 0 {
		t.Fatalf("missing local RTP impairments or receiver measurements: %+v", got)
	}
	if got.CallID == "" || got.SessionExpires != 1800 || got.RegisterOK != 0 {
		t.Fatalf("missing negotiated session or unexpected PBX traffic: %+v", got)
	}
}

type soakTimerEvents struct {
	*TestEventEmitter
	engine *Engine
	ticks  chan *sessionTimerTick
}

func (e *soakTimerEvents) Emit(name string, data map[string]any) {
	if name == EventStarted {
		caller, err := e.engine.im.GetInstance("caller")
		if err == nil {
			caller.sessionTimerSchedule = sessionTimerTestSchedule(e.ticks)
		}
	}
	e.TestEventEmitter.Emit(name, data)
}

func TestSoakRenewsSameDialogThenFailsRemoteHangup(t *testing.T) {
	service, events, engine := newSoakWire(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	ticks := make(chan *sessionTimerTick, 4)
	service.SetEventEmitter(&soakTimerEvents{events, engine, ticks})
	if _, err := service.StartSoak(templates.SoakRequest{Mode: "loopback", DurationSeconds: 259200}); err != nil {
		t.Fatal(err)
	}
	if !waitForNodeState(t, events, "hold-1", NodeStateRunning, time.Second) {
		t.Fatal("hold did not start")
	}
	initial := service.GetSoakStatus()
	midpoint := awaitSessionTimerTick(t, ctx, ticks, 900*time.Second)
	midpoint.fire()
	awaitSessionTimerTick(t, ctx, ticks, 900*time.Second)
	updated := service.GetSoakStatus()
	if initial.CallID == "" || initial.CallID != updated.CallID || updated.SessionRefreshes != 1 {
		t.Fatalf("session was not refreshed on the initial call: %+v", updated)
	}
	if err := engine.executor.executeRelease(ctx, "receiver", &GraphNode{}); err != nil {
		t.Fatal(err)
	}
	if !waitForEvent(t, events, EventFailed, time.Second) {
		t.Fatalf("missing immediate failure after BYE: %+v", service.GetSoakStatus())
	}
	got := service.GetSoakStatus()
	if got.State != "failed" || got.CallID != initial.CallID || got.AlertCount < 1 || got.ElapsedSeconds >= got.DurationSeconds {
		t.Fatalf("remote hangup did not interrupt the original call: %+v", got)
	}
	for _, event := range events.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if msg["method"] == "INVITE" && event.Data["source"] == "sip" && msg["callId"] != initial.CallID {
			t.Fatal("unexpected redial after remote hangup")
		}
	}
}

func TestSoakRefreshesEarlyForNegotiatedContactAndStops(t *testing.T) {
	service, events, _ := newSoakWire(t)
	trace := &ringGroupWireEvents{events: events, changed: make(chan struct{}, 1)}
	service.SetEventEmitter(trace)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	phone := &templates.Request{PBXInstanceID: "lab", PBXHost: "127.0.0.1", PBXPort: pbx.LocalAddr().(*net.UDPAddr).Port, Extension: "310", RegisterIntervalSeconds: 120}
	started := pairWireAsync(func() error {
		_, err := service.StartSoak(templates.SoakRequest{Mode: "registration", Phone: phone, DurationSeconds: 86400})
		return err
	})
	initial, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	res := sip.NewResponseFromRequest(initial, 200, "OK", nil)
	contact := initial.Contact()
	contact.Params.Add("expires", "1")
	res.AppendHeader(contact)
	res.AppendHeader(sip.NewHeader("Expires", "120"))
	writePRACKWire(t, pbx, addr, res)
	if err := <-started; err != nil {
		t.Fatal(err)
	}
	if err := pbx.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	refresh, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	if refresh.CallID().Value() != initial.CallID().Value() || refresh.CSeq().SeqNo <= initial.CSeq().SeqNo || headerValue(refresh.GetHeader("Expires")) == "0" {
		t.Fatal("soak did not refresh the original binding before contact expiry")
	}
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(refresh, 200, "OK", nil))
	trace.messageWhen(t, ctx, "pbx-phone", "received", "REGISTER", 200, func(msg map[string]any) bool {
		return msg["cseq"] == refresh.CSeq().SeqNo
	})
	if err := pbx.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	run := service.GetSoakStatus()
	if err := service.StopSoak("stale"); err == nil {
		t.Fatal("stale stop accepted")
	}
	stopped := pairWireAsync(func() error { return service.StopSoak(run.RunID) })
	unregisterPairWire(t, pbx, initial)
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
	got := service.GetSoakStatus()
	if got.State != "stopped" || got.CallID != "" || got.AlertCount != 0 || got.RegisterOK != 2 || len(events.GetEventsByName(EventFailed)) != 0 {
		t.Fatalf("unexpected soak evidence after stop: %+v", got)
	}
}
