package diago

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo/sip"
)

func TestIntegrationDTMFTransportRoundTrip(t *testing.T) {
	for _, tc := range []struct{ name, mode, codec string }{
		{"legacy-rtp", "", "PCMU"},
		{"inband-pcmu", "inband", "PCMU"},
		{"inband-pcma", "inband", "PCMA"},
		{"sip-info", "sip-info", "PCMU"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			eng, repo, events := newTestEngine(t, 19000)
			ctx := t.Context()
			port := nextAvailableUDPPort(t)

			nodes := []FlowNode{
				{ID: "a", Type: "sipInstance", Data: map[string]any{"dn": "100", "codecs": []string{tc.codec}}},
				{ID: "b", Type: "sipInstance", Data: map[string]any{"dn": "200", "codecs": []string{tc.codec}, "useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "localPort": fmt.Sprint(port)}},
				{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "targetUri": fmt.Sprintf("sip:200@127.0.0.1:%d", port)}},
				{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 2500}},
				{ID: "send-a", Type: "command", Data: map[string]any{"command": "SendDTMF", "digits": "51", "dtmfMode": tc.mode}},
				{ID: "receive-a", Type: "event", Data: map[string]any{"event": "DtmfReceived", "expectedDigit": "#", "timeout": 2500, "dtmfMode": tc.mode}},
				{ID: "linger", Type: "event", Data: map[string]any{"event": "Timeout", "timeout": 180}},
				{ID: "hangup", Type: "command", Data: map[string]any{"command": "Release"}},
				{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "timeout": 2500}},
				{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer"}},
				{ID: "receive-b", Type: "event", Data: map[string]any{"event": "DtmfReceived", "expectedDigit": "1", "timeout": 2500, "dtmfMode": tc.mode}},
				{ID: "send-b", Type: "command", Data: map[string]any{"command": "SendDTMF", "digits": "#", "dtmfMode": tc.mode}},
				{ID: "disconnected", Type: "event", Data: map[string]any{"event": "Disconnected", "timeout": 2500}},
			}
			var edges []FlowEdge
			for _, chain := range [][]string{
				{"a", "dial", "connected", "send-a", "receive-a", "linger", "hangup"},
				{"b", "incoming", "answer", "receive-b", "send-b", "disconnected"},
			} {
				for i := 1; i < len(chain); i++ {
					edges = append(edges, FlowEdge{ID: chain[i], Source: chain[i-1], Target: chain[i], SourceHandle: "success"})
				}
			}
			scn, err := repo.CreateScenario(ctx, "default", tc.name)
			if err != nil {
				t.Fatal(err)
			}
			if err := repo.SaveScenario(ctx, scn.ID, buildTestFlowData(t, nodes, edges)); err != nil {
				t.Fatal(err)
			}
			if err := eng.StartScenario(scn.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if eng.IsRunning() {
					_ = eng.StopScenario()
				}
			})
			if !waitForEvent(t, events, EventCompleted, 4*time.Second) {
				t.Fatalf("call did not complete; failures: %+v", events.GetEventsByName(EventFailed))
			}
			for _, step := range []string{"receive-a", "receive-b"} {
				if !waitForNodeState(t, events, step, NodeStateCompleted, time.Millisecond) {
					t.Fatalf("%s did not receive the expected digit", step)
				}
			}
		})
	}
}

func TestIntegrationRTPDTMFNegotiatesPeerOffer(t *testing.T) {
	eng, repo, events := newTestEngine(t, 19000)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	port := nextAvailableUDPPort(t)
	nodes := []FlowNode{
		{ID: "phone", Type: "sipInstance", Data: map[string]any{"dn": "200", "codecs": []string{"PCMU"}, "useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "localPort": fmt.Sprint(port)}},
		{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "timeout": 2500}},
		{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer"}},
		{ID: "digit", Type: "event", Data: map[string]any{"event": "DtmfReceived", "expectedDigit": "1", "timeout": 2500}},
		{ID: "send", Type: "command", Data: map[string]any{"command": "SendDTMF", "digits": "#"}},
		{ID: "bye", Type: "event", Data: map[string]any{"event": "Disconnected", "timeout": 2500}},
	}
	edges := make([]FlowEdge, 0, len(nodes)-1)
	for i := 1; i < len(nodes); i++ {
		edges = append(edges, FlowEdge{ID: nodes[i].ID, Source: nodes[i-1].ID, Target: nodes[i].ID, SourceHandle: "success"})
	}
	scn, err := repo.CreateScenario(ctx, "default", t.Name())
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveScenario(ctx, scn.ID, buildTestFlowData(t, nodes, edges)); err != nil {
		t.Fatal(err)
	}
	if err := eng.StartScenario(scn.ID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if eng.IsRunning() {
			_ = eng.StopScenario()
		}
	})

	event := media.CodecTelephoneEvent8000
	event.PayloadType = 110
	peer := diago.NewDiago(newSIPInfoTestUA(t),
		diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"}),
		diago.WithMediaConfig(diago.MediaConfig{Codecs: []media.Codec{media.CodecAudioUlaw, event}}),
	)
	call, err := peer.NewDialog(sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1", Port: port}, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		t.Fatal(err)
	}
	defer call.Close()
	m, err := call.Invite(ctx, diago.InviteClientOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if answer := string(call.InviteResponse.Body()); !strings.Contains(answer, "a=rtpmap:110 telephone-event/8000") {
		t.Fatalf("SIP answer did not negotiate the offered PT 110: %s", answer)
	}
	if err := call.Ack(ctx); err != nil {
		t.Fatal(err)
	}
	writer, err := m.AudioWriterDTMF()
	if err != nil {
		t.Fatal(err)
	}
	if err := writer.WriteDTMF('1'); err != nil {
		t.Fatal(err)
	}
	if got, err := receiveRTPEventDTMF(ctx, m, "#"); err != nil || got != '#' {
		t.Fatalf("peer receiving PT 110: got %q (%v), want '#'", got, err)
	}
	if !waitForNodeState(t, events, "send", NodeStateCompleted, time.Second) {
		t.Fatal("DTMF sender did not finish its end packets")
	}
	if err := call.Hangup(ctx); err != nil {
		t.Fatal(err)
	}
	if !waitForEvent(t, events, EventCompleted, time.Second) {
		t.Fatalf("PT 110 scenario did not complete: %+v", events.GetEventsByName(EventFailed))
	}
}
