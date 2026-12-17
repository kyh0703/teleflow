package templates_test

import (
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/pcapimport"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
)

func TestPCAPBuildsPrivateDynamicLoopback(t *testing.T) {
	call := pcapimport.Call{
		CallID: "private-id", Caller: "private-caller", Receiver: "private-receiver", Transport: "TCP",
		Warnings: []string{"private-warning"}, Signals: []pcapimport.Signal{{Method: "private-method"}},
		Steps: []pcapimport.Step{
			{Kind: pcapimport.Ring, Code: 180, AtMS: 300},
			{Kind: pcapimport.Answer, Code: 200, AtMS: 850},
			{Kind: pcapimport.Info, Caller: true, AtMS: 1450},
			{Kind: pcapimport.RTPDigit, AtMS: 2150},
			{Kind: pcapimport.Release, AtMS: 40250},
		},
	}
	scenario, err := templates.BuildPCAPScenario("  Local trace  ", call, true)
	if err != nil {
		t.Fatal(err)
	}
	if scenario.Name != "Local trace" || strings.Contains(scenario.FlowData, "private-") {
		t.Fatalf("scenario name or capture privacy violated: %q", scenario.Name)
	}
	graph, err := compiler.ParseScenario(scenario.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	if err := graph.ValidateLocalOnly(); err != nil {
		t.Fatal(err)
	}
	if len(graph.Instances) != 2 || graph.Instances["caller"] == nil || graph.Instances["receiver"] == nil {
		t.Fatalf("expected two local endpoints: %+v", graph.Instances)
	}
	for _, chain := range graph.Instances {
		cfg := chain.Config
		if cfg.PBXTransport != "UDP" || cfg.PBXPort != "" || cfg.UseCustomLocalEndpoint || cfg.LocalPort != 0 || cfg.AuthPassword != "" {
			t.Fatalf("not a dynamic local UDP endpoint: %+v", cfg)
		}
	}
	caller := requireChain(t, graph.Instances["caller"], "MakeCall", "Alerted", "Connected", "Timeout", "SendDTMF", "DtmfReceived", "Disconnected")
	receiver := requireChain(t, graph.Instances["receiver"], "Incoming", "Timeout", "Ringing", "Timeout", "Answer", "DtmfReceived", "Timeout", "SendDTMF", "Timeout", "Release")
	if graph.Instances["caller"].Config.ANI != "100" || caller[0].Number != "200" {
		t.Fatal("expected synthetic 100 to call 200")
	}
	if caller[4].Digits != "1" || caller[4].DTMFMode != domain.DTMFSIPInfo || receiver[5].ExpectedDigit != "1" || receiver[5].DTMFMode != domain.DTMFSIPInfo ||
		receiver[7].Digits != "1" || receiver[7].DTMFMode != domain.DTMFRTP || caller[5].ExpectedDigit != "1" || caller[5].DTMFMode != domain.DTMFRTP {
		t.Fatal("expected one synthetic digit per original transport and direction")
	}
	for node, ms := range map[*domain.GraphNode]int{receiver[1]: 300, receiver[3]: 550, caller[3]: 600, receiver[6]: 700, receiver[8]: 30000} {
		if node.Timeout != time.Duration(ms)*time.Millisecond {
			t.Errorf("%s wait %v, want %d ms", node.ID, node.Timeout, ms)
		}
	}
	if caller[6].Timeout <= receiver[8].Timeout {
		t.Fatal("the caller would give up before the receiver sends BYE")
	}
}

func TestPCAPBoundsWaitsWithoutTimingOutTheCaller(t *testing.T) {
	call := pcapimport.Call{Steps: []pcapimport.Step{
		{Kind: pcapimport.Ring, Code: 180, AtMS: 60000},
		{Kind: pcapimport.Answer, Code: 200, AtMS: 120000},
		{Kind: pcapimport.Hold, AtMS: 180000},
		{Kind: pcapimport.Retrieve, AtMS: 240000},
		{Kind: pcapimport.Release, Caller: true, AtMS: 300000},
	}}
	for _, keep := range []bool{true, false} {
		scenario, err := templates.BuildPCAPScenario("Long gaps", call, keep)
		if err != nil {
			t.Fatal(err)
		}
		graph, err := compiler.ParseScenario(scenario.FlowData)
		if err != nil {
			t.Fatal(err)
		}
		var waits time.Duration
		for _, n := range graph.Nodes {
			if n.Event == "Timeout" {
				waits += n.Timeout
				if n.Timeout > 30*time.Second || n.Timeout <= 0 {
					t.Errorf("invalid gap %s", n.Timeout)
				}
			}
			if keep && (n.Command == "MakeCall" || n.Event == "Connected") && n.Timeout <= 60*time.Second {
				t.Fatalf("%s deadline %v expires before answer", n.ID, n.Timeout)
			}
		}
		if keep && (waits > 120*time.Second || waits < 90*time.Second) || !keep && waits >= time.Second {
			t.Errorf("keepTiming=%t total waits %v", keep, waits)
		}
	}
}

func TestPCAPCancelWaitsForRingingWithoutAnswering(t *testing.T) {
	call := pcapimport.Call{FinalCode: 487, Steps: []pcapimport.Step{
		{Kind: pcapimport.Ring, Code: 180, AtMS: 850},
		{Kind: pcapimport.Cancel, Caller: true, AtMS: 4200},
	}}
	for _, keep := range []bool{true, false} {
		scenario, err := templates.BuildPCAPScenario("Cancelled", call, keep)
		if err != nil {
			t.Fatal(err)
		}
		graph, err := compiler.ParseScenario(scenario.FlowData)
		if err != nil {
			t.Fatal(err)
		}
		if err := graph.ValidateLocalOnly(); err != nil {
			t.Fatal(err)
		}
		caller := requireChain(t, graph.Instances["caller"], "MakeCall", "Alerted", "Timeout", "Cancel")
		var peer []*domain.GraphNode
		if keep {
			peer = requireChain(t, graph.Instances["receiver"], "Incoming", "Timeout", "Ringing", "Disconnected")
			if peer[1].Timeout != 850*time.Millisecond || caller[2].Timeout != 3350*time.Millisecond {
				t.Fatal("the cancellation gap must start after ringing")
			}
		} else {
			peer = requireChain(t, graph.Instances["receiver"], "Incoming", "Ringing", "Disconnected")
			if caller[2].Timeout >= time.Second {
				t.Fatalf("slow cancellation in fast mode: %s", caller[2].Timeout)
			}
		}
		end := peer[len(peer)-1]
		if caller[1].Data["requireRinging"] != true || end.Data["requireCancel"] != true || end.Timeout <= caller[2].Timeout || caller[0].Timeout <= caller[2].Timeout {
			t.Fatal("replay must observe 180 and wait long enough for the actual cancellation")
		}
	}
}

func TestPCAPRejectsUnavailableAndInconsistentCalls(t *testing.T) {
	answer := pcapimport.Step{Kind: pcapimport.Answer, Code: 200}
	bye := pcapimport.Step{Kind: pcapimport.Release, Caller: true}
	hold := pcapimport.Step{Kind: pcapimport.Hold}
	reject := pcapimport.Step{Kind: pcapimport.Reject, Code: 486}
	cancel := pcapimport.Step{Kind: pcapimport.Cancel, Caller: true}
	oversized := make([]pcapimport.Step, pcapimport.MaxSteps+1)
	for i := range oversized {
		oversized[i].Kind = pcapimport.Info
	}
	oversized[0], oversized[len(oversized)-1] = answer, bye
	for _, tc := range []struct {
		name string
		call pcapimport.Call
	}{
		{" ", pcapimport.Call{Steps: []pcapimport.Step{answer, bye}}},
		{"blocked", pcapimport.Call{Blocked: "unsupported", Steps: []pcapimport.Step{answer, bye}}},
		{"missing", pcapimport.Call{}},
		{"too many actions", pcapimport.Call{Steps: oversized}},
		{"negative time", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Reject, Code: 486, AtMS: -1}}}},
		{"no BYE", pcapimport.Call{Steps: []pcapimport.Step{answer}}},
		{"early BYE", pcapimport.Call{Steps: []pcapimport.Step{bye}}},
		{"cancel after answer", pcapimport.Call{Steps: []pcapimport.Step{answer, cancel}}},
		{"receiver cancel", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Cancel}}}},
		{"cancel then BYE", pcapimport.Call{Steps: []pcapimport.Step{cancel, bye}}},
		{"cancel with wrong final", pcapimport.Call{FinalCode: 486, Steps: []pcapimport.Step{cancel}}},
		{"487 without cancellation", pcapimport.Call{FinalCode: 487, Steps: []pcapimport.Step{{Kind: pcapimport.Reject, Code: 487}}}},
		{"unknown action", pcapimport.Call{Steps: []pcapimport.Step{answer, {Kind: "transfer"}, bye}}},
		{"rejected then released", pcapimport.Call{Steps: []pcapimport.Step{reject, bye}}},
		{"final mismatch", pcapimport.Call{FinalCode: 200, Steps: []pcapimport.Step{reject}}},
		{"caller answered", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Answer, Caller: true, Code: 200}, bye}}},
		{"redirect", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Reject, Code: 302}}}},
		{"invalid status", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Reject, Code: 700}}}},
		{"unpaired hold", pcapimport.Call{Steps: []pcapimport.Step{answer, hold, bye}}},
		{"RTP during hold", pcapimport.Call{Steps: []pcapimport.Step{answer, hold, {Kind: pcapimport.RTPDigit}, {Kind: pcapimport.Retrieve}, bye}}},
		{"overlapping hold", pcapimport.Call{Steps: []pcapimport.Step{answer, hold, hold, {Kind: pcapimport.Retrieve}, bye}}},
		{"wrong resumer", pcapimport.Call{Steps: []pcapimport.Step{answer, hold, {Kind: pcapimport.Retrieve, Caller: true}, bye}}},
		{"out of order", pcapimport.Call{Steps: []pcapimport.Step{{Kind: pcapimport.Answer, Code: 200, AtMS: 1}, bye}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if scenario, err := templates.BuildPCAPScenario(tc.name, tc.call, false); err == nil || scenario.FlowData != "" {
				t.Fatalf("generated a runnable scenario for %s: %v", tc.name, err)
			}
		})
	}
}
