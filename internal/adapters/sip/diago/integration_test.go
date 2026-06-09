package diago

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/ports"
)

// TestEventEmitter is a test implementation of EventEmitter
type TestEventEmitter struct {
	mu     sync.Mutex
	events []TestEvent
}

// TestEvent represents an emitted event for testing
type TestEvent struct {
	Name string
	Data map[string]interface{}
}

// Emit implements EventEmitter interface
func (te *TestEventEmitter) Emit(event ports.Event) {
	te.mu.Lock()
	defer te.mu.Unlock()
	name, data := testEventPayload(event)
	te.events = append(te.events, TestEvent{Name: name, Data: data})
}

func testEventPayload(event ports.Event) (string, map[string]interface{}) {
	if event == nil {
		return "", nil
	}

	switch data := event.(type) {
	case ports.NodeStateEvent:
		return string(data.Name()), map[string]interface{}{
			"nodeId":        data.NodeID,
			"previousState": string(data.PreviousState),
			"newState":      string(data.NewState),
			"timestamp":     data.Timestamp,
		}
	case ports.InstanceStateEvent:
		return string(data.Name()), map[string]interface{}{
			"instanceId":    data.InstanceID,
			"phase":         data.Phase,
			"previousState": string(data.PreviousState),
			"newState":      string(data.NewState),
			"timestamp":     data.Timestamp,
		}
	case ports.ActionLogEvent:
		payload := map[string]interface{}{
			"nodeId":     data.NodeID,
			"instanceId": data.InstanceID,
			"message":    data.Message,
			"level":      data.Level,
			"source":     data.Source,
			"timestamp":  data.Timestamp,
			"sequence":   data.Sequence,
		}
		if data.ScenarioName != "" {
			payload["scenarioName"] = data.ScenarioName
		}
		if data.InstanceLabel != "" {
			payload["instanceLabel"] = data.InstanceLabel
		}
		if data.CallID != "" {
			payload["callId"] = data.CallID
		}
		if data.SIPMessage != nil {
			payload["sipMessage"] = testSIPMessagePayload(*data.SIPMessage)
		}
		return string(data.Name()), payload
	case ports.ScenarioLifecycleEvent:
		payload := map[string]interface{}{
			"timestamp": data.Timestamp,
		}
		if data.ScenarioID != "" {
			payload["scenarioId"] = data.ScenarioID
		}
		if data.Error != "" {
			payload["error"] = data.Error
		}
		return string(data.Name()), payload
	default:
		return string(event.Name()), map[string]interface{}{}
	}
}

func testSIPMessagePayload(msg ports.SIPMessageDetail) map[string]interface{} {
	data := map[string]interface{}{
		"direction": msg.Direction,
	}
	if msg.MessageType != "" {
		data["messageType"] = msg.MessageType
	}
	if msg.Method != "" {
		data["method"] = msg.Method
	}
	if msg.ResponseCode != 0 {
		data["responseCode"] = msg.ResponseCode
	}
	if msg.ReasonPhrase != "" {
		data["reasonPhrase"] = msg.ReasonPhrase
	}
	if msg.CallID != "" {
		data["callId"] = msg.CallID
	}
	if msg.From != "" {
		data["from"] = msg.From
	}
	if msg.To != "" {
		data["to"] = msg.To
	}
	if msg.Note != "" {
		data["note"] = msg.Note
	}
	if msg.Raw != "" {
		data["raw"] = msg.Raw
	}
	return data
}

func testActionLogPayload(event *ActionLogEvent) map[string]interface{} {
	if event == nil {
		return nil
	}
	_, data := testEventPayload(*event)
	return data
}

// GetEvents returns all emitted events
func (te *TestEventEmitter) GetEvents() []TestEvent {
	te.mu.Lock()
	defer te.mu.Unlock()
	return append([]TestEvent{}, te.events...)
}

// GetEventsByName returns events with the specified name
func (te *TestEventEmitter) GetEventsByName(name string) []TestEvent {
	te.mu.Lock()
	defer te.mu.Unlock()
	var filtered []TestEvent
	for _, e := range te.events {
		if e.Name == name {
			filtered = append(filtered, e)
		}
	}
	return filtered
}

// buildTestFlowData builds a FlowData JSON string from nodes and edges
func buildTestFlowData(t *testing.T, nodes []FlowNode, edges []FlowEdge) string {
	t.Helper()

	normalizedNodes := make([]FlowNode, 0, len(nodes))
	for _, node := range nodes {
		if node.Type == "sipInstance" {
			if _, exists := node.Data["register"]; !exists {
				dataCopy := make(map[string]interface{}, len(node.Data)+1)
				for k, v := range node.Data {
					dataCopy[k] = v
				}
				// Integration fixtures model local, non-PBX scenarios unless a test opts into registration explicitly.
				dataCopy["register"] = false
				node.Data = dataCopy
			}
		}
		normalizedNodes = append(normalizedNodes, node)
	}

	fd := FlowData{Nodes: normalizedNodes, Edges: edges}
	b, err := json.Marshal(fd)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// newTestEngine creates a test engine with temporary database and TestEventEmitter
func newTestEngine(t *testing.T, basePort int) (*Engine, *scenariosqlite.Repository, *TestEventEmitter) {
	t.Helper()
	requireUDPNetworking(t)

	dbPath := filepath.Join(t.TempDir(), "test.db")
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { repo.Close() })

	eng := NewEngine()
	eng.im.basePort = basePort
	eng.im.nextPort = basePort

	te := &TestEventEmitter{}
	eng.SetEventEmitter(te)

	return eng, repo, te
}

func startScenario(t *testing.T, eng *Engine, repo *scenariosqlite.Repository, scenarioID string) error {
	t.Helper()

	scn, err := repo.LoadScenario(context.Background(), scenarioID)
	if err != nil {
		return err
	}
	flow, err := scn.FlowDefinition()
	if err != nil {
		return err
	}
	runnableFlow, err := compiler.FilterRunnableFlowDefinition(flow)
	if err != nil {
		return err
	}
	graph, err := compiler.ParseFlowDefinition(runnableFlow)
	if err != nil {
		return err
	}

	return eng.StartCompiledScenario(context.Background(), ports.CompiledScenario{
		ID:        scn.ID,
		ProjectID: scn.ProjectID,
		Name:      scn.Name,
		UpdatedAt: scn.UpdatedAt,
		Graph:     graph,
	})
}

