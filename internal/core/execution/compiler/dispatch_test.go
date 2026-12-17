package compiler

import (
	"strings"
	"testing"
)

const pairedPoolFlow = `{"nodes":[
{"id":"send","type":"phonePool","data":{"pbxHost":"localhost","register":true,"startDn":"010","endDn":"011","maxCall":4,"cps":3,"concurrencyCall":2,"dispatch":{"mode":"sequential","peerId":"receive","cooldownMs":10}}},
{"id":"dial","type":"command","data":{"command":"MakeCall","number":"200"}},
{"id":"connected","type":"event","data":{"event":"Connected"}},
{"id":"release","type":"command","data":{"command":"Release"}},
{"id":"receive","type":"phonePool","data":{"pbxHost":"localhost","register":true,"startDn":"200","endDn":"201","maxCall":1,"cps":1,"concurrencyCall":1,"managedReceiver":true}},
{"id":"invite","type":"event","data":{"event":"Incoming","matchMode":"any_caller"}},
{"id":"answer","type":"command","data":{"command":"Answer"}},
{"id":"end","type":"event","data":{"event":"Disconnected","waitForPeerHangup":true}}],
"edges":[{"source":"send","target":"dial"},{"source":"dial","target":"connected"},{"source":"connected","target":"release"},{"source":"receive","target":"invite"},{"source":"invite","target":"answer"},{"source":"answer","target":"end"}]}`

func TestDispatchCanRegisterBeforeManualDial(t *testing.T) {
	flow := strings.Replace(pairedPoolFlow, `"dispatch":`, `"startPaused":true,"dispatch":`, 1)
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	if !graph.Instances["send"].Pool.StartPaused || graph.Instances["receive"].Pool.StartPaused {
		t.Fatal("only the sender should wait for operator approval")
	}
}

func TestDispatchRejectsUnsafeOrUnroutablePools(t *testing.T) {
	for _, tc := range []struct{ before, after, want string }{
		{`"dispatch":`, `"dispatch":null,"other":`, "dispatch"},
		{`"sequential"`, `"sequentiall"`, "mode"},
		{`"peerId":"receive"`, `"peerId":"send"`, "peerId"},
		{`"cooldownMs":10`, `"cooldownMs":"10"`, "cooldownMs"},
		{`"cooldownMs":10`, `"cooldownMs":-1`, "cooldownMs"},
		{`"cooldownMs":10`, `"cooldownMs":0.1`, "cooldownMs"},
		{`"cooldownMs":10`, `"cooldownMs":10,"pairs":null`, "pairs"},
		{`"sequential"`, `"csv"`, "pairs"},
		{`"sequential"`, `"csv","pairs":[{"from":"10","to":"201"}]`, "pairs"},
		{`"sequential"`, `"csv","pairs":[{"from":"010","to":"202"}]`, "pairs"},
		{`"sequential"`, `"csv","pairs":[{"from":"010","to":201}]`, "pairs"},
		{`"sequential"`, `"pilot","target":"sip:900@remote"`, "target"},
		{`"sequential"`, `"external","target":"900"`, "peerId"},
		{`"endDn":"201"`, `"endDn":"202"`, "sequential"},
		{`"register":true`, `"register":false`, "register"},
		{`"managedReceiver":true`, `"managedReceiver":"true"`, "managedReceiver"},
		{`"managedReceiver":true`, `"managedReceiver":false`, "managedReceiver"},
		{`"dispatch":`, `"managedReceiver":true,"dispatch":`, "managedReceiver"},
		{`"number":"200"`, `"targetUri":"sip:900@remote"`, "targetUri"},
		{`"Release"`, `"MakeCall"`, "MakeCall"},
		{`"event":"Connected"`, `"event":"Incoming"`, "MakeCall"},
		{`"type":"event","data":{"event":"Connected"}`, `"type":"command","data":{"command":"BlindTransfer","transferTarget":"900"}`, "transfer"},
		{`"Answer"`, `"Release"`, "Answer"},
		{`"event":"Disconnected","waitForPeerHangup":true`, `"event":"Timeout"`, "Disconnected"},
		{`"event":"Connected"`, `"event":"Connected","managedReceiver":true`, "phonePool"},
		{`"type":"phonePool"`, `"type":"trunkPool"`, "phonePool"},
		{`"dispatch":`, `"ordinary":`, "managedReceiver"},
	} {
		flow := strings.Replace(pairedPoolFlow, tc.before, tc.after, 1)
		if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s → %s: expected %q validation error, got %v", tc.before, tc.after, tc.want, err)
		}
	}
}

func TestDispatchFixedTargetWithoutReceiver(t *testing.T) {
	for _, mode := range []string{"pilot", "external"} {
		flow := `{"nodes":[
			{"id":"send","type":"phonePool","data":{"pbxHost":"localhost","register":true,"startDn":"010","endDn":"011","maxCall":4,"cps":3,"concurrencyCall":4,"dispatch":{"mode":"` + mode + `","target":"+123","cooldownMs":0}}},
			{"id":"dial","type":"command","data":{"command":"MakeCall"}},
			{"id":"connected","type":"event","data":{"event":"Connected"}},
			{"id":"release","type":"command","data":{"command":"Release"}}],
			"edges":[{"source":"send","target":"dial"},{"source":"dial","target":"connected"},{"source":"connected","target":"release"}]}`
		graph, err := ParseScenario(flow)
		if err != nil {
			t.Fatal(err)
		}
		pool := graph.Instances["send"].Pool
		if pool.Dispatch == nil || pool.Dispatch.Peer != nil || pool.Dispatch.Target != "+123" || pool.ConcurrencyCalls != 2 || pool.MaxConcurrency != 2 {
			t.Fatalf("incorrect routing or concurrency for %s: %+v", mode, pool)
		}
	}
}

func TestDispatchPreservesExplicitCSVPairs(t *testing.T) {
	flow := strings.Replace(pairedPoolFlow, `"sequential"`, `"csv","pairs":[{"from":"011","to":"200"},{"from":"010","to":"200"}]`, 1)
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	dispatch := graph.Instances["send"].Pool.Dispatch
	if dispatch == nil || len(dispatch.Pairs) != 2 || dispatch.Pairs[0].From != "011" || dispatch.Pairs[1].To != "200" || dispatch.Peer != graph.Instances["receive"] {
		t.Fatalf("CSV rows lost, reordered or routed to the wrong receiver: %+v", dispatch)
	}
}
