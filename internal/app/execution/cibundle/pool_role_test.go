package cibundle

import (
	"bytes"
	"strings"
	"testing"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/scenario/domain"
)

func TestIndependentPoolBundleExternalCooldown(t *testing.T) {
	const flow = `{"nodes":[
		{"id":"p","type":"phonePool","data":{"poolRole":"uac","pbxHost":"pbx.test","startDn":"101","endDn":"102","cps":4,"maxCall":10,"concurrencyCall":2,"dispatch":{"mode":"external","target":"900","cooldownMs":250}}},
		{"id":"dial","type":"command","data":{"command":"MakeCall","number":"900"}},
		{"id":"end","type":"command","data":{"command":"Release"}}],
		"edges":[{"source":"p","target":"dial"},{"source":"dial","target":"end"}]}`
	bundle, err := Export(domain.Scenario{FlowData: flow}, []string{"REGISTER=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := bundle.Write(&out); err != nil {
		t.Fatal(err)
	}
	data := out.String()
	decoded, err := Decode(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := decoded.Resolve(nil)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(resolved.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	if d := graph.Instances["p"].Pool.Dispatch; d == nil || d.Cooldown.Milliseconds() != 250 || d.Peer != nil {
		t.Fatal("runner lost the caller cooldown or assigned a peer")
	}
	for _, change := range []string{`"mode": "pilot"`, `"mode": "external", "peerId": "in"`, `"mode": "external", "pairs": []`, `"mode": "external", "unknown": 1`} {
		if _, err := Decode(strings.NewReader(strings.Replace(data, `"mode": "external"`, change, 1))); err == nil {
			t.Fatalf("accepted unsupported external routing: %s", change)
		}
	}
}

func TestIndependentPoolBundle(t *testing.T) {
	const flow = `{"nodes":[
		{"id":"in","type":"phonePool","data":{"poolRole":"uas","startPaused":true,"pbxHost":"pbx.test","registerCps":10,"registerAuth":true,"authPassword":"desktop-secret","startDn":"001","endDn":"002"}},
		{"id":"receive","type":"event","data":{"event":"Incoming"}},
		{"id":"reject","type":"command","data":{"command":"Reject","responseCode":486}},
		{"id":"out","type":"phonePool","data":{"poolRole":"uac","pbxHost":"pbx.test","startDn":"101","endDn":"102","cps":4,"maxCall":10,"concurrencyCall":2}},
		{"id":"dial","type":"command","data":{"command":"MakeCall","number":"900"}},
		{"id":"end","type":"event","data":{"event":"Disconnected","expectedRejectCode":486}}],
		"edges":[{"source":"in","target":"receive"},{"source":"receive","target":"reject"},{"source":"out","target":"dial"},{"source":"dial","target":"end"}]}`
	bundle, err := Export(domain.Scenario{FlowData: flow}, []string{"REGISTER=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := bundle.Write(&out); err != nil {
		t.Fatal(err)
	}
	data := out.String()
	if strings.Contains(data, "desktop-secret") {
		t.Fatal("portable pool includes a desktop password")
	}
	decoded, err := Decode(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := decoded.Resolve(func(key string) (string, bool) {
		return "runner-secret", key == "TELEFLOW_NODE_1_AUTH_PASSWORD"
	})
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(resolved.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	in, caller := graph.Instances["in"], graph.Instances["out"]
	if in.Pool.PoolRole != "uas" || !in.Pool.StartPaused || caller.Pool.PoolRole != "uac" || caller.Pool.StartPaused {
		t.Fatal("runner changed independent pool roles or manual start settings")
	}
	if in.Config.AuthPassword != "runner-secret" || in.Config.RegisterCPS != 10 || in.Pool.MaxCalls != 0 || caller.Pool.MaxCalls != 10 {
		t.Fatal("runner lost receiver registration or applied outbound limits to the wrong pool")
	}
	for _, change := range [][2]string{
		{`"poolRole": "uas"`, `"poolRole": "other"`},
		{`"startPaused": true`, `"startPaused": "true"`},
		{`"startPaused": true`, `"startPaused": true, "register": false`},
		{`"startPaused": true`, `"startPaused": true, "loadPlan": {"durationSeconds": 10}`},
		{`"poolRole": "uac"`, `"poolRole": "uac", "dnAccounts": []`},
	} {
		if _, err := Decode(strings.NewReader(strings.Replace(data, change[0], change[1], 1))); err == nil {
			t.Errorf("accepted invalid pool controls: %s", change[1])
		}
	}
}