func nextAvailableUDPPort(t *testing.T) int {
	t.Helper()

	conn, err := listenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to allocate ephemeral UDP port: %v", err)
	}
	defer conn.Close()

	addr, ok := conn.LocalAddr().(*net.UDPAddr)
	if !ok {
		t.Fatalf("expected UDPAddr, got %T", conn.LocalAddr())
	}

	return addr.Port
}

func requireUDPNetworking(t *testing.T) {
	t.Helper()

	conn, err := listenPacket("udp", "127.0.0.1:0")
	if err == nil {
		_ = conn.Close()
		return
	}

	if errors.Is(err, syscall.EPERM) || errors.Is(err, syscall.EACCES) || os.IsPermission(err) {
		t.Skipf("UDP sockets unavailable in this environment: %v", err)
	}

	t.Fatalf("failed to probe UDP networking: %v", err)
}

// waitForEvent waits for an event with the specified name within timeout
func waitForEvent(t *testing.T, te *TestEventEmitter, eventName string, timeout time.Duration) bool {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		events := te.GetEventsByName(eventName)
		if len(events) > 0 {
			return true
		}
		time.Sleep(100 * time.Millisecond)
	}
	return false
}

// waitForNodeState waits for a node to reach the specified state
func waitForNodeState(t *testing.T, te *TestEventEmitter, nodeID string, state ports.NodeState, timeout time.Duration) bool {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		events := te.GetEventsByName(EventNodeState)
		for _, e := range events {
			if e.Data["nodeId"] == nodeID && e.Data["newState"] == string(state) {
				return true
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	return false
}

func eventTimestampMillis(t *testing.T, value interface{}) int64 {
	t.Helper()

	switch ts := value.(type) {
	case int64:
		return ts
	case int:
		return int64(ts)
	case float64:
		return int64(ts)
	default:
		t.Fatalf("unexpected timestamp type %T", value)
		return 0
	}
}

func TestEmitActionLog_AssignsMonotonicSequence(t *testing.T) {
	eng := NewEngine()
	te := &TestEventEmitter{}
	eng.SetEventEmitter(te)

	eng.emitActionLog("", "inst-1", "first", "info")
	eng.emitActionLog("", "inst-1", "second", "info")

	logs := te.GetEventsByName(EventActionLog)
	if len(logs) != 2 {
		t.Fatalf("expected 2 action logs, got %d", len(logs))
	}

	firstSequence := eventTimestampMillis(t, logs[0].Data["sequence"])
	secondSequence := eventTimestampMillis(t, logs[1].Data["sequence"])

	if firstSequence <= 0 {
		t.Fatalf("expected first sequence > 0, got %d", firstSequence)
	}
	if secondSequence != firstSequence+1 {
		t.Fatalf("expected second sequence %d, got %d", firstSequence+1, secondSequence)
	}
}

func TestIntegration_SipInstanceRegisterAuthPersistence(t *testing.T) {
	_, repo, _ := newTestEngine(t, 22560)

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":        "Auth UA",
				"dn":           "4300",
				"register":     true,
				"registerAuth": true,
				"authId":       "alice",
				"authPassword": "secret",
				"pbxHost":      "pbx.local",
				"pbxPort":      "5060",
			},
		},
	}

	flowData := buildTestFlowData(t, nodes, nil)
	scn, err := repo.CreateScenario(context.Background(), "default", "test-register-auth-persist")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	loaded, err := repo.LoadScenario(context.Background(), scn.ID)
	if err != nil {
		t.Fatalf("LoadScenario failed: %v", err)
	}

	graph, err := compiler.ParseScenario(loaded.FlowData)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	inst := graph.Instances["inst-a"]
	if inst == nil {
		t.Fatal("instance not found after reload")
	}
	if !inst.Config.RegisterAuth {
		t.Fatal("expected register auth to remain enabled after reload")
	}
	if inst.Config.AuthID != "alice" {
		t.Fatalf("expected auth id alice, got %q", inst.Config.AuthID)
	}
	if inst.Config.AuthPassword != "secret" {
		t.Fatalf("expected auth password secret, got %q", inst.Config.AuthPassword)
	}

	_, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}
	if opts.Username != "alice" {
		t.Fatalf("expected auth username alice, got %q", opts.Username)
	}
	if opts.Password != "secret" {
		t.Fatalf("expected auth password secret, got %q", opts.Password)
	}
}

func TestIntegration_SipInstanceRegisterAuthDisabledPath(t *testing.T) {
	_, repo, _ := newTestEngine(t, 22580)

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":    "Plain UA",
				"dn":       "4300",
				"register": true,
				"pbxHost":  "pbx.local",
				"pbxPort":  "5060",
			},
		},
	}

	flowData := buildTestFlowData(t, nodes, nil)
	scn, err := repo.CreateScenario(context.Background(), "default", "test-register-auth-disabled")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	loaded, err := repo.LoadScenario(context.Background(), scn.ID)
	if err != nil {
		t.Fatalf("LoadScenario failed: %v", err)
	}

	graph, err := compiler.ParseScenario(loaded.FlowData)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	inst := graph.Instances["inst-a"]
	if inst == nil {
		t.Fatal("instance not found after reload")
	}
	if inst.Config.RegisterAuth {
		t.Fatal("expected register auth to remain disabled")
	}
	if inst.Config.AuthID != "" {
		t.Fatalf("expected empty auth id, got %q", inst.Config.AuthID)
	}
	if inst.Config.AuthPassword != "" {
		t.Fatalf("expected empty auth password, got %q", inst.Config.AuthPassword)
	}

	_, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}
	if opts.Username != "4300" {
		t.Fatalf("expected DN username 4300, got %q", opts.Username)
	}
	if opts.Password != "" {
		t.Fatalf("expected empty password when register auth is disabled, got %q", opts.Password)
	}
}

