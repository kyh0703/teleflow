package diago

import (
	"path/filepath"
	"testing"
	"time"

	runlogsqlite "teleflow/internal/adapters/sqlite/runlog"
	"teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
)

func TestSIPTraceRoutesSeparateEffectivePBXEndpoints(t *testing.T) {
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
		"phone":    {Config: SipInstanceConfig{PBXHost: "PBX.Example", PBXTransport: "WS", Register: true, AuthID: "100"}},
		"trunk":    {Config: SipInstanceConfig{PBXHost: "pbx.example", PBXTransport: "ws", PBXPort: "80", WSPath: "/"}},
		"path":     {Config: SipInstanceConfig{PBXHost: "pbx.example", PBXTransport: "ws", WSPath: "/sip"}},
		"port":     {Config: SipInstanceConfig{PBXHost: "pbx.example", PBXTransport: "ws", PBXPort: "8080"}},
		"protocol": {Config: SipInstanceConfig{PBXHost: "pbx.example", PBXTransport: "wss", PBXPort: "80"}},
		"host":     {Config: SipInstanceConfig{PBXHost: "other.example", PBXTransport: "ws"}},
		"local":    {},
	}}
	logs := buildInstanceLogs(graph)
	if logs["local"].route.kind != "direct" || logs["local"].route.pbxID != "" {
		t.Fatal("endpoint without a configured PBX was not direct")
	}
	if logs["phone"].route != logs["trunk"].route {
		t.Fatal("implicit defaults or credentials split one PBX across two routes")
	}
	seen := make(map[string]string)
	for _, id := range []string{"phone", "path", "port", "protocol", "host"} {
		route := logs[id].route
		if route.kind != "pbx" || route.pbxID == "" || seen[route.pbxID] != "" {
			t.Fatalf("%s route = %+v, already used by %q", id, route, seen[route.pbxID])
		}
		seen[route.pbxID] = id
	}
}

func TestSIPTraceRoutesRequireConclusiveLoopbackTarget(t *testing.T) {
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
		"listener":  {Config: SipInstanceConfig{PBXHost: "127.0.0.1", PBXPort: "5080", UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1", LocalPort: 5060}},
		"malformed": {Config: SipInstanceConfig{PBXHost: "127.0.0.1", PBXPort: "invalid"}},
		"tcp":       {Config: SipInstanceConfig{PBXHost: "127.0.0.1", PBXPort: "5060", PBXTransport: "tcp"}},
		"phone-a":   {Config: SipInstanceConfig{PBXHost: "127.0.0.1", PBXPort: "5080", Register: true}},
		"phone-b":   {Config: SipInstanceConfig{PBXHost: "127.0.0.1", PBXPort: "5080", Register: true}},
	}}
	logs := buildInstanceLogs(graph)
	for id, log := range logs {
		if log.route.kind != "pbx" {
			t.Errorf("%s misidentified as %s without a matching peer listener", id, log.route.kind)
		}
	}
	if logs["phone-a"].route != logs["phone-b"].route || logs["phone-a"].route != logs["listener"].route {
		t.Fatal("phone and trunk using one local PBX got different identities")
	}
}

func savedSIPTrace(t *testing.T, events *TestEventEmitter) []runlog.Event {
	t.Helper()
	store, err := runlogsqlite.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	run := runlog.Run{ID: "wire", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	store.Start(run)
	for _, event := range events.GetEventsByName(EventActionLog) {
		entry, ok := runlog.FromPayload(run.ID, event.Name, event.Data)
		if !ok {
			t.Fatal("action log dropped before storage")
		}
		store.Append(entry)
	}
	run.Outcome = "completed"
	store.Finish(run, nil)
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	page, err := store.QueryEvents(t.Context(), run.ID, runlog.EventFilter{SIPOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	return page.Events
}

func TestSavedSIPTraceKeepsLoopbackHoldAndRetrieveInDialog(t *testing.T) {
	eng, repo, events := newTestEngine(t, 19800)
	eng.SetContext(ports.WithLinkMarkers(t.Context()))
	nodes := []FlowNode{
		{ID: "caller", Type: "trunk", Data: map[string]any{"pbxHost": "127.0.0.1", "loopbackPeerId": "receiver", "ani": "100"}},
		{ID: "receiver", Type: "trunk", Data: map[string]any{"pbxHost": "127.0.0.1"}},
		{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "200"}},
		{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 2000}},
		{ID: "hold", Type: "command", Data: map[string]any{"command": "Hold"}},
		{ID: "retrieve", Type: "command", Data: map[string]any{"command": "Retrieve"}},
		{ID: "release", Type: "command", Data: map[string]any{"command": "Release"}},
		{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "timeout": 2000}},
		{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer"}},
		{ID: "bye", Type: "event", Data: map[string]any{"event": "Disconnected", "timeout": 2000}},
	}
	var edges []FlowEdge
	for _, chain := range [][]string{{"caller", "dial", "connected", "hold", "retrieve", "release"}, {"receiver", "incoming", "answer", "bye"}} {
		for i := 1; i < len(chain); i++ {
			edges = append(edges, FlowEdge{ID: chain[i], Source: chain[i-1], Target: chain[i], SourceHandle: "success"})
		}
	}
	scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "hold", buildTestFlowData(t, nodes, edges))
	if err != nil {
		t.Fatal(err)
	}
	if err := eng.StartScenario(scenario.ID); err != nil {
		t.Fatal(err)
	}
	defer eng.StopScenario()
	if !waitForEvent(t, events, EventCompleted, 4*time.Second) {
		t.Fatalf("hold/resume failed: %v", events.GetEventsByName(EventFailed))
	}
	var callID string
	offers := map[string]map[float64]string{"caller": {}, "receiver": {}}
	for _, event := range savedSIPTrace(t, events) {
		msg := event.SIPMessage
		micros, ok := msg["timestampMicros"].(float64)
		if !ok || int64(micros)/1000 != event.Timestamp {
			t.Fatalf("stored SIP observation lost its capture time: %v vs %d ms", msg["timestampMicros"], event.Timestamp)
		}
		if msg["routeKind"] != "direct" || msg["pbxId"] != nil {
			t.Fatalf("%s loopback route = %v/%v", event.InstanceID, msg["routeKind"], msg["pbxId"])
		}
		if msg["method"] != "INVITE" || msg["messageType"] != "request" {
			continue
		}
		if callID == "" {
			callID, _ = msg["callId"].(string)
		}
		if callID == "" || msg["callId"] != callID {
			t.Fatalf("INVITE changed Call-ID: %q -> %v", callID, msg["callId"])
		}
		leg := offers[event.InstanceID]
		seq, ok := msg["cseq"].(float64)
		if !ok || leg == nil {
			t.Fatalf("INVITE missing endpoint or sequence: %q/%v", event.InstanceID, msg["cseq"])
		}
		if msg["inDialog"] == true {
			if msg["correlationToken"] != nil {
				t.Fatal("re-INVITE unexpectedly carried an initial correlation marker")
			}
			leg[seq], _ = msg["audioDirection"].(string)
		} else if msg["correlationToken"] != callID {
			t.Fatalf("initial INVITE lost correlation marker: %v", msg["correlationToken"])
		} else {
			leg[seq] = "initial"
		}
	}
	for id, leg := range offers {
		var first float64
		for seq, offer := range leg {
			if offer == "initial" {
				first = seq
			}
		}
		if len(leg) != 3 || leg[first+1] != "sendonly" || leg[first+2] != "sendrecv" {
			t.Fatalf("%s missing initial INVITE, Hold or Retrieve: %v", id, leg)
		}
	}
}
