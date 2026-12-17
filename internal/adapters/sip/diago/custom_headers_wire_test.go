package diago

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/app/pcapimport"
	"teleflow/internal/app/scenario/templates"
	scenario "teleflow/internal/core/scenario/domain"
)

func TestCustomSIPHeadersOversizeUDPInvite(t *testing.T) {
	requireUDPNetworking(t)
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	ex, _ := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port, SipInstanceConfig{ID: "caller", DN: "100"})
	node := &GraphNode{Number: "200", SIPHeaders: wireStageHeaders(strings.Repeat("x", 1024))}
	err = ex.executeMakeCall(ctx, "caller", node)
	if !errors.Is(err, sip.ErrUDPMTUCongestion) || !strings.Contains(err.Error(), "UDP") || !strings.Contains(err.Error(), "1300") || strings.Contains(err.Error(), node.SIPHeaders[0].Value) {
		t.Fatalf("expected a size diagnostic without header contents, got %v", err)
	}
	if err := peer.SetReadDeadline(time.Now().Add(50 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	var packet [1]byte
	if _, err := peer.Read(packet[:]); !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("expected no UDP packet, got %v", err)
	}
}

func TestCustomSIPHeadersOnWire(t *testing.T) {
	ring := pcapimport.Step{Kind: pcapimport.Ring, Code: 180}
	answer := pcapimport.Step{Kind: pcapimport.Answer, Code: 200}
	for _, tc := range []struct {
		name  string
		steps []pcapimport.Step
		want  map[string]string
	}{
		{"caller ends", []pcapimport.Step{ring, answer, {Kind: pcapimport.Release, Caller: true}}, map[string]string{"INVITE 180": "Ringing", "INVITE 200": "Answer", "BYE 0": "Release"}},
		{"receiver ends", []pcapimport.Step{answer, {Kind: pcapimport.Release}}, map[string]string{"INVITE 200": "Answer", "BYE 0": "Release"}},
		{"rejected", []pcapimport.Step{{Kind: pcapimport.Reject, Code: 486}}, map[string]string{"INVITE 486": "Reject"}},
		{"cancelled", []pcapimport.Step{ring, {Kind: pcapimport.Cancel, Caller: true}}, map[string]string{"INVITE 180": "Ringing", "CANCEL 0": "Cancel"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			replay, err := templates.BuildPCAPScenario(tc.name, pcapimport.Call{Steps: tc.steps}, false)
			if err != nil {
				t.Fatal(err)
			}
			var flow FlowData
			if err := json.Unmarshal([]byte(replay.FlowData), &flow); err != nil {
				t.Fatal(err)
			}
			for _, n := range flow.Nodes {
				if n.Type != "command" {
					continue
				}
				n.Data["sipHeaders"] = []any{
					map[string]any{"name": "X-Stage", "value": n.Data["command"]},
					map[string]any{"name": "X-Stage", "value": "do-not-send", "enabled": false},
					map[string]any{"name": "X-Stage", "value": "서울:03"},
				}
			}
			payload, err := json.Marshal(flow)
			if err != nil {
				t.Fatal(err)
			}
			rules := []string{"INVITE=200"}
			if last := tc.steps[len(tc.steps)-1]; last.Kind == pcapimport.Cancel {
				rules = []string{"INVITE=487", "CANCEL=200"}
			} else if last.Kind == pcapimport.Reject {
				rules = []string{"INVITE=486"}
			}
			b, err := cibundle.Export(scenario.Scenario{ID: "replay", Name: tc.name, FlowData: string(payload)}, rules, "")
			if err != nil {
				t.Fatal(err)
			}
			var buf bytes.Buffer
			if err = b.Write(&buf); err != nil {
				t.Fatal(err)
			}
			decoded, err := cibundle.Decode(&buf)
			if err != nil {
				t.Fatal(err)
			}
			resolved, err := decoded.Resolve(nil)
			if err != nil {
				t.Fatal(err)
			}
			engine, repo, events := newTestEngine(t, 19900)
			saved, err := repo.CreateScenarioWithFlowData(t.Context(), "default", tc.name, resolved.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			if err = engine.StartScenario(saved.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			})
			if !waitForEvent(t, events, EventCompleted, 4*time.Second) {
				t.Fatalf("scenario failed: %+v", events.GetEventsByName(EventFailed))
			}
			tc.want["INVITE 0"] = "MakeCall"
			seen := make(map[string]bool)
			for _, event := range events.GetEventsByName(EventActionLog) {
				if event.Data["source"] != "sip" {
					continue
				}
				msg := event.Data["sipMessage"].(map[string]any)
				raw, _ := msg["raw"].(string)
				if msg["direction"] != "received" {
					continue
				}
				code, _ := msg["responseCode"].(int)
				key := fmt.Sprintf("%s %d", msg["method"], code)
				if stage, ok := tc.want[key]; ok {
					assertWireStages(t, raw, stage, "서울:03")
					seen[key] = true
				} else if strings.Contains(raw, "X-Stage:") {
					t.Errorf("custom header leaked onto %s", key)
				}
			}
			for key := range tc.want {
				if !seen[key] {
					t.Errorf("peer never received %s", key)
				}
			}
		})
	}
}