// TestIntegration_TwoPartyCall tests a complete two-party call scenario
// NOTE: This test is currently skipped due to diago localhost port binding limitations.
// When running multiple diago instances on 127.0.0.1, outbound INVITE attempts to bind
// to the destination port, causing "address already in use" errors.
// This works fine in production with different IP addresses/machines.
func TestIntegration_TwoPartyCall(t *testing.T) {
	t.Skip("Skipped: diago localhost port conflict - works in production with real IPs")
	eng, repo, te := newTestEngine(t, 15060)

	// Build scenario:
	// Instance A (caller, dn: "100") -> MakeCall
	// Instance B (callee, dn: "200") -> Incoming -> Answer
	nodes := []FlowNode{
		// Instance A
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Caller",
				"dn":    "100",
			},
		},
		// Instance B
		{
			ID:   "inst-b",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Callee",
				"dn":    "200",
			},
		},
		// MakeCall from A to B
		{
			ID:   "cmd-make",
			Type: "command",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"command":       "MakeCall",
				"targetUri":     "sip:200@127.0.0.1", // Instance B address (port determined by SIP)
				"timeout":       30000.0,             // Increased timeout
			},
		},
		// Incoming event on B
		{
			ID:   "evt-incoming",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-b",
				"event":         "Incoming",
				"timeout":       10000.0,
			},
		},
		// Answer on B (immediately after Incoming)
		{
			ID:   "cmd-answer",
			Type: "command",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-b",
				"command":       "Answer",
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "cmd-make"},
		{ID: "e2", Source: "inst-b", Target: "evt-incoming"},
		{ID: "e3", Source: "evt-incoming", Target: "cmd-answer", SourceHandle: "success"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	// Create and save scenario
	scn, err := repo.CreateScenario(context.Background(), "default", "test-2party")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Give the SIP servers time to start listening (important for real SIP UA)
	time.Sleep(1 * time.Second)

	// Print initial events to debug
	initialEvents := te.GetEvents()
	t.Logf("Events after start: %d", len(initialEvents))
	for _, e := range initialEvents {
		t.Logf("  - %s: %+v", e.Name, e.Data)
	}

	// Wait for scenario to complete or fail (max 15 seconds)
	completedOrFailed := false
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if waitForEvent(t, te, EventCompleted, 100*time.Millisecond) {
			completedOrFailed = true
			break
		}
		if waitForEvent(t, te, EventFailed, 100*time.Millisecond) {
			completedOrFailed = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}

	if !completedOrFailed {
		// Print all events for debugging
		allEvents := te.GetEvents()
		t.Logf("Total events: %d", len(allEvents))
		for i, e := range allEvents {
			t.Logf("Event %d: %s - %+v", i, e.Name, e.Data)
		}
		t.Fatal("Scenario did not complete or fail within 15 seconds")
	}

	// Verify events
	startedEvents := te.GetEventsByName(EventStarted)
	if len(startedEvents) != 1 {
		t.Errorf("Expected 1 scenario:started event, got %d", len(startedEvents))
	}

	// Verify all nodes reached completed state
	if !waitForNodeState(t, te, "cmd-make", NodeStateCompleted, 1*time.Second) {
		t.Error("cmd-make did not reach completed state")
	}
	if !waitForNodeState(t, te, "evt-incoming", NodeStateCompleted, 1*time.Second) {
		t.Error("evt-incoming did not reach completed state")
	}
	if !waitForNodeState(t, te, "cmd-answer", NodeStateCompleted, 1*time.Second) {
		t.Error("cmd-answer did not reach completed state")
	}

	// Verify scenario completed successfully
	completedEvents := te.GetEventsByName(EventCompleted)
	if len(completedEvents) != 1 {
		t.Errorf("Expected 1 scenario:completed event, got %d", len(completedEvents))
	}

	actionLogs := te.GetEventsByName(EventActionLog)
	var answerStartedAt int64
	var answerSucceededAt int64
	for _, e := range actionLogs {
		if e.Data["nodeId"] != "cmd-answer" {
			continue
		}
		message, _ := e.Data["message"].(string)
		switch message {
		case "Answer incoming call":
			answerStartedAt = eventTimestampMillis(t, e.Data["timestamp"])
		case "Answer succeeded":
			answerSucceededAt = eventTimestampMillis(t, e.Data["timestamp"])
		}
	}

	if answerStartedAt == 0 {
		t.Fatal("missing Answer incoming call action log timestamp")
	}
	if answerSucceededAt == 0 {
		t.Fatal("missing Answer succeeded action log timestamp")
	}

	answerDelay := time.Duration(answerSucceededAt-answerStartedAt) * time.Millisecond
	if answerDelay < 200*time.Millisecond {
		t.Fatalf("expected Answer 200 OK delay >= 200ms, got %v", answerDelay)
	}

	// Cleanup
	time.Sleep(500 * time.Millisecond) // Give cleanup time to finish
}

// TestIntegration_SingleInstance verifies basic scenario execution with one instance
func TestIntegration_SingleInstance(t *testing.T) {
	eng, repo, te := newTestEngine(t, 15060)

	// Simple scenario: one instance waiting for an Incoming event (will timeout)
	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Test UA",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-incoming",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Incoming",
				"timeout":       1000.0, // 1 second timeout
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-incoming"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	scn, err := repo.CreateScenario(context.Background(), "default", "test-single")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Wait for scenario to fail (Incoming will timeout)
	if !waitForEvent(t, te, EventFailed, 5*time.Second) {
		t.Fatal("Expected scenario:failed event within 5 seconds")
	}

	// Verify events
	startedEvents := te.GetEventsByName(EventStarted)
	if len(startedEvents) != 1 {
		t.Errorf("Expected 1 scenario:started event, got %d", len(startedEvents))
	}

	// Verify evt-incoming reached running then failed
	if !waitForNodeState(t, te, "evt-incoming", NodeStateRunning, 1*time.Second) {
		t.Error("evt-incoming did not reach running state")
	}
	if !waitForNodeState(t, te, "evt-incoming", NodeStateFailed, 2*time.Second) {
		t.Error("evt-incoming did not reach failed state after timeout")
	}

	failedEvents := te.GetEventsByName(EventFailed)
	if len(failedEvents) != 1 {
		t.Errorf("Expected 1 scenario:failed event, got %d", len(failedEvents))
	}

	time.Sleep(500 * time.Millisecond)
}

