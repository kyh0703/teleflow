package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

const loadOverrideFlow = `{
	"revision":9007199254740993,
	"nodes":[
		{"id":"idle","type":"trunkPool","data":{"cps":1,"maxCall":4,"concurrencyCall":1}},
		{"id":"out","type":"trunkPool","position":{"x":123},"data":{"cps":2,"maxCall":10,"concurrencyCall":3,"continueOnCallFailure":true}},
		{"id":"delay","type":"event","data":{"event":"Timeout","timeout":250}},
		{"id":"dial","type":"command","data":{"command":"MakeCall","number":"200","timeout":4500}},
		{"id":"connected","type":"event","data":{"event":"CONNECTED","timeout":30000}},
		{"id":"hold","type":"event","data":{"event":"TIMEOUT","timeout":1000,"measureRtp":true}},
		{"id":"release","type":"command","data":{"command":"Release"}},
		{"id":"failed","type":"event","data":{"event":"Timeout","timeout":500}},
		{"id":"draft","type":"command","data":{"command":"unfinished"}}
	],
	"edges":[
		{"source":"out","target":"delay"}, {"source":"delay","target":"dial"},
		{"source":"dial","target":"connected"}, {"source":"connected","target":"hold"},
		{"source":"hold","target":"release"}, {"source":"connected","target":"failed","sourceHandle":"failure"}
	]
}`

func compiledLoadFlow(t *testing.T, flow string) *domain.ExecutionGraph {
	t.Helper()
	runnable, err := compiler.FilterRunnableFlowData(flow)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(runnable)
	if err != nil {
		t.Fatal(err)
	}
	return graph
}

func TestPrepareLoadOverridesRunnablePoolAndPreservesDraft(t *testing.T) {
	saved := scenariodomain.Scenario{ID: "saved", FlowData: loadOverrideFlow}
	run := saved
	id, err := prepareLoad(&run, loadOptions{cps: 50, maxCall: 10000, concurrency: 500, duration: 30 * time.Minute, holdTime: 10 * time.Second, live: true})
	if err != nil || id != "out" {
		t.Fatalf("selected pool = %q, error = %v", id, err)
	}
	graph := compiledLoadFlow(t, run.FlowData)
	pool := graph.Instances[id].Pool
	if pool.CPS != 50 || pool.MaxCalls != 10000 || pool.ConcurrencyCalls != 500 || !pool.ContinueOnCallFailure || pool.LoadPlan == nil || pool.LoadPlan.DurationSeconds != 1800 {
		t.Fatalf("wrong compiled load: %+v", pool)
	}
	for name, ms := range map[string]int{"delay": 250, "dial": 4500, "connected": 30000, "hold": 10000, "failed": 500} {
		if got := graph.Nodes[name].Timeout; got != time.Duration(ms)*time.Millisecond {
			t.Errorf("%s timeout = %s, want %dms", name, got, ms)
		}
	}
	var flow struct {
		Revision int64
		Nodes    []struct {
			ID       string
			Position struct{ X int }
		}
	}
	if err := json.Unmarshal([]byte(run.FlowData), &flow); err != nil {
		t.Fatal(err)
	}
	if saved.FlowData != loadOverrideFlow || flow.Revision != 9007199254740993 || flow.Nodes[1].Position.X != 123 || flow.Nodes[len(flow.Nodes)-1].ID != "draft" || graph.Nodes["hold"].Data["measureRtp"] != true {
		t.Error("load overrides changed saved data or lost editor and measurement settings")
	}
}

const loadTwoPools = `{"Nodes":[
	{"ID":"a","Type":"trunkPool","Data":{"cps":2,"maxCall":10,"concurrencyCall":1}},
	{"ID":"b","Type":"startPool","Data":{"startDn":"101","endDn":"102","cps":1,"maxCall":4,"concurrencyCall":1}},
	{"ID":"a-connected","Type":"event","Data":{"event":"Connected"}},
	{"ID":"a-hold","Type":"event","Data":{"event":"Timeout","timeout":800}},
	{"ID":"b-answer","Type":"command","Data":{"command":"Answer"}},
	{"ID":"b-hold","Type":"command","Data":{"command":"PlayAudio","builtinAudio":"hello-en","playbackMode":"loop","timeout":500}}
],"Edges":[{"Source":"a","Target":"a-connected"},{"Source":"a-connected","Target":"a-hold"},
	{"Source":"b","Target":"b-answer"},{"Source":"b-answer","Target":"b-hold"}]}`

