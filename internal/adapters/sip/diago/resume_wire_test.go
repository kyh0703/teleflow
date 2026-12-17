package diago

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/emiago/diago"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/pkg/eventhandler"
)

func TestResumeAudioOnDirectLoopback(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(ports.WithConnectedAudioChecks(t.Context()), 4*time.Second)
	defer cancel()
	resumeCtx := ports.WithResumeAudioChecks(ctx)
	ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	command := &GraphNode{CallID: "primary"}
	wait := func(id string, event eventhandler.SIPEventType) {
		t.Helper()
		node := &GraphNode{ID: id, CallID: "primary"}
		if err := ex.executeWaitSIPEvent(ctx, "receiver", node, event, 300*time.Millisecond); err != nil {
			t.Fatalf("waiting for ACK-confirmed %s: %v", id, err)
		}
	}
	caller := ex.sessions.dialogMedia("caller", "primary")
	receiver := ex.sessions.dialogMedia("receiver", "primary")
	originalRTP, beforeHold := caller.WatchRTPSession()
	send := func(m *diago.DialogMedia, start uint16) error {
		for i := range uint16(3) {
			packet := earlyMediaTestPacket(0, start+i, 0x01)
			if err := m.MediaSession().WriteRTP(&packet); err != nil {
				return err
			}
		}
		return nil
	}
	if err := ex.executeHold(ctx, "caller", command); err != nil {
		t.Fatal(err)
	}
	wait("held", eventhandler.SIPEventHeld)
	heldRTP, duringHold := caller.WatchRTPSession()
	if heldRTP == originalRTP || beforeHold.Err() == nil || duringHold.Err() != nil {
		t.Fatal("hold did not retire measurements from the previous RTP session")
	}
	if err := send(caller, 1); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeRetrieve(ctx, "caller", command); err != nil {
		t.Fatal(err)
	}
	wait("retrieved", eventhandler.SIPEventRetrieved)
	resumedRTP, afterResume := caller.WatchRTPSession()
	if resumedRTP == heldRTP || duringHold.Err() == nil || afterResume.Err() != nil {
		t.Fatal("resume did not retire held measurements and activate a new RTP session")
	}

	measure := func(ctx context.Context, instance, id string) error {
		return ex.executeTimeout(ctx, instance, &GraphNode{
			ID: id, CallID: "primary", Data: map[string]any{"measureRtp": true},
		}, 100*time.Millisecond)
	}
	measureBoth := func(id string, start uint16, oneWay bool) {
		t.Helper()
		captured := make(chan error, 2)
		go func() { captured <- measure(resumeCtx, "caller", id) }()
		go func() { captured <- measure(resumeCtx, "receiver", id) }()
		sent := sendDuringConnectedMeasurement(t, func() error {
			var err error
			if !oneWay {
				err = send(caller, start)
			}
			return errors.Join(err, send(receiver, start))
		})
		if err := errors.Join(<-captured, <-captured); err != nil {
			t.Fatal(err)
		}
		sent()
	}
	measureBoth("both", 4, false)
	measureBoth("one-way", 7, true)
	if err := measure(ctx, "receiver", "legacy"); err != nil {
		t.Fatal(err)
	}

	server, _ := ex.sessions.GetDialog("receiver", "primary")
	dialog := server.(*diago.DialogServerSession)
	fromTag, _ := dialog.InviteRequest.From().Params.Get("tag")
	toTag, _ := dialog.InviteResponse.To().Params.Get("tag")
	callID := dialog.InviteRequest.CallID().Value()
	initial := dialog.InviteRequest.CSeq().SeqNo
	wire := make(map[resumeTestWireKey]map[string]any)
	waits := make(map[string]int64)
	transitions := make(map[string]int64)
	for _, event := range events.GetEventsByName(EventActionLog) {
		data := event.Data
		detail, _ := data["sipMessage"].(map[string]any)
		if data["source"] != "sip" {
			if detail["audioDirection"] != nil {
				t.Fatalf("synthetic log supplied a direction: %v", data)
			}
			if id, _ := data["nodeId"].(string); id == "held" || id == "retrieved" {
				waits[id] = data["sequence"].(int64)
			}
			switch data["message"] {
			case "Call Held by remote party":
				transitions["held"] = data["sequence"].(int64)
			case "Call Retrieved by remote party":
				transitions["retrieved"] = data["sequence"].(int64)
			}
			continue
		}
		seq, _ := detail["cseq"].(uint32)
		status, _ := detail["responseCode"].(int)
		if detail["callId"] != callID || seq <= initial || status != 0 && status != 200 {
			continue
		}
		key := resumeTestWireKey{data["instanceId"].(string), detail["method"].(string), status, seq}
		if wire[key] == nil {
			wire[key] = data
		}
	}
	for _, phase := range []struct {
		step, offer, answer string
		cseq                uint32
	}{
		{"held", "sendonly", "recvonly", initial + 1},
		{"retrieved", "sendrecv", "sendrecv", initial + 2},
	} {
		for _, leg := range []string{"caller", "receiver"} {
			a := wire[resumeTestWireKey{leg, "INVITE", 0, phase.cseq}]
			b := wire[resumeTestWireKey{leg, "INVITE", 200, phase.cseq}]
			ack := wire[resumeTestWireKey{leg, "ACK", 0, phase.cseq}]
			if a == nil || b == nil || ack == nil {
				t.Fatalf("%s %s missing on-wire offer, answer, or ACK: %v", leg, phase.step, wire)
			}
			for _, want := range []struct {
				trace map[string]any
				mode  string
			}{{a, phase.offer}, {b, phase.answer}, {ack, ""}} {
				msg := want.trace["sipMessage"].(map[string]any)
				mode, _ := msg["audioDirection"].(string)
				if msg["fromTag"] != fromTag || msg["toTag"] != toTag || mode != want.mode {
					t.Fatalf("%s %s trace = %v, want direction %q and original dialog tags", leg, phase.step, msg, want.mode)
				}
			}
			if a["sequence"].(int64) >= b["sequence"].(int64) || b["sequence"].(int64) >= ack["sequence"].(int64) {
				t.Fatalf("%s %s wire trace is out of order", leg, phase.step)
			}
			if leg == "receiver" {
				ackSequence := ack["sequence"].(int64)
				if transitions[phase.step] <= ackSequence || waits[phase.step] <= ackSequence {
					t.Fatalf("%s fired before the received ACK trace", phase.step)
				}
			}
		}
	}

	audio := negotiatedAudioLogs(t, events)
	if len(audio) != 6 {
		t.Fatalf("want confirmed audio on both legs at connect, hold and resume: %v", audio)
	}
	next := map[string]uint32{"caller": initial, "receiver": initial}
	for _, log := range audio {
		leg := log["instanceId"].(string)
		seq := next[leg]
		next[leg]++
		checkNegotiatedAudio(t, log, callID, "PCMU", 0, 0)
		if log["negotiatedAudio"].(map[string]any)["cseq"] != seq || log["callId"] != "primary" || seq > initial+2 {
			t.Fatalf("unexpected dialog or CSeq for %s: %v", leg, log)
		}
		if seq > initial && log["sequence"].(int64) <= wire[resumeTestWireKey{leg, "ACK", 0, seq}]["sequence"].(int64) {
			t.Fatalf("audio selection preceded re-INVITE ACK on %s: %v", leg, log)
		}
	}

	samples := events.GetEventsByName(ports.EventRTPQuality)
	if len(samples) != 5 {
		t.Fatalf("RTP measurements = %v, want five", samples)
	}
	for _, event := range samples {
		data := event.Data
		leg, node := data["instanceId"].(string), data["nodeId"].(string)
		sample, ok := data["connectedAudio"].(ports.ConnectedAudioSample)
		if !ok || !sample.G711 || data["sipCallId"] != callID || data["sipFromTag"] != fromTag {
			t.Fatalf("missing connected G.711 evidence for %s %s: %v", leg, node, data)
		}
		if node == "legacy" {
			if data["sipToTag"] != toTag || data["audioStartedSequence"] != nil || data["audioReadyAt"] != nil {
				t.Fatalf("invalid ordinary media identity or unexpected resume timing: %v", data)
			}
			continue
		}
		ack := wire[resumeTestWireKey{leg, "ACK", 0, initial + 2}]
		started, _ := data["audioStartedSequence"].(int64)
		if started <= ack["sequence"].(int64) || data["sipToTag"] != toTag {
			t.Fatalf("%s %s sample not anchored after its resume ACK: %v", leg, node, data)
		}
		ready, _ := data["audioReadyAt"].(int64)
		if leg == "receiver" && node == "one-way" {
			if sample.NonSilentPackets != 0 || ready != 0 {
				t.Fatalf("receive window reused prior audio: %v", data)
			}
		} else if sample.NonSilentPackets != 3 || ready < ack["timestamp"].(int64) || ready > time.Now().UnixMilli() {
			t.Fatalf("%s %s did not observe three fresh non-silent packets: %v", leg, node, data)
		}
	}
}

type resumeTestWireKey struct {
	instance string
	method   string
	status   int
	cseq     uint32
}
