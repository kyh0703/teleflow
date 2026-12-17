package diago

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"

	"teleflow/internal/app/scenario/templates"
)

type recordingPBX struct {
	mu    sync.Mutex
	calls []string
}

func (p *recordingPBX) snapshot() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	calls := slices.Clone(p.calls)
	slices.Sort(calls)
	return calls
}

func startRecordingPBX(t *testing.T, port int) *recordingPBX {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	ua := newSIPInfoTestUA(t)
	srv, err := sipgo.NewServer(ua)
	if err != nil {
		t.Fatal(err)
	}
	pbx := diago.NewDiago(ua, diago.WithServer(srv), diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1", BindPort: port, ExternalHost: "127.0.0.1", ExternalPort: port}))
	recorder := &recordingPBX{}
	if err := pbx.ServeBackground(ctx, func(call *diago.DialogServerSession) {
		recorder.mu.Lock()
		pair := call.FromUser() + "->" + call.InviteRequest.Recipient.User
		recorder.calls = append(recorder.calls, pair)
		if headers := call.InviteRequest.GetHeaders("X-Route"); len(headers) != 1 || headers[0].Value() != pair {
			t.Errorf("received INVITE for %s with mismatched X-Route: %v", pair, headers)
		}
		recorder.mu.Unlock()
		if _, err := call.Answer(diago.AnswerOptions{}); err == nil {
			<-call.Context().Done()
		}
	}); err != nil {
		t.Fatal(err)
	}
	return recorder
}

func runValuesPool(t *testing.T, basePort int, csv string, eachRowOnce bool, totalCalls int) []string {
	t.Helper()
	engine, repo, events := newTestEngine(t, basePort)
	port := nextAvailableUDPPort(t)
	pbx := startRecordingPBX(t, port)
	starter, err := templates.Build(templates.Request{Kind: templates.TrunkLoad, Name: "Values pool", PBXHost: "127.0.0.1", PBXPort: port,
		Transport: "udp", TargetNumber: "600", CallerNumber: "1000", CPS: 10, Concurrency: 2, TotalCalls: totalCalls}, 0)
	if err != nil {
		t.Fatal(err)
	}
	var flow map[string]any
	if err := json.Unmarshal([]byte(starter.FlowData), &flow); err != nil {
		t.Fatal(err)
	}
	for _, raw := range flow["nodes"].([]any) {
		node := raw.(map[string]any)
		data := node["data"].(map[string]any)
		switch {
		case node["type"] == "trunkPool":
			data["ani"], data["valuesCsv"], data["valuesEachRowOnce"] = "{{caller}}", csv, eachRowOnce
		case data["command"] == "MakeCall":
			data["number"] = "{{number}}"
			data["sipHeaders"] = []any{map[string]any{"name": "X-Route", "value": "{{caller}}->{{number}}"}}
		}
	}
	edited, err := json.Marshal(flow)
	if err != nil {
		t.Fatal(err)
	}
	scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", starter.Name, string(edited))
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
	if !waitForEvent(t, events, EventCompleted, 15*time.Second) {
		t.Fatalf("pool did not complete: %+v", events.GetEventsByName(EventFailed))
	}
	return pbx.snapshot()
}

func TestTrunkPoolTakesCallerAndNumberFromValuesRows(t *testing.T) {
	got := runValuesPool(t, 20300, "caller,number\n1000,600\n0099+1,700\n", false, 4)
	want := []string{"0099->700", "0100->700", "1000->600", "1000->600"}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("calls on the wire: %v, want %v", got, want)
	}
}

func TestTrunkPoolUsesEachValuesRowOnce(t *testing.T) {
	got := runValuesPool(t, 20400, "caller,number\n1000,600\n1001,601\n", true, 10)
	want := []string{"1000->600", "1001->601"}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("calls on the wire: %v, want %v", got, want)
	}
}

func TestTrunkPoolWithUnsafeValuesRowSendsNothing(t *testing.T) {
	engine, repo, _ := newTestEngine(t, 20500)
	port := nextAvailableUDPPort(t)
	pbx := startRecordingPBX(t, port)
	starter, err := templates.Build(templates.Request{Kind: templates.TrunkLoad, Name: "Unsafe values", PBXHost: "127.0.0.1", PBXPort: port,
		Transport: "udp", TargetNumber: "600", CallerNumber: "1000", CPS: 10, Concurrency: 2, TotalCalls: 2}, 0)
	if err != nil {
		t.Fatal(err)
	}
	var flow map[string]any
	if err := json.Unmarshal([]byte(starter.FlowData), &flow); err != nil {
		t.Fatal(err)
	}
	for _, raw := range flow["nodes"].([]any) {
		node := raw.(map[string]any)
		data := node["data"].(map[string]any)
		switch {
		case node["type"] == "trunkPool":
			data["ani"], data["valuesCsv"] = "{{caller}}", fmt.Sprintf("caller,number\n1000,600\n,600@127.0.0.1:%d\n", port)
		case data["command"] == "MakeCall":
			data["number"] = "{{number}}"
		}
	}
	edited, err := json.Marshal(flow)
	if err != nil {
		t.Fatal(err)
	}
	scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", starter.Name, string(edited))
	if err != nil {
		t.Fatal(err)
	}
	if err := engine.StartScenario(scenario.ID); err == nil {
		_ = engine.StopScenario()
		t.Fatal("a values file with an unsafe row must stop the run before it starts")
	}
	time.Sleep(300 * time.Millisecond)
	if calls := pbx.snapshot(); len(calls) != 0 {
		t.Fatalf("no row may be dialed when any row is unsafe, got %v", calls)
	}
}