func TestPrepareLoadSelectsOnlyNamedPoolInResolvedBundle(t *testing.T) {
	run := scenariodomain.Scenario{FlowData: loadTwoPools}
	id, err := prepareLoad(&run, loadOptions{poolID: "b", cps: 8, holdTime: 1250 * time.Millisecond})
	if err != nil || id != "b" {
		t.Fatalf("pool = %q, error = %v", id, err)
	}
	graph := compiledLoadFlow(t, run.FlowData)
	if graph.Instances["a"].Pool.CPS != 2 || graph.Nodes["a-hold"].Timeout != 800*time.Millisecond || graph.Instances["b"].Pool.CPS != 8 || graph.Nodes["b-hold"].Timeout != 1250*time.Millisecond || graph.Nodes["b-hold"].BuiltinAudio != "hello-en" {
		t.Error("wrong target pool or audio hold")
	}
}

func TestPrepareLoadPreservesRampAndSafetyLimits(t *testing.T) {
	original := strings.Replace(loadOverrideFlow, `"continueOnCallFailure":true`, `"loadPlan":{"durationSeconds":25,"stages":[{"seconds":30,"cps":6,"concurrent":2}],"repeat":true,"maxFailures":4,"minAsr":95,"maxLossPercent":0}`, 1)
	for _, opts := range []loadOptions{{cps: 5}, {concurrency: 4}} {
		assertLoadRejected(t, original, opts, "stage")
	}
	run := scenariodomain.Scenario{FlowData: original}
	if _, err := prepareLoad(&run, loadOptions{duration: time.Hour, maxCall: 999}); err != nil {
		t.Fatal(err)
	}
	pool := compiledLoadFlow(t, run.FlowData).Instances["out"].Pool
	p := pool.LoadPlan
	if pool.MaxCalls != 999 || pool.CPS != 6 || pool.ConcurrencyCalls != 2 || p == nil || p.DurationSeconds != 3600 || !p.Repeat || p.Stages[0].Seconds != 30 || p.MaxFailures != 4 || p.MinASR != 95 || p.MaxLossPercent == nil || *p.MaxLossPercent != 0 {
		t.Fatalf("lost ramp or threshold: %+v", p)
	}
}

func TestPrepareLoadLongSingleCall(t *testing.T) {
	for _, tc := range []struct {
		kind, number, audio string
		hold                time.Duration
	}{
		{templates.PBXIncoming, "", "", 8 * time.Hour},
		{templates.PBXOutgoing, "200", "count-ko", 24 * time.Hour},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			built, err := templates.Build(templates.Request{Kind: tc.kind, Name: "long call", PBXInstanceID: "lab", PBXHost: "127.0.0.1", Extension: "100", TargetNumber: tc.number, BuiltinAudio: tc.audio}, 0)
			if err != nil {
				t.Fatal(err)
			}
			run := scenariodomain.Scenario{FlowData: built.FlowData}
			if id, err := prepareLoad(&run, loadOptions{live: true}); err != nil || id != "" || run.FlowData != built.FlowData {
				t.Fatalf("live-only run changed flow or selected pool %q: %v", id, err)
			}
			if id, err := prepareLoad(&run, loadOptions{holdTime: tc.hold, live: tc.audio != ""}); err != nil || id != "" {
				t.Fatalf("single call selected pool %q: %v", id, err)
			}
			hold := compiledLoadFlow(t, run.FlowData).Nodes["hold-call"]
			if hold.Timeout != tc.hold || hold.BuiltinAudio != tc.audio || hold.Data["measureRtp"] != true {
				t.Fatalf("hold = %s, audio = %q, measurement = %v", hold.Timeout, hold.BuiltinAudio, hold.Data["measureRtp"])
			}
			assertLoadRejected(t, built.FlowData, loadOptions{holdTime: tc.hold, duration: time.Hour}, "pool")
		})
	}
}

func assertLoadRejected(t *testing.T, flow string, opts loadOptions, want string) {
	t.Helper()
	run := scenariodomain.Scenario{FlowData: flow}
	id, err := prepareLoad(&run, opts)
	if err == nil || !strings.Contains(strings.ToLower(err.Error()), want) || strings.Contains(err.Error(), "private-value") || id != "" || run.FlowData != flow {
		t.Fatalf("expected safe %q error without partial changes, got pool %q, error %v", want, id, err)
	}
}

func TestPrepareLoadRechecksCountedCSVHeaders(t *testing.T) {
	flow := strings.Replace(loadOverrideFlow, `"continueOnCallFailure":true`, `"valuesCsv":"x\n99990+1\n"`, 1)
	flow = strings.Replace(flow, `"number":"200"`, `"number":"200","sipHeaders":[{"name":"X-Case","value":"`+strings.Repeat("a", 1019)+`{{x}}"}]`, 1)
	assertLoadRejected(t, flow, loadOptions{maxCall: 11}, "--max-call")
}

