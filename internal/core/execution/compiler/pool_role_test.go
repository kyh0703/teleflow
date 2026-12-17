package compiler

import (
	"strings"
	"testing"
)

const independentUAS = `{"nodes":[
	{"id":"p","type":"phonePool","data":{"poolRole":"uas","pbxHost":"pbx.test","startDn":"001","endDn":"002","startPaused":true}},
	{"id":"incoming","type":"event","data":{"event":"Incoming","matchMode":"any_caller"}},
	{"id":"ring","type":"command","data":{"command":"Ringing"}},
	{"id":"answer","type":"command","data":{"command":"Answer"}},
	{"id":"end","type":"event","data":{"event":"Disconnected","waitForPeerHangup":true}}],
	"edges":[{"source":"p","target":"incoming"},{"source":"incoming","target":"ring"},{"source":"ring","target":"answer"},{"source":"answer","target":"end"}]}`

const independentUAC = `{"nodes":[
	{"id":"p","type":"phonePool","data":{"poolRole":"uac","register":true,"pbxHost":"pbx.test","startDn":"101","endDn":"102","cps":6,"maxCall":30,"concurrencyCall":10}},
	{"id":"dial","type":"command","data":{"command":"MakeCall","number":"900"}},
	{"id":"connected","type":"event","data":{"event":"Connected"}},
	{"id":"end","type":"command","data":{"command":"Release"}}],
	"edges":[{"source":"p","target":"dial"},{"source":"dial","target":"connected"},{"source":"connected","target":"end"}]}`

func TestIndependentPoolRejectsInvalidSettings(t *testing.T) {
	for _, tc := range []struct{ flow, before, after, want string }{
		{independentUAC, `"uac"`, `"uac","template":true`, "template"},
		{independentUAS, `"uas"`, `"uas","template":true`, "template"},
		{independentUAC, `"uac"`, `null`, "poolRole"},
		{independentUAC, `"uac"`, `""`, "poolRole"},
		{independentUAC, `"uac"`, `"caller"`, "poolRole"},
		{independentUAC, `"phonePool"`, `"startPool"`, "phonePool"},
		{independentUAC, `"phonePool"`, `"trunkPool"`, "phonePool"},
		{independentUAS, `"id":"incoming"`, `"id":"p","type":"phone","data":{"dn":"555"}},{"id":"incoming"`, "duplicate"},
		{independentUAC, `"nodes":[`, `"nodes":[{"id":"p","type":"phone","data":{"dn":"555"}},`, "duplicate"},
		{independentUAC, `"number":"900"`, `"number":"900","startPaused":false`, "phonePool"},
		{independentUAC, `"poolRole":"uac"`, `"startPaused":true`, "poolRole"},
		{independentUAC, `"uac"`, `"uac","startPaused":"false"`, "startPaused"},
		{independentUAC, `"register":true`, `"register":false`, "register"},
		{independentUAS, `"uas"`, `"uas","register":"true"`, "register"},
		{independentUAS, `"pbx.test"`, `" "`, "PBX"},
		{independentUAC, `"cps":6,`, ``, "cps"},
		{independentUAS, `"uas"`, `"uas","loadPlan":{"durationSeconds":30}`, "loadPlan"},
		{independentUAS, `"uas"`, `"uas","valuesCsv":"number\n900\n"`, "valuesCsv"},
		{independentUAS, `"uas"`, `"uas","managedReceiver":true`, "managedReceiver"},
		{independentUAC, `"uac"`, `"uac","dispatch":{"mode":"external","target":"901","cooldownMs":0}`, "target"},
		{independentUAC, `"uac"`, `"uac","dispatch":{"mode":"pilot","target":"900","cooldownMs":0}`, "external"},
		{independentUAC, `"uac"`, `"uac","dispatch":{"mode":"external","target":"900","cooldownMs":0,"peerId":"rx"}`, "peerId"},
		{independentUAC, `"uac"`, `"uac","dispatch":{"mode":"external","target":"900","cooldownMs":0},"valuesCsv":"number\n900\n"`, "valuesCsv"},
		{independentUAS, `"uas"`, `"uas","dispatch":{"mode":"external","target":"900","cooldownMs":0}`, "dispatch"},
		{independentUAC, `"uac"`, `"uas"`, "Incoming"},
		{independentUAS, `"Incoming"`, `"Connected"`, "Incoming"},
		{independentUAC, `"number":"900"`, `"number":" "`, "number"},
		{independentUAC, `"number":"900"`, `"targetUri":"sip:123@example.test"`, "targetUri"},
		{independentUAC, `"number":"900"`, `"number":"sip:123@example.test"`, "number"},
		{independentUAC, `"number":"900"`, `"number":"900","targetUri":"sip:123@example.test"`, "targetUri"},
		{independentUAC, `"Connected"`, `"Incoming"`, "Incoming"},
		{independentUAC, `"Release"`, `"Answer"`, "Answer"},
		{independentUAS, `"Ringing"`, `"Cancel"`, "Cancel"},
		{independentUAS, `"Ringing"`, `"MuteTransfer"`, "MuteTransfer"},
		{independentUAS, `"event":"Disconnected","waitForPeerHangup":true`, `"event":"Timeout"`, "Release"},
		{independentUAS, `"edges":[`, `"edges":[{"source":"p","target":"answer"},`, "Incoming"},
	} {
		flow := strings.Replace(tc.flow, tc.before, tc.after, 1)
		if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s → %s: expected %q, got %v", tc.before, tc.after, tc.want, err)
		}
	}
}

