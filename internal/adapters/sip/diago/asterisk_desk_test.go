package diago

import (
	"os"
	"testing"

	"github.com/google/uuid"
)

func TestAsteriskEchoDeskPairs(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_ASTERISK_ECHO") != "1" {
		t.Skip("run with task test:asterisk-echo")
	}
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	service, events, _ := newSoakWire(t)
	group := func(start, end string) map[string]any {
		accounts := []map[string]string{}
		for _, dn := range []string{start, end} {
			accounts = append(accounts, map[string]string{"dn": dn, "authId": "desk-" + dn, "password": "fixture-" + dn})
		}
		return map[string]any{"startDn": start, "endDn": end, "register": true, "registerAuth": true, "registerCps": 20, "dnAccounts": accounts, "pbxHost": "127.0.0.1", "pbxPort": "5060", "pbxTransport": "UDP", "codecs": []string{"PCMU"}, "maxCall": 2, "concurrencyCall": 2, "cps": 10}
	}
	caller, receiver := group("4100", "4101"), group("5100", "5101")
	caller["dispatch"] = map[string]any{"mode": "sequential", "peerId": "receiver", "cooldownMs": 0}
	receiver["managedReceiver"] = true
	flow := buildTestFlowData(t, []FlowNode{
		{ID: "caller", Type: "phonePool", Data: caller},
		{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "5100", "timeout": 3000, "recordAudio": true}},
		{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 3000}},
		{ID: "play", Type: "command", Data: map[string]any{"command": "PlayAudio", "builtinAudio": "hello-ko", "playbackMode": "loop", "measureRtp": true, "timeout": 900}},
		{ID: "end", Type: "command", Data: map[string]any{"command": "Release"}},
		{ID: "receiver", Type: "phonePool", Data: receiver},
		{ID: "in", Type: "event", Data: map[string]any{"event": "Incoming", "matchMode": "any_caller"}},
		{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer", "answerTrigger": "immediate"}},
		{ID: "return", Type: "command", Data: map[string]any{"command": "PlayAudio", "builtinAudio": "count-ko", "playbackMode": "until_bye", "measureRtp": true}},
	}, []FlowEdge{{Source: "caller", Target: "dial"}, {Source: "dial", Target: "connected"}, {Source: "connected", Target: "play"}, {Source: "play", Target: "end"}, {Source: "receiver", Target: "in"}, {Source: "in", Target: "answer"}, {Source: "answer", Target: "return"}})
	out, err := service.RunDeskTest("Asterisk pairs", flow, []string{"REGISTER=200", "INVITE=200", "BYE=200"}, uuid.NewString(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if !out.Result.Passed || len(out.Result.Metrics.Pools) != 1 {
		for _, entry := range events.GetEventsByName(EventActionLog) {
			if entry.Data["source"] != "sip" {
				t.Log(entry.Data["message"])
			}
		}
		t.Fatalf("execution %s, checks %+v, pools %+v", out.Result.Execution, out.Result.Checks, out.Result.Metrics.Pools)
	}
	recorded := map[string]bool{}
	for _, event := range events.GetEventsByName("scenario:rtp-traffic") {
		path, _ := event.Data["recordingPath"].(string)
		if path == "" {
			continue
		}
		dn, _ := event.Data["instanceLabel"].(string)
		if event.Data["instanceId"] != "caller" || recorded[dn] || len(readRecordingPCM(t, path)) == 0 {
			t.Fatalf("unexpected recording for DN %s", dn)
		}
		recorded[dn] = true
	}
	if !recorded["4100"] || !recorded["4101"] {
		t.Fatalf("missing caller recordings: %v", recorded)
	}
	p := out.Result.Metrics.Pools[0]
	if p.PeakActive != 2 || p.Succeeded != 2 || p.Ended != 2 || p.RTPSamples != 2 || p.OneWay != 0 {
		t.Fatalf("incomplete paired audio: %+v", p)
	}
	t.Logf("Asterisk: %d concurrent pairs, %d ended, %d RTP samples, %d one-way", p.PeakActive, p.Ended, p.RTPSamples, p.OneWay)
}