// TestIntegration_EventTimeout verifies event timeout handling
func TestIntegration_EventTimeout(t *testing.T) {
	eng, repo, te := newTestEngine(t, 16060)

	// Scenario: Instance waits for Incoming with 2 second timeout, no caller
	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Waiting UA",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-incoming",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Incoming",
				"timeout":       2000.0, // 2 second timeout
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-incoming"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	scn, err := repo.CreateScenario(context.Background(), "default", "test-timeout")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Wait for scenario to fail (timeout after 2 seconds)
	if !waitForEvent(t, te, EventFailed, 5*time.Second) {
		t.Fatal("Expected scenario:failed event within 5 seconds")
	}

	// Verify evt-incoming failed due to timeout
	if !waitForNodeState(t, te, "evt-incoming", NodeStateFailed, 1*time.Second) {
		t.Error("evt-incoming did not reach failed state")
	}

	// Verify scenario:failed event
	failedEvents := te.GetEventsByName(EventFailed)
	if len(failedEvents) != 1 {
		t.Errorf("Expected 1 scenario:failed event, got %d", len(failedEvents))
	}

	time.Sleep(500 * time.Millisecond)
}

// TestIntegration_FailureBranch verifies failure branch handling
func TestIntegration_FailureBranch(t *testing.T) {
	eng, repo, te := newTestEngine(t, 17060)

	// Scenario: Incoming timeout (1s) -> failure branch -> Timeout event (success)
	// This tests that when an event fails, the failure branch is executed
	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Test UA",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-incoming",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Incoming",
				"timeout":       1000.0, // 1 second timeout - will fail
			},
		},
		{
			ID:   "evt-timeout",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       500.0, // 500ms delay in failure branch
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-incoming"},
		{ID: "e2", Source: "evt-incoming", Target: "evt-timeout", SourceHandle: "failure"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	scn, err := repo.CreateScenario(context.Background(), "default", "test-failure-branch")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Wait for scenario to complete (failure branch should handle the error)
	// Incoming will timeout after 1s, then Timeout event executes (500ms), total ~2s
	if !waitForEvent(t, te, EventCompleted, 5*time.Second) {
		// Print events for debugging if it doesn't complete
		allEvents := te.GetEvents()
		for _, e := range allEvents {
			t.Logf("Event: %s - %+v", e.Name, e.Data)
		}
		t.Fatal("Expected scenario:completed event within 5 seconds")
	}

	// Verify evt-incoming failed
	if !waitForNodeState(t, te, "evt-incoming", NodeStateFailed, 1*time.Second) {
		t.Error("evt-incoming did not reach failed state")
	}

	// Verify evt-timeout completed (failure branch executed)
	if !waitForNodeState(t, te, "evt-timeout", NodeStateCompleted, 1*time.Second) {
		t.Error("evt-timeout did not reach completed state")
	}

	// Verify scenario completed successfully (failure was handled)
	completedEvents := te.GetEventsByName(EventCompleted)
	if len(completedEvents) != 1 {
		t.Errorf("Expected 1 scenario:completed event, got %d", len(completedEvents))
	}

	time.Sleep(500 * time.Millisecond)
}

// TestIntegration_StopScenario verifies forced scenario stopping
func TestIntegration_StopScenario(t *testing.T) {
	eng, repo, te := newTestEngine(t, 18060)

	// Scenario: long-running Incoming wait (60 seconds) that will be stopped
	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Long Wait UA",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-incoming",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Incoming",
				"timeout":       60000.0, // 60 second timeout (effectively infinite)
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-incoming"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	scn, err := repo.CreateScenario(context.Background(), "default", "test-stop")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Verify it's running
	time.Sleep(500 * time.Millisecond)
	if !eng.IsRunning() {
		t.Fatal("Engine should be running")
	}

	// Stop scenario after 1 second
	time.Sleep(1 * time.Second)
	if err := eng.StopScenario(); err != nil {
		t.Fatalf("StopScenario failed: %v", err)
	}

	// Verify stopped event
	if !waitForEvent(t, te, EventStopped, 5*time.Second) {
		t.Fatal("Expected scenario:stopped event within 5 seconds")
	}

	// Verify engine is no longer running
	time.Sleep(500 * time.Millisecond)
	if eng.IsRunning() {
		t.Error("Engine should not be running after stop")
	}

	// Verify scenario:stopped event
	stoppedEvents := te.GetEventsByName(EventStopped)
	if len(stoppedEvents) != 1 {
		t.Errorf("Expected 1 scenario:stopped event, got %d", len(stoppedEvents))
	}

	time.Sleep(500 * time.Millisecond)
}

// TestIntegration_ConcurrentStartPrevention verifies concurrent execution prevention
func TestIntegration_ConcurrentStartPrevention(t *testing.T) {
	eng, repo, te := newTestEngine(t, 19060)

	// Scenario: long-running wait
	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Concurrent Test UA",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-incoming",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Incoming",
				"timeout":       30000.0, // 30 second timeout
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-incoming"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	scn, err := repo.CreateScenario(context.Background(), "default", "test-concurrent")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start first scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("First StartScenario failed: %v", err)
	}

	// Wait for it to be running
	time.Sleep(500 * time.Millisecond)
	if !eng.IsRunning() {
		t.Fatal("Engine should be running")
	}

	// Try to start again - should fail
	err = startScenario(t, eng, repo, scn.ID)
	if err == nil {
		t.Fatal("Second StartScenario should have failed with 'already running' error")
	}
	if err.Error() != "scenario already running" {
		t.Errorf("Expected 'scenario already running' error, got: %v", err)
	}

	// Verify only one scenario:started event
	startedEvents := te.GetEventsByName(EventStarted)
	if len(startedEvents) != 1 {
		t.Errorf("Expected 1 scenario:started event, got %d", len(startedEvents))
	}

	// Stop the running scenario
	if err := eng.StopScenario(); err != nil {
		t.Fatalf("StopScenario failed: %v", err)
	}

	// Wait for stop to complete
	time.Sleep(1 * time.Second)
	if eng.IsRunning() {
		t.Error("Engine should not be running after stop")
	}

	time.Sleep(500 * time.Millisecond)
}