func TestPrepareLoadRejectsInvalidOverridesAtomically(t *testing.T) {
	once := strings.Replace(loadOverrideFlow, `"continueOnCallFailure":true`, `"valuesCsv":"number\n100\n101\n","valuesEachRowOnce":true`, 1)
	for _, tc := range []struct {
		name, flow string
		opts       loadOptions
		want       string
	}{
		{"selection required", loadTwoPools, loadOptions{live: true}, "--pool"},
		{"unknown pool", loadTwoPools, loadOptions{poolID: "private-value"}, "--pool"},
		{"idle pool", loadOverrideFlow, loadOptions{poolID: "idle", cps: 10}, "--pool"},
		{"duplicate pool", strings.Replace(loadOverrideFlow, `"id":"idle"`, `"id":"out"`, 1), loadOptions{cps: 5}, "scenario"},
		{"once total", once, loadOptions{maxCall: 3}, "--max-call"},
		{"once concurrency", once, loadOptions{concurrency: 3}, "--concurrency"},
		{"incoming CSV match", `{"nodes":[{"id":"pool","type":"trunkPool","data":{"cps":3,"maxCall":10,"concurrencyCall":1,"valuesCsv":"number\n100\n101\n"}},{"id":"in","type":"event","data":{"event":"Incoming","number":"{{number}}"}}],"edges":[{"source":"pool","target":"in"}]}`, loadOptions{concurrency: 2}, "--concurrency"},
		{"bad graph", strings.Replace(loadOverrideFlow, `"MakeCall"`, `"private-value"`, 1), loadOptions{live: true}, "scenario"},
		{"bad JSON", `{"private-value":`, loadOptions{maxCall: 5}, "scenario"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertLoadRejected(t, tc.flow, tc.opts, tc.want)
		})
	}
}

func TestPrepareLoadSkipsIndependentReceivers(t *testing.T) {
	const receiver = `{"id":"rx","type":"phonePool","data":{"poolRole":"uas","pbxHost":"pbx.test","startDn":"901","endDn":"902"}},
		{"id":"incoming","type":"event","data":{"event":"Incoming"}},
		{"id":"release-rx","type":"command","data":{"command":"Release"}}`
	const edges = `{"source":"rx","target":"incoming"},{"source":"incoming","target":"release-rx"}`
	flow := strings.Replace(loadOverrideFlow, `"nodes":[`, `"nodes":[`+receiver+`,`, 1)
	flow = strings.Replace(flow, `"edges":[`, `"edges":[`+edges+`,`, 1)
	run := scenariodomain.Scenario{FlowData: flow}
	id, err := prepareLoad(&run, loadOptions{cps: 8})
	if err != nil || id != "out" {
		t.Fatalf("selected pool = %q, error = %v", id, err)
	}
	graph := compiledLoadFlow(t, run.FlowData)
	if graph.Instances["rx"].Pool.CPS != 0 || graph.Instances["out"].Pool.CPS != 8 {
		t.Fatal("load override did not stay on the outbound pool")
	}
	assertLoadRejected(t, flow, loadOptions{poolID: "rx", cps: 10}, "--pool")
	run = scenariodomain.Scenario{FlowData: `{"nodes":[` + receiver + `],"edges":[` + edges + `]}`}
	id, err = prepareLoad(&run, loadOptions{live: true})
	if err != nil || id != "rx" {
		t.Fatalf("live receiver selected pool = %q, error = %v", id, err)
	}
}

func TestPrepareLoadRejectsUnrelatedOrAmbiguousHolds(t *testing.T) {
	for _, replacement := range []string{
		`"type":"event","data":{"event":"Disconnected","waitForPeerHangup":true}`,
		`"type":"event","data":{"event":"Timeout","callId":"other"}`,
		`"type":"command","data":{"command":"PlayAudio","builtinAudio":"hello-ko","playbackMode":"once"}`,
		`"type":"command","data":{"command":"PlayAudio","builtinAudio":"hello-ko","playbackMode":"until_bye"}`,
	} {
		flow := strings.Replace(loadOverrideFlow, `"type":"event","data":{"event":"TIMEOUT","timeout":1000,"measureRtp":true}`, replacement, 1)
		assertLoadRejected(t, flow, loadOptions{holdTime: time.Second, cps: 9}, "--hold-time")
	}
	for _, flow := range []string{
		strings.Replace(loadOverrideFlow, `"command":"Release"`, `"command":"SendDTMF","digits":"1"`, 1),
		strings.Replace(loadOverrideFlow, `"sourceHandle":"failure"`, `"sourceHandle":"success"`, 1),
		strings.Replace(loadOverrideFlow, `"target":"failed"`, `"target":"hold"`, 1),
		strings.ReplaceAll(strings.ReplaceAll(loadTwoPools, `"startPool"`, `"trunk"`), `"trunkPool"`, `"trunk"`),
	} {
		assertLoadRejected(t, flow, loadOptions{holdTime: time.Second}, "--hold-time")
	}
}
