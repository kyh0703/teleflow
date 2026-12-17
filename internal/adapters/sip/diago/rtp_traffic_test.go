package diago

import (
	"testing"
	"time"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestLiveRTPTrafficStarter(t *testing.T) {
	file, err := templates.PrepareBuiltInTone(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	starters, err := templates.BuildBuiltInScenarios(file)
	if err != nil {
		t.Fatal(err)
	}
	var flow string
	for _, starter := range starters {
		if starter.ID == "builtin-check-call-audio" {
			flow = starter.FlowData
			break
		}
	}
	if flow == "" {
		t.Fatal("missing two-way audio starter")
	}
	for _, terminal := range []string{EventCompleted, EventStopped} {
		t.Run(terminal, func(t *testing.T) {
			engine, repo, events := newTestEngine(t, 19800)
			engine.SetContext(ports.WithLiveRTP(t.Context()))
			scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "two-way audio", flow)
			if err != nil {
				t.Fatal(err)
			}
			if err := engine.StartScenario(scenario.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			})
			if terminal == EventStopped {
				for _, node := range []string{"caller-audio", "receiver-audio"} {
					if !waitForNodeState(t, events, node, NodeStateRunning, 2*time.Second) {
						t.Fatalf("%s did not start: %v", node, events.GetEventsByName(EventFailed))
					}
				}
				if err := engine.StopScenario(); err != nil {
					t.Fatal(err)
				}
			}
			if !waitForEvent(t, events, terminal, 4*time.Second) {
				t.Fatalf("missing %s: %v", terminal, events.GetEventsByName(EventFailed))
			}
			checkStarterTraffic(t, events, terminal)
		})
	}
}

func checkStarterTraffic(t *testing.T, events *TestEventEmitter, terminal string) {
	t.Helper()
	type leg struct {
		sent, received uint64
		at             int64
		measured       int
		live, final    bool
	}
	legs := map[string]*leg{"caller": {}, "receiver": {}}
	var callID string
	for _, event := range events.GetEvents() {
		data := event.Data
		instance, _ := data["instanceId"].(string)
		l := legs[instance]
		switch event.Name {
		case EventActionLog:
			msg, _ := data["sipMessage"].(map[string]any)
			if data["source"] == "sip" && msg["method"] == "INVITE" && msg["messageType"] == "request" {
				callID = msg["callId"].(string)
			}
		case ports.EventRTPQuality:
			l.measured = data["rtpQuality"].(rtpquality.Sample).Received
		case ports.EventRTPTraffic:
			if l == nil || callID == "" || data["sipCallId"] != callID {
				t.Fatalf("traffic not tied to the wire INVITE %q: %v", callID, data)
			}
			if data["warnRtp"] != true {
				t.Fatalf("missing default RTP warning policy: %v", data)
			}
			sent, received := data["sent"].(uint64), data["received"].(uint64)
			at, final := data["timestamp"].(int64), data["final"].(bool)
			active, enabled := data["rxActive"].(bool), data["rxEnabled"].(bool)
			if l.at == 0 && (final || sent != 0 || !enabled || active) {
				t.Fatalf("missing pre-playback baseline: %v", data)
			}
			if l.final || at <= 0 || at < l.at || sent < l.sent || received < l.received {
				t.Fatalf("out-of-order traffic: %+v then %v", l, data)
			}
			l.live = l.live || !final && enabled && active && sent > 0 && received > 0
			l.sent, l.received, l.at, l.final = sent, received, at, final
		case terminal:
			for id, leg := range legs {
				if !leg.final {
					t.Fatalf("%s missing final snapshot before %s: %+v", id, terminal, leg)
				}
			}
		}
	}
	if terminal == EventCompleted {
		for id, peer := range map[string]string{"caller": "receiver", "receiver": "caller"} {
			leg := legs[id]
			if !leg.live || leg.measured <= 0 || leg.received < uint64(leg.measured) || leg.received > legs[peer].sent {
				t.Fatalf("%s did not report two-way traffic alongside audio measurement: %+v", id, leg)
			}
		}
	}
}