// TestIntegration_TwoPartyCallSimulation tests a two-instance scenario with Timeout events
// This tests parallel execution of multiple instances in simulation mode
func TestIntegration_TwoPartyCallSimulation(t *testing.T) {
	eng, repo, te := newTestEngine(t, 20060)

	// Build scenario:
	// Instance A (dn: "100") -> Timeout(500ms) -> Timeout(500ms)
	// Instance B (dn: "200") -> Timeout(500ms)
	// Both instances execute in parallel
	nodes := []FlowNode{
		// Instance A
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Instance A",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-timeout-a1",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       500.0, // 500ms delay
			},
		},
		{
			ID:   "evt-timeout-a2",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       500.0, // 500ms delay
			},
		},
		// Instance B
		{
			ID:   "inst-b",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Instance B",
				"dn":    "200",
			},
		},
		{
			ID:   "evt-timeout-b",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-b",
				"event":         "Timeout",
				"timeout":       500.0, // 500ms delay
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-timeout-a1"},
		{ID: "e2", Source: "evt-timeout-a1", Target: "evt-timeout-a2", SourceHandle: "success"},
		{ID: "e3", Source: "inst-b", Target: "evt-timeout-b"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	// Create and save scenario
	scn, err := repo.CreateScenario(context.Background(), "default", "test-2party-simulation")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Wait for scenario to complete (max 5 seconds)
	if !waitForEvent(t, te, EventCompleted, 5*time.Second) {
		// Print all events for debugging
		allEvents := te.GetEvents()
		t.Logf("Total events: %d", len(allEvents))
		for i, e := range allEvents {
			t.Logf("Event %d: %s - %+v", i, e.Name, e.Data)
		}
		t.Fatal("Scenario did not complete within 5 seconds")
	}

	// Verify events
	startedEvents := te.GetEventsByName(EventStarted)
	if len(startedEvents) != 1 {
		t.Errorf("Expected 1 scenario:started event, got %d", len(startedEvents))
	}

	// Verify all nodes reached completed state
	if !waitForNodeState(t, te, "evt-timeout-a1", NodeStateCompleted, 1*time.Second) {
		t.Error("evt-timeout-a1 did not reach completed state")
	}
	if !waitForNodeState(t, te, "evt-timeout-a2", NodeStateCompleted, 1*time.Second) {
		t.Error("evt-timeout-a2 did not reach completed state")
	}
	if !waitForNodeState(t, te, "evt-timeout-b", NodeStateCompleted, 1*time.Second) {
		t.Error("evt-timeout-b did not reach completed state")
	}

	// Verify scenario completed successfully
	completedEvents := te.GetEventsByName(EventCompleted)
	if len(completedEvents) != 1 {
		t.Errorf("Expected 1 scenario:completed event, got %d", len(completedEvents))
	}

	// Cleanup
	time.Sleep(500 * time.Millisecond)
}

// TestIntegration_EventStreamVerification tests the accuracy and ordering of event streams
func TestIntegration_EventStreamVerification(t *testing.T) {
	eng, repo, te := newTestEngine(t, 21060)

	// Simple scenario: one instance with single Timeout event
	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Test UA",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-timeout",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       500.0, // 500ms delay
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-timeout"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	scn, err := repo.CreateScenario(context.Background(), "default", "test-event-stream")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Wait for scenario to complete
	if !waitForEvent(t, te, EventCompleted, 5*time.Second) {
		t.Fatal("Expected scenario:completed event within 5 seconds")
	}

	// Verify scenario:started event
	startedEvents := te.GetEventsByName(EventStarted)
	if len(startedEvents) != 1 {
		t.Fatalf("Expected 1 scenario:started event, got %d", len(startedEvents))
	}
	startedEvent := startedEvents[0]
	if startedEvent.Data["scenarioId"] != scn.ID {
		t.Errorf("scenario:started event missing scenarioId, got: %+v", startedEvent.Data)
	}

	// Verify node:state events
	nodeStateEvents := te.GetEventsByName(EventNodeState)
	if len(nodeStateEvents) == 0 {
		t.Fatal("Expected node:state events")
	}

	// Find node:state events for evt-timeout
	var pendingToRunning, runningToCompleted bool
	for _, e := range nodeStateEvents {
		if e.Data["nodeId"] == "evt-timeout" {
			prevState, okPrev := e.Data["previousState"].(string)
			newState, okNew := e.Data["newState"].(string)
			if !okPrev || !okNew {
				t.Errorf("node:state event missing previousState or newState, got: %+v", e.Data)
				continue
			}
			if prevState == string(NodeStatePending) && newState == string(NodeStateRunning) {
				pendingToRunning = true
			}
			if prevState == string(NodeStateRunning) && newState == string(NodeStateCompleted) {
				runningToCompleted = true
			}
		}
	}
	if !pendingToRunning {
		t.Error("Expected node:state event (pending -> running) for evt-timeout")
	}
	if !runningToCompleted {
		t.Error("Expected node:state event (running -> completed) for evt-timeout")
	}

	// Verify action:log events
	actionLogEvents := te.GetEventsByName(EventActionLog)
	if len(actionLogEvents) == 0 {
		t.Fatal("Expected action:log events")
	}

	// Find action:log events for evt-timeout
	var foundActionLog bool
	for _, e := range actionLogEvents {
		if e.Data["nodeId"] == "evt-timeout" {
			if _, ok := e.Data["message"].(string); !ok {
				t.Errorf("action:log event missing message, got: %+v", e.Data)
			}
			if _, ok := e.Data["timestamp"].(int64); !ok {
				if _, okFloat := e.Data["timestamp"].(float64); !okFloat {
					t.Errorf("action:log event missing timestamp, got: %+v", e.Data)
				}
			}
			if gotInstance, ok := e.Data["instanceId"].(string); !ok || gotInstance != "inst-a" {
				t.Errorf("action:log event missing instanceId inst-a, got: %+v", e.Data)
			}
			if gotInstanceLabel, ok := e.Data["instanceLabel"].(string); !ok || gotInstanceLabel != "100" {
				t.Errorf("action:log event missing instanceLabel 100, got: %+v", e.Data)
			}
			if gotCallID, ok := e.Data["callId"].(string); !ok || gotCallID != defaultCallID {
				t.Errorf("action:log event missing logical callId %q, got: %+v", defaultCallID, e.Data)
			}
			foundActionLog = true
		}
	}
	if !foundActionLog {
		t.Error("Expected action:log event for evt-timeout")
	}

	// Verify scenario:completed event
	completedEvents := te.GetEventsByName(EventCompleted)
	if len(completedEvents) != 1 {
		t.Fatalf("Expected 1 scenario:completed event, got %d", len(completedEvents))
	}
	completedEvent := completedEvents[0]
	if completedEvent.Data["scenarioId"] != scn.ID {
		t.Errorf("scenario:completed event missing scenarioId, got: %+v", completedEvent.Data)
	}

	// Verify event ordering: started -> node:state -> action:log -> completed
	allEvents := te.GetEvents()
	var startedIdx, firstNodeStateIdx, firstActionLogIdx, completedIdx int = -1, -1, -1, -1
	for i, e := range allEvents {
		switch e.Name {
		case EventStarted:
			if startedIdx == -1 {
				startedIdx = i
			}
		case EventNodeState:
			if firstNodeStateIdx == -1 && e.Data["nodeId"] == "evt-timeout" {
				firstNodeStateIdx = i
			}
		case EventActionLog:
			if firstActionLogIdx == -1 && e.Data["nodeId"] == "evt-timeout" {
				firstActionLogIdx = i
			}
		case EventCompleted:
			if completedIdx == -1 {
				completedIdx = i
			}
		}
	}

	if startedIdx == -1 || firstNodeStateIdx == -1 || firstActionLogIdx == -1 || completedIdx == -1 {
		t.Fatal("Not all required events found")
	}

	if !(startedIdx < firstNodeStateIdx && firstNodeStateIdx < completedIdx) {
		t.Errorf("Event ordering incorrect: started=%d, node:state=%d, completed=%d",
			startedIdx, firstNodeStateIdx, completedIdx)
	}

	time.Sleep(500 * time.Millisecond)
}

// TestIntegration_CleanupVerification tests cleanup after scenario completion
func TestIntegration_CleanupVerification(t *testing.T) {
	eng, repo, te := newTestEngine(t, 22060)

	// Simple scenario: one instance with single Timeout event
	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label": "Cleanup Test UA",
				"dn":    "100",
			},
		},
		{
			ID:   "evt-timeout",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       500.0, // 500ms delay
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-timeout"},
	}

	flowData := buildTestFlowData(t, nodes, edges)

	scn, err := repo.CreateScenario(context.Background(), "default", "test-cleanup")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	// Start scenario
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	// Wait for scenario to complete
	if !waitForEvent(t, te, EventCompleted, 5*time.Second) {
		t.Fatal("Expected scenario:completed event within 5 seconds")
	}

	// Wait for cleanup to finish
	time.Sleep(1 * time.Second)

	// Verify engine is no longer running
	if eng.IsRunning() {
		t.Error("Engine should not be running after scenario completion")
	}

	// Verify cleanup action logs
	actionLogs := te.GetEventsByName(EventActionLog)
	var foundCleanupStart, foundCleanupCompleted bool
	for _, e := range actionLogs {
		if msg, ok := e.Data["message"].(string); ok {
			if msg == "Starting cleanup" {
				foundCleanupStart = true
			}
			if msg == "Cleanup completed" {
				foundCleanupCompleted = true
			}
		}
	}
	if !foundCleanupStart {
		t.Error("Expected 'Starting cleanup' action log")
	}
	if !foundCleanupCompleted {
		t.Error("Expected 'Cleanup completed' action log")
	}

	// Verify restart capability - create a new scenario and run it
	scn2, err := repo.CreateScenario(context.Background(), "default", "test-restart")
	if err != nil {
		t.Fatalf("CreateScenario failed for restart test: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn2.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed for restart test: %v", err)
	}

	// Start second scenario
	if err := startScenario(t, eng, repo, scn2.ID); err != nil {
		t.Fatalf("StartScenario failed on restart: %v (cleanup may not have completed properly)", err)
	}

	// Wait for second scenario to complete with longer timeout
	if !waitForEvent(t, te, EventCompleted, 10*time.Second) {
		t.Fatal("Expected second scenario:completed event within 10 seconds")
	}

	// Wait a bit for all goroutines to finish
	time.Sleep(1 * time.Second)

	// Verify two completed events (one for each scenario)
	completedEvents := te.GetEventsByName(EventCompleted)
	if len(completedEvents) != 2 {
		t.Errorf("Expected 2 scenario:completed events (one per run), got %d", len(completedEvents))
		// Debug: print all completed events
		for i, evt := range completedEvents {
			t.Logf("Completed event %d: %+v", i, evt.Data)
		}
	}

	// Verify both scenarioIDs are present in completed events
	foundScn1, foundScn2 := false, false
	for _, evt := range completedEvents {
		if evt.Data["scenarioId"] == scn.ID {
			foundScn1 = true
		}
		if evt.Data["scenarioId"] == scn2.ID {
			foundScn2 = true
		}
	}
	if !foundScn1 {
		t.Error("First scenario completion event not found")
	}
	if !foundScn2 {
		t.Error("Second scenario completion event not found")
	}

	time.Sleep(500 * time.Millisecond)
}

