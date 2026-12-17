package diago

import (
	"fmt"
	"testing"
	"time"

	"teleflow/internal/app/pcapimport"
	"teleflow/internal/app/scenario/templates"
)

func TestPCAPCancelledCallLifecycle(t *testing.T) {
	for _, tc := range []struct {
		name string
		ring bool
		keep bool
	}{
		{"trying only", false, false},
		{"ringing fast", true, false},
		{"delayed ringing after trying", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			call := pcapimport.Call{FinalCode: 487}
			if tc.ring {
				call.Steps = append(call.Steps, pcapimport.Step{Kind: pcapimport.Ring, Code: 180, AtMS: 375})
			}
			call.Steps = append(call.Steps, pcapimport.Step{Kind: pcapimport.Cancel, AtMS: 490, Caller: true})
			flow, err := templates.BuildPCAPScenario(tc.name, call, tc.keep)
			if err != nil {
				t.Fatal(err)
			}
			engine, repo, events := newTestEngine(t, 19900)
			row, err := repo.CreateScenarioWithFlowData(t.Context(), "default", flow.Name, flow.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			if err := engine.StartScenario(row.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			})
			if !waitForEvent(t, events, EventCompleted, 7*time.Second) {
				t.Fatalf("cancelled call failed: %+v", events.GetEventsByName(EventFailed))
			}
			seen := map[string]int{}
			var callID, branch string
			var seq uint32
			var receiverACK bool
			for i, event := range events.GetEventsByName(EventActionLog) {
				data := event.Data
				if data["level"] == "error" {
					t.Errorf("successful CANCEL logged as an error: %v", data["message"])
				}
				if data["source"] != "sip" {
					continue
				}
				msg := data["sipMessage"].(map[string]any)
				if data["instanceId"] == "receiver" {
					if msg["direction"] == "received" && msg["method"] == "ACK" && msg["callId"] == callID && msg["cseq"] == seq && msg["branch"] == branch {
						receiverACK = true
					}
					continue
				}
				code, _ := msg["responseCode"].(int)
				key := fmt.Sprintf("%s %s %d", msg["direction"], msg["method"], code)
				if key == "sent INVITE 0" && callID == "" {
					callID, _ = msg["callId"].(string)
					branch, _ = msg["branch"].(string)
					seq, _ = msg["cseq"].(uint32)
				}
				if callID == "" || branch == "" || msg["callId"] != callID || msg["cseq"] != seq || msg["branch"] != branch {
					t.Fatalf("%s did not match the initial INVITE: %v %v %v", key, msg["callId"], msg["cseq"], msg["branch"])
				}
				if msg["method"] == "BYE" || key == "received INVITE 200" {
					t.Fatalf("answered a cancelled call: %s", key)
				}
				if seen[key] == 0 {
					seen[key] = i + 1
				}
			}
			if !receiverACK {
				t.Fatal("local receiver shut down before the ACK for 487 arrived")
			}
			provisional := "received INVITE 100"
			if tc.ring {
				provisional = "received INVITE 180"
			}
			cancel := seen["sent CANCEL 0"]
			if seen[provisional] == 0 || seen[provisional] >= cancel || seen["received CANCEL 200"] <= cancel || seen["received INVITE 487"] <= cancel || seen["sent ACK 0"] <= seen["received INVITE 487"] {
				t.Fatalf("invalid cancellation exchange: %v", seen)
			}
		})
	}
}
