package diago

import (
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestKamailioStandaloneReferAndTwoWayRTP(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_KAMAILIO") != "1" {
		t.Skip("run with task test:refer-proxy")
	}
	const sipTimeout = 7000
	const callID = "referred"
	ctx := ports.WithNATChecks(ports.WithConnectedAudioChecks(t.Context()))
	phone := func(id, dn string, digest bool) FlowNode {
		data := map[string]any{"dn": dn, "register": true, "pbxHost": "127.0.0.1", "pbxPort": "5060",
			"useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "codecs": []string{"PCMU"}}
		if digest {
			data["registerAuth"], data["authId"], data["authPassword"] = true, "proxy-check", "local-only-test-password"
		}
		return FlowNode{ID: id, Type: "sipInstance", Data: data}
	}
	step := func(id, kind, action string, data map[string]any) FlowNode {
		data[kind] = action
		return FlowNode{ID: id, Type: kind, Data: data}
	}
	edge := func(source, target string) FlowEdge {
		return FlowEdge{ID: source + ">" + target, Source: source, Target: target, SourceHandle: "success"}
	}
	start := func(name string, nodes []FlowNode, edges []FlowEdge) *TestEventEmitter {
		t.Helper()
		engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
		engine.SetContext(ctx)
		scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", name, buildTestFlowData(t, nodes, edges))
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
		return events
	}
	receive := start("REFER recipient and callee", []FlowNode{
		phone("recipient", "200", true), phone("callee", "300", false),
		step("accept", "command", "AcceptRefer", map[string]any{"number": "300", "callId": callID, "timeout": sipTimeout}),
		step("play200", "command", "PlayAudio", map[string]any{"callId": callID, "filePath": writeProxyCheckTone(t, 440), "measureRtp": true}),
		step("tail", "event", "Timeout", map[string]any{"timeout": 250}),
		step("release", "command", "Release", map[string]any{"callId": callID}),
		step("incoming", "event", "Incoming", map[string]any{"timeout": sipTimeout}),
		step("answer", "command", "Answer", map[string]any{"answerTrigger": "immediate"}),
		step("connected", "event", "Connected", map[string]any{"timeout": sipTimeout}),
		step("play300", "command", "PlayAudio", map[string]any{"filePath": writeProxyCheckTone(t, 660), "measureRtp": true}),
		step("disconnected", "event", "Disconnected", map[string]any{"timeout": sipTimeout}),
	}, []FlowEdge{
		edge("recipient", "accept"), edge("accept", "play200"), edge("play200", "tail"), edge("tail", "release"),
		edge("callee", "incoming"), edge("incoming", "answer"), edge("answer", "connected"), edge("connected", "play300"), edge("play300", "disconnected"),
	})
	waitRemoteAnswerLog(t, receive, "AcceptRefer: waiting for authenticated REFER", 2*time.Second)
	if !waitForNodeState(t, receive, "incoming", NodeStateRunning, time.Second) {
		t.Fatal("callee was not ready")
	}
	send := start("REFER controller", []FlowNode{
		phone("controller", "100", true),
		step("refer", "command", "ReferCall", map[string]any{"referRecipient": "200", "number": "300", "timeout": sipTimeout}),
	}, []FlowEdge{edge("controller", "refer")})
	if !waitForEvent(t, send, EventCompleted, 8*time.Second) || !waitForEvent(t, receive, EventCompleted, 5*time.Second) {
		t.Fatalf("SIP scenarios did not complete: controller=%+v recipient/callee=%+v",
			send.GetEventsByName(EventFailed), receive.GetEventsByName(EventFailed))
	}

	findCallID := func(events *TestEventEmitter, id, direction, method, codeKey string, code int) string {
		t.Helper()
		for _, event := range events.GetEventsByName(EventActionLog) {
			msg, _ := event.Data["sipMessage"].(map[string]any)
			if event.Data["instanceId"] != id || msg["method"] != method || msg["direction"] != direction {
				continue
			}
			if codeKey == "" && msg["messageType"] != "request" || codeKey != "" && msg[codeKey] != code {
				continue
			}
			if call, _ := msg["callId"].(string); call != "" {
				return call
			}
		}
		t.Fatalf("no %s %s on %s (%s %d)", direction, method, id, codeKey, code)
		return ""
	}
	findCallID(send, "controller", "received", "REGISTER", "responseCode", 200)
	findCallID(receive, "recipient", "received", "REGISTER", "responseCode", 200)
	findCallID(receive, "callee", "received", "REGISTER", "responseCode", 200)
	refer := findCallID(send, "controller", "received", "REFER", "responseCode", 401)
	if accepted := findCallID(send, "controller", "received", "REFER", "responseCode", 202); accepted != refer {
		t.Fatal("authenticated retry changed the REFER Call-ID")
	}
	if notify := findCallID(send, "controller", "received", "NOTIFY", "referStatus", 200); notify != refer {
		t.Fatal("final NOTIFY did not belong to the accepted REFER")
	}
	invite := findCallID(receive, "recipient", "received", "INVITE", "responseCode", 200)
	if ack := findCallID(receive, "callee", "received", "ACK", "", 0); invite == refer || ack != invite {
		t.Fatal("callee did not ACK the new INVITE dialog")
	}
	if bye := findCallID(receive, "recipient", "received", "BYE", "responseCode", 200); bye != invite {
		t.Fatal("BYE did not close the new INVITE dialog")
	}
	selected := receive.GetEventsByName(ports.EventDialogSelected)
	if len(selected) != 1 || selected[0].Data["sipCallId"] != invite || selected[0].Data["instanceId"] != "recipient" {
		t.Fatalf("did not report the selected outbound dialog: %+v", selected)
	}

	assertProxyCheckAudio(t, receive, "recipient", "play200", "sent", invite)
	assertProxyCheckAudio(t, receive, "callee", "play300", "received", invite)
	t.Log("REGISTER x3; REFER 401 -> 202; new INVITE 200/ACK; final NOTIFY 200; BYE 200")
}

func writeProxyCheckTone(t *testing.T, hz float64) string {
	t.Helper()
	const sampleRate = 8000
	path := filepath.Join(t.TempDir(), "tone.pcm")
	pcm := make([]byte, sampleRate*2*2)
	for i := range len(pcm) / 2 {
		sample := int16(8500 * math.Sin(2*math.Pi*hz*float64(i)/sampleRate))
		binary.LittleEndian.PutUint16(pcm[2*i:], uint16(sample))
	}
	if err := os.WriteFile(path, pcm, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func assertProxyCheckAudio(t *testing.T, events *TestEventEmitter, id, node, leg, invite string) {
	t.Helper()
	for _, event := range events.GetEventsByName(ports.EventRTPQuality) {
		d := event.Data
		if d["instanceId"] != id || d["nodeId"] != node {
			continue
		}
		audio, ok := d["connectedAudio"].(ports.ConnectedAudioSample)
		if !ok || !audio.G711 || audio.NonSilentPackets < 70 || d["sipCallId"] != invite || d["sipLegDirection"] != leg {
			t.Fatalf("unverified audio at %s: %+v", id, d)
		}
		media, ok := d["natMedia"].(ports.NATMediaTrace)
		if !ok || media.ExpectedSource == "" || media.UnexpectedPackets != 0 {
			t.Fatalf("unexpected RTP packet source at %s: %+v", id, d)
		}
		quality, ok := d["rtpQuality"].(rtpquality.Sample)
		if !ok || quality.ExpectedForLoss == 0 {
			t.Fatalf("missing RTP quality counters at %s: %+v", id, d)
		}
		t.Logf("%s received %d non-silent PCMU packets from %s (loss %d/%d)", id, audio.NonSilentPackets, media.ExpectedSource, quality.Lost, quality.ExpectedForLoss)
		return
	}
	t.Fatalf("missing RTP measurement at %s", id)
}