func TestIntegration_RegisterCleanupCompletesAfterUnregisterTrace(t *testing.T) {
	requireUDPNetworking(t)

	eng, repo, te := newTestEngine(t, nextAvailableUDPPort(t))

	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(ctx context.Context, inst *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		laddr := net.JoinHostPort("127.0.0.1", strconv.Itoa(inst.Port))
		return &cleanupTraceRegisterTransaction{
			unregister: func(context.Context) error {
				rawRegister := strings.Join([]string{
					"REGISTER sip:pbx.local:5060 SIP/2.0",
					"Via: SIP/2.0/UDP " + laddr + ";branch=z9hG4bK-unregister",
					"From: <sip:4300@pbx.local>;tag=from-tag",
					"To: <sip:4300@pbx.local>",
					"Call-ID: unregister-cleanup-1",
					"CSeq: 2 REGISTER",
					"Contact: *",
					"Expires: 0",
					"Content-Length: 0",
					"",
					"",
				}, "\r\n")
				rawResponse := strings.Join([]string{
					"SIP/2.0 200 OK",
					"Via: SIP/2.0/UDP " + laddr + ";branch=z9hG4bK-unregister",
					"From: <sip:4300@pbx.local>;tag=from-tag",
					"To: <sip:4300@pbx.local>;tag=to-tag",
					"Call-ID: unregister-cleanup-1",
					"CSeq: 2 REGISTER",
					"Content-Length: 0",
					"",
					"",
				}, "\r\n")

				eng.im.handleSIPTrace("sent", laddr, []byte(rawRegister))
				eng.im.handleSIPTrace("received", laddr, []byte(rawResponse))
				return nil
			},
		}, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":                   "Cleanup Register UA",
				"dn":                      "4300",
				"register":                true,
				"pbxHost":                 "pbx.local",
				"pbxPort":                 "5060",
				"registerIntervalSeconds": 60.0,
			},
		},
		{
			ID:   "evt-timeout",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       100.0,
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-timeout"},
	}

	flowData := buildTestFlowData(t, nodes, edges)
	scn, err := repo.CreateScenario(context.Background(), "default", "register-cleanup-completion")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	if !waitForEvent(t, te, EventCompleted, 5*time.Second) {
		t.Fatal("expected scenario:completed event for register cleanup scenario")
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if !eng.IsRunning() {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if eng.IsRunning() {
		t.Fatal("engine should be idle after register-enabled cleanup")
	}

	actionLogs := te.GetEventsByName(EventActionLog)
	var cleanupStartSequence int64
	var cleanupCompletedSequence int64
	for _, e := range actionLogs {
		message, _ := e.Data["message"].(string)
		switch message {
		case "Starting cleanup":
			cleanupStartSequence = eventTimestampMillis(t, e.Data["sequence"])
		case "Cleanup completed":
			cleanupCompletedSequence = eventTimestampMillis(t, e.Data["sequence"])
		}
	}
	if cleanupStartSequence == 0 {
		t.Fatal("expected Starting cleanup action log")
	}
	if cleanupCompletedSequence <= cleanupStartSequence {
		t.Fatalf("expected Cleanup completed after Starting cleanup, got start=%d completed=%d", cleanupStartSequence, cleanupCompletedSequence)
	}

	foundUnregisterRequest := false
	foundUnregisterResponse := false
	for _, e := range actionLogs {
		sequence := eventTimestampMillis(t, e.Data["sequence"])
		if sequence <= cleanupStartSequence {
			continue
		}
		if source, _ := e.Data["source"].(string); source != "sip" {
			continue
		}
		message, _ := e.Data["message"].(string)
		switch message {
		case "SIP sent REGISTER":
			foundUnregisterRequest = true
		case "SIP received 200 OK":
			foundUnregisterResponse = true
		}
	}
	if !foundUnregisterRequest {
		t.Fatal("expected unregister REGISTER request trace during cleanup")
	}
	if !foundUnregisterResponse {
		t.Fatal("expected unregister REGISTER response trace during cleanup")
	}
}

func TestIntegration_RegisterCleanupSurfacesUnregisterFailure(t *testing.T) {
	requireUDPNetworking(t)

	eng, repo, te := newTestEngine(t, 22140)

	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(ctx context.Context, inst *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		laddr := net.JoinHostPort("127.0.0.1", strconv.Itoa(inst.Port))
		return &cleanupTraceRegisterTransaction{
			unregister: func(context.Context) error {
				rawRegister := strings.Join([]string{
					"REGISTER sip:pbx.local:5060 SIP/2.0",
					"Via: SIP/2.0/UDP " + laddr + ";branch=z9hG4bK-unregister-fail",
					"From: <sip:4301@pbx.local>;tag=from-tag",
					"To: <sip:4301@pbx.local>",
					"Call-ID: unregister-cleanup-fail-1",
					"CSeq: 2 REGISTER",
					"Contact: *",
					"Expires: 0",
					"Content-Length: 0",
					"",
					"",
				}, "\r\n")
				rawResponse := strings.Join([]string{
					"SIP/2.0 404 Not Found",
					"Via: SIP/2.0/UDP " + laddr + ";branch=z9hG4bK-unregister-fail",
					"From: <sip:4301@pbx.local>;tag=from-tag",
					"To: <sip:4301@pbx.local>;tag=to-tag",
					"Call-ID: unregister-cleanup-fail-1",
					"CSeq: 2 REGISTER",
					"Content-Length: 0",
					"",
					"",
				}, "\r\n")

				eng.im.handleSIPTrace("sent", laddr, []byte(rawRegister))
				eng.im.handleSIPTrace("received", laddr, []byte(rawResponse))
				return errors.New("SIP/2.0 404 Not Found")
			},
		}, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":                   "Cleanup Register Failure UA",
				"dn":                      "4301",
				"register":                true,
				"pbxHost":                 "pbx.local",
				"pbxPort":                 "5060",
				"registerIntervalSeconds": 60.0,
			},
		},
		{
			ID:   "evt-timeout",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       100.0,
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-timeout"},
	}

	flowData := buildTestFlowData(t, nodes, edges)
	scn, err := repo.CreateScenario(context.Background(), "default", "register-cleanup-unregister-failure")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	if !waitForEvent(t, te, EventCompleted, 5*time.Second) {
		t.Fatal("expected scenario:completed event for unregister failure scenario")
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if !eng.IsRunning() {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if eng.IsRunning() {
		t.Fatal("engine should be idle after register cleanup failure")
	}

	actionLogs := te.GetEventsByName(EventActionLog)
	var cleanupStartSequence int64
	var cleanupCompletedSequence int64
	var unregisterErrorSequence int64
	var foundUnregisterError bool
	var foundUnregister404 bool
	for _, e := range actionLogs {
		message, _ := e.Data["message"].(string)
		switch message {
		case "Starting cleanup":
			cleanupStartSequence = eventTimestampMillis(t, e.Data["sequence"])
		case "Cleanup completed":
			cleanupCompletedSequence = eventTimestampMillis(t, e.Data["sequence"])
		case "Unregister failed for DN 4301: SIP/2.0 404 Not Found":
			if level, _ := e.Data["level"].(string); level == "error" {
				foundUnregisterError = true
				unregisterErrorSequence = eventTimestampMillis(t, e.Data["sequence"])
			}
		case "SIP received 404 Not Found":
			foundUnregister404 = true
		}
	}
	if cleanupStartSequence == 0 {
		t.Fatal("expected Starting cleanup action log")
	}
	if cleanupCompletedSequence <= cleanupStartSequence {
		t.Fatalf("expected Cleanup completed after Starting cleanup, got start=%d completed=%d", cleanupStartSequence, cleanupCompletedSequence)
	}
	if !foundUnregister404 {
		t.Fatal("expected unregister 404 SIP trace during cleanup")
	}
	if !foundUnregisterError {
		t.Fatal("expected unregister failure action log during cleanup")
	}
	if unregisterErrorSequence <= cleanupStartSequence || unregisterErrorSequence >= cleanupCompletedSequence {
		t.Fatalf("expected unregister failure log between cleanup start and completion, got start=%d error=%d completed=%d", cleanupStartSequence, unregisterErrorSequence, cleanupCompletedSequence)
	}
}

// TestIntegration_V1_0_Compatibility tests v1.0 scenario format backward compatibility
func TestIntegration_V1_0_Compatibility(t *testing.T) {
	eng, repo, te := newTestEngine(t, 16000)

	// v1.0 시나리오 포맷: codecs 필드 없음, 미디어 필드 없음
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": false
      }
    }
  ],
  "edges": []
}`

	// 시나리오 생성 및 저장
	scn, err := repo.CreateScenario(context.Background(), "default", "v1.0-compat")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}

	if err := repo.SaveScenario(context.Background(), scn.ID, flowJSON); err != nil {
		t.Fatalf("SaveScenario failed (v1.0 format should be accepted): %v", err)
	}

	// 시나리오 시작 (파싱 및 실행 검증)
	if err := startScenario(t, eng, repo, scn.ID); err != nil {
		t.Fatalf("StartScenario failed (v1.0 format should execute): %v", err)
	}

	// 검증: scenario:started 이벤트 발행됨
	if !waitForEvent(t, te, EventStarted, 2*time.Second) {
		t.Fatal("scenario:started event not emitted")
	}

	// 검증: scenario:completed 이벤트 발행됨 (단일 인스턴스이므로 즉시 완료)
	if !waitForEvent(t, te, EventCompleted, 3*time.Second) {
		t.Fatal("scenario:completed event not emitted")
	}

	// Cleanup
	eng.StopScenario()
}

// TestIntegration_V1_0_MakeCallAnswerRelease_Parse tests v1.0 MakeCall→Answer→Release parsing
func TestIntegration_V1_0_MakeCallAnswerRelease_Parse(t *testing.T) {
	// v1.0의 전형적인 2인 콜 시나리오 (codecs 없음)
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Caller",
        "dn": "100"
      }
    },
    {
      "id": "inst-b",
      "type": "sipInstance",
      "position": {"x": 400, "y": 100},
      "data": {
        "label": "Callee",
        "dn": "200"
      }
    },
    {
      "id": "cmd-make",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "MakeCall",
        "sipInstanceId": "inst-a",
        "targetUri": "sip:200@127.0.0.1"
      }
    },
    {
      "id": "evt-incoming",
      "type": "event",
      "position": {"x": 400, "y": 250},
      "data": {
        "event": "Incoming",
        "sipInstanceId": "inst-b"
      }
    },
    {
      "id": "cmd-answer",
      "type": "command",
      "position": {"x": 400, "y": 400},
      "data": {
        "command": "Answer",
        "sipInstanceId": "inst-b"
      }
    },
    {
      "id": "cmd-release",
      "type": "command",
      "position": {"x": 100, "y": 550},
      "data": {
        "command": "Release",
        "sipInstanceId": "inst-b"
      }
    }
  ],
  "edges": [
    {
      "id": "e1",
      "source": "inst-a",
      "target": "cmd-make",
      "sourceHandle": "success"
    },
    {
      "id": "e2",
      "source": "inst-b",
      "target": "evt-incoming",
      "sourceHandle": "success"
    },
    {
      "id": "e3",
      "source": "evt-incoming",
      "target": "cmd-answer",
      "sourceHandle": "success"
    },
    {
      "id": "e4",
      "source": "cmd-answer",
      "target": "cmd-release",
      "sourceHandle": "success"
    }
  ]
}`

	// ParseScenario로 파싱 검증
	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed for v1.0 format: %v", err)
	}

	// 검증: 인스턴스 2개 파싱됨
	if len(graph.Instances) != 2 {
		t.Errorf("expected 2 instances, got %d", len(graph.Instances))
	}

	// 검증: inst-a의 Codecs 필드는 기본값 []string{"PCMU", "PCMA"}
	instA, ok := graph.Instances["inst-a"]
	if !ok {
		t.Fatal("inst-a not found")
	}
	expectedCodecs := []string{"PCMU", "PCMA"}
	if len(instA.Config.Codecs) != len(expectedCodecs) {
		t.Errorf("inst-a: expected %d default codecs, got %d", len(expectedCodecs), len(instA.Config.Codecs))
	}

	// 검증: MakeCall 노드 파싱됨
	cmdMake := graph.Nodes["cmd-make"]
	if cmdMake == nil {
		t.Fatal("cmd-make not found")
	}
	if cmdMake.CommandName() != "MakeCall" {
		t.Errorf("expected command 'MakeCall', got '%s'", cmdMake.CommandName())
	}

	// 검증: Answer 노드 파싱됨
	cmdAnswer := graph.Nodes["cmd-answer"]
	if cmdAnswer == nil {
		t.Fatal("cmd-answer not found")
	}
	if cmdAnswer.CommandName() != "Answer" {
		t.Errorf("expected command 'Answer', got '%s'", cmdAnswer.CommandName())
	}

	// 검증: Release 노드 파싱됨
	cmdRelease := graph.Nodes["cmd-release"]
	if cmdRelease == nil {
		t.Fatal("cmd-release not found")
	}
	if cmdRelease.CommandName() != "Release" {
		t.Errorf("expected command 'Release', got '%s'", cmdRelease.CommandName())
	}

	// 검증: 엣지 체인 파싱됨 (Answer → Release)
	if cmdAnswer.SuccessNext == nil {
		t.Fatal("cmd-answer: expected SuccessNext, got nil")
	}
	if cmdAnswer.SuccessNext.ID != "cmd-release" {
		t.Errorf("cmd-answer: expected SuccessNext cmd-release, got %s", cmdAnswer.SuccessNext.ID)
	}
}