func TestIndependentUACExternalCooldown(t *testing.T) {
	flow := strings.Replace(independentUAC, `"register":true`, `"dispatch":{"mode":"external","target":"900","cooldownMs":1250}`, 1)
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	chain := graph.Instances["p"]
	d := chain.Pool.Dispatch
	if !chain.Config.Register || d == nil || d.Mode != "external" || d.Peer != nil || d.Target != "900" || d.Cooldown.Milliseconds() != 1250 {
		t.Fatal("external UAC must reserve its registered source DN without pairing another pool")
	}
}

func TestIndependentUACWithCSVAndCancel(t *testing.T) {
	flow := strings.NewReplacer(
		`"cps":6`, `"cps":6,"valuesCsv":"dest\n901\n902\n","valuesEachRowOnce":true,"startPaused":true`,
		`"number":"900"`, `"number":"{{dest}}"`,
		`"Connected"`, `"Alerted"`,
		`"Release"`, `"Cancel"`,
	).Replace(independentUAC)
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	pool := graph.Instances["p"].Pool
	if !pool.StartPaused || pool.MaxCalls != 2 || pool.Values.Row(1)["dest"] != "902" {
		t.Fatal("paused UAC must keep CSV dial targets and row limits")
	}
}

func TestIndependentPoolRejectsOverflowingDNRange(t *testing.T) {
	if err := ValidateDNRange("0", "9223372036854775807"); err == nil {
		t.Fatal("an overflowing DN count bypasses the pool size limit")
	}
}

func TestIndependentPoolRejectsSecondCallOnFailurePath(t *testing.T) {
	flow := strings.Replace(independentUAS, `"nodes":[`, `"nodes":[{"id":"retry","type":"command","data":{"command":"MakeCall","number":"123"}},`, 1)
	flow = strings.Replace(flow, `"edges":[`, `"edges":[{"source":"answer","target":"retry","sourceHandle":"failure"},`, 1)
	if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), "MakeCall") {
		t.Fatalf("second call on receiver failure path: %v", err)
	}
}

func TestIndependentUASRegistersWithoutCallScheduler(t *testing.T) {
	const accounts = `"registerCps":4,"dnAccounts":[{"dn":"001","authId":"first","password":"pass1"},{"dn":"002","authId":"second","password":"pass2"}],`
	for _, extra := range []string{"", `"maxCall":1,"cps":1,"concurrencyCall":1,`} {
		flow := strings.Replace(independentUAS, `"poolRole":`, accounts+extra+`"poolRole":`, 1)
		graph, err := ParseScenario(flow)
		if err != nil {
			t.Fatal(err)
		}
		chain := graph.Instances["p"]
		if !chain.Config.Register || !chain.Config.RegisterAuth || chain.Config.RegisterCPS != 4 || chain.Config.DNAccounts["002"].AuthID != "second" {
			t.Fatal("receiver registration lost its per-DN credentials or registration rate")
		}
		pool := chain.Pool
		if pool.ManagedReceiver || pool.Dispatch != nil || pool.CPS != 0 || pool.MaxCalls != 0 || pool.ConcurrencyCalls != 0 || pool.MaxConcurrency != 0 {
			t.Fatalf("receiver entered the outbound scheduler: %+v", pool)
		}
	}
}

func TestIndependentUACRespectsDNCapacity(t *testing.T) {
	flow := strings.Replace(independentUAC, `"cps":6`, `"cps":6,"loadPlan":{"stages":[{"cps":5,"concurrent":8,"seconds":10}]}`, 1)
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	pool := graph.Instances["p"].Pool
	if pool.Dispatch != nil || pool.ManagedReceiver || pool.MaxCalls != 30 || pool.CPS != 5 || pool.MaxConcurrency != 2 || pool.ConcurrencyCalls != 2 {
		t.Fatalf("wrong independent outbound scheduling: %+v", pool)
	}
}
