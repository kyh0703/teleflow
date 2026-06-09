package diago

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/pkg/eventhandler"
)

// TestParseScenario_BasicTwoInstance tests 2-instance scenario with MakeCall + Incoming + Answer
func TestParseScenario_BasicTwoInstance(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true,
        "color": "#3b82f6"
      }
    },
    {
      "id": "inst-b",
      "type": "sipInstance",
      "position": {"x": 400, "y": 100},
      "data": {
        "label": "Instance B",
        "dn": "200",
        "register": true,
        "color": "#ef4444"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "MakeCall",
        "sipInstanceId": "inst-a",
        "targetUri": "sip:200@127.0.0.1:5062"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "position": {"x": 400, "y": 250},
      "data": {
        "event": "Incoming",
        "sipInstanceId": "inst-b"
      }
    },
    {
      "id": "cmd-2",
      "type": "command",
      "position": {"x": 400, "y": 400},
      "data": {
        "command": "Answer",
        "sipInstanceId": "inst-b"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    },
    {
      "id": "edge-2",
      "source": "inst-b",
      "target": "evt-1",
      "sourceHandle": "success"
    },
    {
      "id": "edge-3",
      "source": "evt-1",
      "target": "cmd-2",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	// 검증: 인스턴스 2개 파싱됨
	if len(graph.Instances) != 2 {
		t.Errorf("expected 2 instances, got %d", len(graph.Instances))
	}

	// 검증: inst-a의 StartNodes에 cmd-1 포함
	instA, ok := graph.Instances["inst-a"]
	if !ok {
		t.Fatal("inst-a not found in graph.Instances")
	}
	if len(instA.StartNodes) != 1 {
		t.Errorf("inst-a: expected 1 start node, got %d", len(instA.StartNodes))
	}
	if instA.StartNodes[0].ID != "cmd-1" {
		t.Errorf("inst-a: expected start node cmd-1, got %s", instA.StartNodes[0].ID)
	}

	// 검증: inst-b의 StartNodes에 evt-1 포함
	instB, ok := graph.Instances["inst-b"]
	if !ok {
		t.Fatal("inst-b not found in graph.Instances")
	}
	if len(instB.StartNodes) != 1 {
		t.Errorf("inst-b: expected 1 start node, got %d", len(instB.StartNodes))
	}
	if instB.StartNodes[0].ID != "evt-1" {
		t.Errorf("inst-b: expected start node evt-1, got %s", instB.StartNodes[0].ID)
	}

	// 검증: cmd-1의 SuccessNext 없음
	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found in graph.Nodes")
	}
	if cmd1.SuccessNext != nil {
		t.Errorf("cmd-1: expected no SuccessNext, got %s", cmd1.SuccessNext.ID)
	}

	// 검증: evt-1의 SuccessNext == cmd-2
	evt1 := graph.Nodes["evt-1"]
	if evt1 == nil {
		t.Fatal("evt-1 not found in graph.Nodes")
	}
	if evt1.SuccessNext == nil {
		t.Fatal("evt-1: expected SuccessNext, got nil")
	}
	if evt1.SuccessNext.ID != "cmd-2" {
		t.Errorf("evt-1: expected SuccessNext cmd-2, got %s", evt1.SuccessNext.ID)
	}

	// 검증: evt-1의 Timeout == 10초 (기본값)
	if nodeTimeout(evt1) != 10*time.Second {
		t.Errorf("evt-1: expected timeout 10s, got %v", nodeTimeout(evt1))
	}
}

func TestParseScenario_StartPool(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "pool-a",
      "type": "startPool",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Pool A",
        "startDn": "200010",
        "endDn": "200019",
        "register": true,
        "pbxHost": "100.100.108.141",
        "pbxPort": "5060",
        "pbxTransport": "UDP",
        "cps": 2,
        "maxCall": 10,
        "concurrencyCall": 3,
        "useCustomLocalEndpoint": true,
        "localIp": "100.100.108.141",
        "localPort": "8120"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "MakeCall",
        "number": "200010"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "pool-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	pool, ok := graph.Instances["pool-a"]
	if !ok {
		t.Fatal("pool-a not found in graph.Instances")
	}
	if pool.Pool == nil {
		t.Fatal("expected start pool config")
	}
	if pool.Pool.StartDN != "200010" || pool.Pool.EndDN != "200019" {
		t.Fatalf("unexpected pool range: %#v", pool.Pool)
	}
	if pool.Pool.CPS != 2 || pool.Pool.MaxCalls != 10 || pool.Pool.ConcurrencyCalls != 3 {
		t.Fatalf("unexpected pool rate config: %#v", pool.Pool)
	}
	if pool.Config.LocalIP != "100.100.108.141" || pool.Config.LocalPort != 8120 {
		t.Fatalf("unexpected local endpoint: %#v", pool.Config)
	}
	if len(pool.StartNodes) != 1 || pool.StartNodes[0].ID != "cmd-1" {
		t.Fatalf("expected cmd-1 start node, got %#v", pool.StartNodes)
	}
	if graph.Nodes["cmd-1"].InstanceID != "pool-a" {
		t.Fatalf("expected command to be assigned to pool-a, got %q", graph.Nodes["cmd-1"].InstanceID)
	}
}

func TestParseScenario_PhoneTrunkSplitTypes(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {"id": "phone-a", "type": "phone", "data": {"dn": "1000", "register": false}},
    {"id": "trunk-a", "type": "trunk", "data": {"label": "Inbound Trunk"}},
    {"id": "phone-pool", "type": "phonePool", "data": {"startDn": "2000", "endDn": "2001", "register": true, "cps": 1, "maxCall": 2, "concurrencyCall": 1}},
    {"id": "trunk-pool", "type": "trunkPool", "data": {"cps": 1, "maxCall": 2, "concurrencyCall": 1}},
    {"id": "evt-1", "type": "event", "data": {"event": "Incoming"}}
  ],
  "edges": [
    {"id": "edge-1", "source": "trunk-pool", "target": "evt-1"}
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	if graph.Instances["phone-a"].Config.Kind != "phone" || graph.Instances["phone-a"].Config.DN != "1000" {
		t.Fatalf("unexpected phone config: %#v", graph.Instances["phone-a"].Config)
	}
	if !graph.Instances["phone-a"].Config.Register {
		t.Fatal("phone must force registration even when saved data has register false")
	}
	if graph.Instances["trunk-a"].Config.Kind != "trunk" || graph.Instances["trunk-a"].Config.Register {
		t.Fatalf("unexpected trunk config: %#v", graph.Instances["trunk-a"].Config)
	}
	if graph.Instances["phone-pool"].Pool.Kind != "phonePool" || graph.Instances["phone-pool"].Pool.StartDN != "2000" {
		t.Fatalf("unexpected phone pool config: %#v", graph.Instances["phone-pool"].Pool)
	}
	if graph.Instances["trunk-pool"].Pool.Kind != "trunkPool" || graph.Instances["trunk-pool"].Pool.CPS != 1 {
		t.Fatalf("unexpected trunk pool config: %#v", graph.Instances["trunk-pool"].Pool)
	}
	if graph.Instances["trunk-pool"].Config.Register {
		t.Fatal("trunk pool must not enable range registration")
	}
}

func TestParseScenario_StartPoolRejectsInvalidRange(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": "200019",
        "endDn": "200010",
        "pbxHost": "127.0.0.1"
      }
    }
  ],
  "edges": []
}`

	if _, err := compiler.ParseScenario(flowJSON); err == nil {
		t.Fatal("expected invalid start pool range to fail")
	}
}

func TestParseScenario_StartPoolRejectsNonDigitRange(t *testing.T) {
	tests := []struct {
		name    string
		startDN string
		endDN   string
		want    string
	}{
		{name: "signed start", startDN: "-1", endDN: "10", want: "startDn must be numeric"},
		{name: "plus start", startDN: "+1", endDN: "10", want: "startDn must be numeric"},
		{name: "suffix start", startDN: "10abc", endDN: "20", want: "startDn must be numeric"},
		{name: "signed end", startDN: "1", endDN: "-10", want: "endDn must be numeric"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			flowJSON := fmt.Sprintf(`{
  "nodes": [
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": %q,
        "endDn": %q,
        "cps": 1,
        "maxCall": 1,
        "concurrencyCall": 1
      }
    }
  ],
  "edges": []
}`, tt.startDN, tt.endDN)

			_, err := compiler.ParseScenario(flowJSON)
			if err == nil {
				t.Fatal("expected non-digit Start Pool range to fail")
			}
			if !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("expected %q error, got %v", tt.want, err)
			}
		})
	}
}

func TestParseScenario_StartPoolRejectsTooLargeRange(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": "1",
        "endDn": "10001",
        "cps": 1,
        "maxCall": 1,
        "concurrencyCall": 1
      }
    }
  ],
  "edges": []
}`

	_, err := compiler.ParseScenario(flowJSON)
	if err == nil {
		t.Fatal("expected oversized start pool range to fail")
	}
	if !strings.Contains(err.Error(), "start pool range is too large") {
		t.Fatalf("expected range size error, got %v", err)
	}
}

func TestParseScenario_StartPoolRejectsOversizedPerformanceControls(t *testing.T) {
	tests := []struct {
		name    string
		maxCall int
		concur  int
		want    string
	}{
		{
			name:    "max call",
			maxCall: maxStartPoolCalls + 1,
			concur:  1,
			want:    "maxCall is too large",
		},
		{
			name:    "concurrency",
			maxCall: 1,
			concur:  maxStartPoolConcurrency + 1,
			want:    "concurrencyCall is too large",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			flowJSON := fmt.Sprintf(`{
  "nodes": [
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": "200010",
        "endDn": "200019",
        "cps": 1,
        "maxCall": %d,
        "concurrencyCall": %d
      }
    }
  ],
  "edges": []
}`, tt.maxCall, tt.concur)

			_, err := compiler.ParseScenario(flowJSON)
			if err == nil {
				t.Fatal("expected oversized performance control to fail")
			}
			if !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("expected %q error, got %v", tt.want, err)
			}
		})
	}
}

func TestParseScenario_StartPoolRejectsNonIntegerPerformanceControls(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": "200010",
        "endDn": "200019",
        "cps": 1.5,
        "maxCall": 1,
        "concurrencyCall": 1
      }
    }
  ],
  "edges": []
}`

	_, err := compiler.ParseScenario(flowJSON)
	if err == nil {
		t.Fatal("expected non-integer Start Pool control to fail")
	}
	if !strings.Contains(err.Error(), "cps must be an integer") {
		t.Fatalf("expected strict cps integer error, got %v", err)
	}
}

func TestParseScenario_RejectsInvalidCustomLocalPort(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": "200010",
        "endDn": "200019",
        "cps": 1,
        "maxCall": 1,
        "concurrencyCall": 1,
        "useCustomLocalEndpoint": true,
        "localIp": "100.100.108.141",
        "localPort": "invalid"
      }
    }
  ],
  "edges": []
}`

	_, err := compiler.ParseScenario(flowJSON)
	if err == nil {
		t.Fatal("expected invalid localPort to fail")
	}
	if !strings.Contains(err.Error(), "localPort must be an integer") {
		t.Fatalf("expected strict localPort error, got %v", err)
	}
}

func TestParseScenario_TreatsBlankCustomLocalPortAsAutomatic(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "sip-a",
      "type": "sipInstance",
      "data": {
        "label": "Caller",
        "dn": "200010",
        "register": false,
        "pbxHost": "100.100.108.141",
        "pbxPort": "5060",
        "pbxTransport": "UDP",
        "useCustomLocalEndpoint": true,
        "localPort": ""
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected blank custom local port to fall back to auto, got %v", err)
	}
	if graph.Instances["sip-a"].Config.UseCustomLocalEndpoint {
		t.Fatal("expected custom local endpoint to be disabled")
	}
}

func TestParseScenario_StartPoolRejectsOverlappingDN(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "start-a",
      "type": "sipInstance",
      "data": {
        "dn": "200012"
      }
    },
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": "200010",
        "endDn": "200019",
        "cps": 1,
        "maxCall": 1,
        "concurrencyCall": 1
      }
    }
  ],
  "edges": []
}`

	_, err := compiler.ParseScenario(flowJSON)
	if err == nil {
		t.Fatal("expected overlapping start pool DN to fail")
	}
	if !strings.Contains(err.Error(), `duplicate DN "200012"`) {
		t.Fatalf("expected duplicate DN error, got %v", err)
	}
}

func TestParseScenario_StartPoolPreservesUnequalWidthStartDNForOverlap(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "start-a",
      "type": "sipInstance",
      "data": {
        "dn": "9"
      }
    },
    {
      "id": "pool-a",
      "type": "startPool",
      "data": {
        "startDn": "9",
        "endDn": "10",
        "cps": 1,
        "maxCall": 1,
        "concurrencyCall": 1
      }
    }
  ],
  "edges": []
}`

	_, err := compiler.ParseScenario(flowJSON)
	if err == nil {
		t.Fatal("expected overlapping unequal-width Start Pool DN to fail")
	}
	if !strings.Contains(err.Error(), `duplicate DN "9"`) {
		t.Fatalf("expected duplicate DN 9 error, got %v", err)
	}
}

func TestExecuteStartPoolCancelsOnFirstWorkerError(t *testing.T) {
	emitter := &TestEventEmitter{}
	eng := NewEngine()
	eng.SetEventEmitter(emitter)
	eng.executor = NewExecutor(eng, eng.im)

	chain := &InstanceChain{
		Pool: &StartPoolConfig{
			StartDN:          "200010",
			EndDN:            "200010",
			CPS:              1000,
			MaxCalls:         5,
			ConcurrencyCalls: 1,
		},
		StartNodes: []*GraphNode{
			{
				ID:      "bad-command",
				Type:    "command",
				Command: "Unknown",
				Data:    map[string]interface{}{"command": "Unknown"},
			},
		},
	}

	err := eng.executeStartPool(context.Background(), "pool-a", chain)
	if err == nil {
		t.Fatal("expected Start Pool worker error")
	}
	if !strings.Contains(err.Error(), "unknown command") {
		t.Fatalf("expected unknown command error, got %v", err)
	}

	attempts := 0
	for _, event := range emitter.GetEventsByName(EventActionLog) {
		message, _ := event.Data["message"].(string)
		if strings.HasPrefix(message, "Start Pool call ") {
			attempts++
		}
	}
	if attempts != 1 {
		t.Fatalf("expected first error to stop scheduling after 1 attempt, got %d", attempts)
	}
}

func TestWaitForPoolCallSlotReleasedBlocksUntilDialogDeleted(t *testing.T) {
	eng := NewEngine()
	eng.executor = NewExecutor(eng, eng.im)

	const instanceID = "pool-a"
	const callID = "pool-a-call-1"
	eng.executor.sessions.StoreDialog(instanceID, callID, newFakeTransferDialogWithCallID("sip-pool-active"))

	done := make(chan error, 1)
	go func() {
		done <- eng.waitForPoolCallSlotReleased(context.Background(), instanceID, callID)
	}()

	select {
	case err := <-done:
		t.Fatalf("expected active call slot to remain held, got %v", err)
	case <-time.After(50 * time.Millisecond):
	}

	eng.executor.sessions.DeleteDialog(instanceID, callID)

	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("expected released slot without error, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("expected call slot release after dialog deletion")
	}
}

func TestClonePoolChainInjectsSourceDNAndUniqueCallID(t *testing.T) {
	release := &GraphNode{
		ID:   "release",
		Type: "command",
		CommandSpec: &CommandSpec{
			Name:   SIPCommandRelease,
			CallID: "call-1",
		},
	}
	makeCall := &GraphNode{
		ID:   "make-call",
		Type: "command",
		CommandSpec: &CommandSpec{
			Name:   SIPCommandMakeCall,
			CallID: "call-1",
			MakeCall: &MakeCallCommand{
				Number: "200010",
			},
		},
		SuccessNext: release,
	}

	cloned := clonePoolChain(makeCall, "200011", "pool-a-call-2")
	if cloned == makeCall {
		t.Fatal("expected cloned root")
	}
	if nodeCallID(cloned) != "pool-a-call-2" {
		t.Fatalf("expected unique call id, got %q", nodeCallID(cloned))
	}
	if makeCallSourceDN(cloned, "") != "200011" {
		t.Fatalf("expected sourceDn on root clone, got %q", makeCallSourceDN(cloned, ""))
	}
	if cloned.SuccessNext == nil || cloned.SuccessNext == release {
		t.Fatal("expected cloned success node")
	}
	if nodeCallID(cloned.SuccessNext) != "pool-a-call-2" {
		t.Fatalf("expected unique call id on success node, got %q", nodeCallID(cloned.SuccessNext))
	}
	if makeCallSourceDN(cloned.SuccessNext, "") != "" {
		t.Fatalf("expected no sourceDn on non-MakeCall success clone, got %q", makeCallSourceDN(cloned.SuccessNext, ""))
	}
}

// TestParseScenario_FailureBranch tests failure branch handling
func TestParseScenario_FailureBranch(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "MakeCall",
        "sipInstanceId": "inst-a",
        "targetUri": "sip:200@127.0.0.1:5062"
      }
    },
    {
      "id": "cmd-success",
      "type": "command",
      "position": {"x": 100, "y": 400},
      "data": {
        "command": "Release",
        "sipInstanceId": "inst-a"
      }
    },
    {
      "id": "cmd-failure",
      "type": "command",
      "position": {"x": 300, "y": 400},
      "data": {
        "command": "Release",
        "sipInstanceId": "inst-a"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    },
    {
      "id": "edge-success",
      "source": "cmd-1",
      "target": "cmd-success",
      "sourceHandle": "success",
      "data": {"branchType": "success"}
    },
    {
      "id": "edge-failure",
      "source": "cmd-1",
      "target": "cmd-failure",
      "sourceHandle": "failure",
      "data": {"branchType": "failure"}
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	// 검증: SuccessNext 설정됨
	if cmd1.SuccessNext == nil {
		t.Fatal("cmd-1: expected SuccessNext, got nil")
	}
	if cmd1.SuccessNext.ID != "cmd-success" {
		t.Errorf("cmd-1: expected SuccessNext cmd-success, got %s", cmd1.SuccessNext.ID)
	}

	// 검증: FailureNext 설정됨
	if cmd1.FailureNext == nil {
		t.Fatal("cmd-1: expected FailureNext, got nil")
	}
	if cmd1.FailureNext.ID != "cmd-failure" {
		t.Errorf("cmd-1: expected FailureNext cmd-failure, got %s", cmd1.FailureNext.ID)
	}
}

// TestParseScenario_CustomTimeout tests custom timeout configuration
func TestParseScenario_CustomTimeout(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "position": {"x": 100, "y": 250},
      "data": {
        "event": "Incoming",
        "sipInstanceId": "inst-a",
        "timeout": 5000
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	evt1 := graph.Nodes["evt-1"]
	if evt1 == nil {
		t.Fatal("evt-1 not found")
	}

	// 검증: Timeout == 5초
	if nodeTimeout(evt1) != 5*time.Second {
		t.Errorf("evt-1: expected timeout 5s, got %v", nodeTimeout(evt1))
	}
}

// TestParseScenario_EmptyFlowData tests empty JSON input
func TestParseScenario_EmptyFlowData(t *testing.T) {
	flowJSON := `{}`

	_, err := compiler.ParseScenario(flowJSON)
	if err == nil {
		t.Fatal("expected error for empty flowData, got nil")
	}

	// 검증: 에러 메시지에 "no sipInstance" 포함
	expectedMsg := "no sipInstance"
	if err.Error()[:len(expectedMsg)] != expectedMsg {
		t.Errorf("expected error message starting with '%s', got '%s'", expectedMsg, err.Error())
	}
}

// TestParseScenario_MissingInstanceId infers sipInstanceId from direct SIP Instance parent
func TestParseScenario_MissingInstanceId(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "MakeCall",
        "targetUri": "sip:200@127.0.0.1:5062"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected sipInstanceId inference, got error: %v", err)
	}

	cmd, exists := graph.Nodes["cmd-1"]
	if !exists {
		t.Fatal("expected command node cmd-1 to exist")
	}

	if cmd.InstanceID != "inst-a" {
		t.Fatalf("expected inferred instanceID inst-a, got %q", cmd.InstanceID)
	}
}

func TestParseScenario_PropagatesInstanceIDThroughChain(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "data": {
        "event": "Incoming",
        "number": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "data": {
        "command": "Answer"
      }
    },
    {
      "id": "cmd-2",
      "type": "command",
      "data": {
        "command": "PlayAudio",
        "filePath": "/tmp/hello.wav"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "evt-1",
      "sourceHandle": "success"
    },
    {
      "id": "edge-2",
      "source": "evt-1",
      "target": "cmd-1",
      "sourceHandle": "success"
    },
    {
      "id": "edge-3",
      "source": "cmd-1",
      "target": "cmd-2",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected instance propagation across chain, got error: %v", err)
	}

	for _, nodeID := range []string{"evt-1", "cmd-1", "cmd-2"} {
		node := graph.Nodes[nodeID]
		if node == nil {
			t.Fatalf("expected node %s to exist", nodeID)
		}
		if node.InstanceID != "inst-a" {
			t.Fatalf("expected %s instanceID inst-a, got %q", nodeID, node.InstanceID)
		}
	}
}

func TestParseScenario_DoesNotBindIncomingNumberToSipInstanceDN(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "data": {
        "event": "Incoming",
        "number": "4605"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected incoming number to remain a filter value, got error: %v", err)
	}

	node := graph.Nodes["evt-1"]
	if node == nil {
		t.Fatal("expected evt-1 node to exist")
	}
	if node.InstanceID != "inst-a" {
		t.Fatalf("expected evt-1 instanceID inst-a, got %q", node.InstanceID)
	}
	if incomingNumber(node) != "4605" {
		t.Fatalf("expected incoming filter number 4605, got %q", incomingNumber(node))
	}
}

func TestParseScenario_PreservesExplicitIncomingMatchModeInNodeData(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "data": {
        "event": "Incoming",
        "matchMode": "any_caller",
        "number": "4605"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected incoming matchMode to parse, got error: %v", err)
	}

	node := graph.Nodes["evt-1"]
	if node == nil {
		t.Fatal("expected evt-1 node to exist")
	}
	if got := incomingMatchMode(node); got != incomingMatchModeAnyCaller {
		t.Fatalf("expected incoming matchMode %q in event spec, got %q", incomingMatchModeAnyCaller, got)
	}
	if incomingNumber(node) != "4605" {
		t.Fatalf("expected incoming number 4605, got %q", incomingNumber(node))
	}
}

func TestParseScenario_AllowsIncomingWithoutNumberForAnyCallerMode(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "data": {
        "event": "Incoming",
        "matchMode": "any_caller"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected any-caller incoming node to parse, got error: %v", err)
	}

	node := graph.Nodes["evt-1"]
	if node == nil {
		t.Fatal("expected evt-1 node to exist")
	}
	if got := incomingMatchMode(node); got != incomingMatchModeAnyCaller {
		t.Fatalf("expected incoming matchMode %q in event spec, got %q", incomingMatchModeAnyCaller, got)
	}
	if incomingNumber(node) != "" {
		t.Fatalf("expected empty incoming number, got %q", incomingNumber(node))
	}
}

func TestParseScenario_DefaultsTrunkIncomingNumberFromANI(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "trunk-a",
      "type": "trunk",
      "data": {
        "label": "Inbound Trunk",
        "ani": "07012345678",
        "register": false
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "data": {
        "event": "Incoming"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "trunk-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected trunk incoming ANI to parse, got error: %v", err)
	}

	trunk := graph.Instances["trunk-a"]
	if trunk == nil {
		t.Fatal("expected trunk-a instance to exist")
	}
	if trunk.Config.ANI != "07012345678" {
		t.Fatalf("expected trunk ANI 07012345678, got %q", trunk.Config.ANI)
	}
	if trunk.Config.Register {
		t.Fatal("trunk must remain non-registering")
	}

	node := graph.Nodes["evt-1"]
	if node == nil {
		t.Fatal("expected evt-1 node to exist")
	}
	if node.InstanceID != "trunk-a" {
		t.Fatalf("expected evt-1 instanceID trunk-a, got %q", node.InstanceID)
	}
	if incomingNumber(node) != "07012345678" {
		t.Fatalf("expected incoming number from trunk ANI, got %q", incomingNumber(node))
	}
}

func TestParseScenario_PreservesExplicitIncomingNumberOverTrunkANI(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "trunk-a",
      "type": "trunk",
      "data": {
        "label": "Inbound Trunk",
        "ani": "07012345678",
        "register": false
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "data": {
        "event": "Incoming",
        "number": "0212345678"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "trunk-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("expected explicit incoming number to parse, got error: %v", err)
	}

	node := graph.Nodes["evt-1"]
	if node == nil {
		t.Fatal("expected evt-1 node to exist")
	}
	if incomingNumber(node) != "0212345678" {
		t.Fatalf("expected explicit incoming number to win over trunk ANI, got %q", incomingNumber(node))
	}
}

func TestParseScenario_RejectsCrossInstanceMerge(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "inst-b",
      "type": "sipInstance",
      "data": {
        "label": "Instance B",
        "dn": "200"
      }
    },
    {
      "id": "cmd-a",
      "type": "command",
      "data": {
        "command": "Answer"
      }
    },
    {
      "id": "cmd-b",
      "type": "command",
      "data": {
        "command": "Release"
      }
    },
    {
      "id": "cmd-shared",
      "type": "command",
      "data": {
        "command": "PlayAudio",
        "filePath": "/tmp/hello.wav"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-a",
      "sourceHandle": "success"
    },
    {
      "id": "edge-2",
      "source": "inst-b",
      "target": "cmd-b",
      "sourceHandle": "success"
    },
    {
      "id": "edge-3",
      "source": "cmd-a",
      "target": "cmd-shared",
      "sourceHandle": "success"
    },
    {
      "id": "edge-4",
      "source": "cmd-b",
      "target": "cmd-shared",
      "sourceHandle": "success"
    }
  ]
}`

	_, err := compiler.ParseScenario(flowJSON)
	if err == nil {
		t.Fatal("expected cross-instance merge to fail")
	}

	if err.Error() != "node cmd-shared belongs to multiple sip instances (inst-a, inst-b)" &&
		err.Error() != "node cmd-shared belongs to multiple sip instances (inst-b, inst-a)" {
		t.Fatalf("unexpected error: %v", err)
	}
}

// TestParseScenario_CodecsField tests codecs field parsing
func TestParseScenario_CodecsField(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true,
        "codecs": ["PCMA", "PCMU"]
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	instA, ok := graph.Instances["inst-a"]
	if !ok {
		t.Fatal("inst-a not found")
	}

	// 검증: Codecs 필드가 순서대로 파싱됨
	expectedCodecs := []string{"PCMA", "PCMU"}
	if len(instA.Config.Codecs) != len(expectedCodecs) {
		t.Errorf("expected %d codecs, got %d", len(expectedCodecs), len(instA.Config.Codecs))
	}
	for i, codec := range expectedCodecs {
		if instA.Config.Codecs[i] != codec {
			t.Errorf("codec[%d]: expected %s, got %s", i, codec, instA.Config.Codecs[i])
		}
	}
}

// TestParseScenario_CodecsDefault tests default codecs when field is missing
func TestParseScenario_CodecsDefault(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	instA, ok := graph.Instances["inst-a"]
	if !ok {
		t.Fatal("inst-a not found")
	}

	// 검증: 기본값 ["PCMU", "PCMA"] 적용
	expectedCodecs := []string{"PCMU", "PCMA"}
	if len(instA.Config.Codecs) != len(expectedCodecs) {
		t.Errorf("expected %d codecs, got %d", len(expectedCodecs), len(instA.Config.Codecs))
	}
	for i, codec := range expectedCodecs {
		if instA.Config.Codecs[i] != codec {
			t.Errorf("codec[%d]: expected %s, got %s", i, codec, instA.Config.Codecs[i])
		}
	}
}

// TestParseScenario_CodecsEmpty tests empty codecs array fallback to default
func TestParseScenario_CodecsEmpty(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true,
        "codecs": []
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	instA, ok := graph.Instances["inst-a"]
	if !ok {
		t.Fatal("inst-a not found")
	}

	// 검증: 빈 배열일 때 기본값 ["PCMU", "PCMA"]로 폴백
	expectedCodecs := []string{"PCMU", "PCMA"}
	if len(instA.Config.Codecs) != len(expectedCodecs) {
		t.Errorf("expected %d codecs, got %d", len(expectedCodecs), len(instA.Config.Codecs))
	}
	for i, codec := range expectedCodecs {
		if instA.Config.Codecs[i] != codec {
			t.Errorf("codec[%d]: expected %s, got %s", i, codec, instA.Config.Codecs[i])
		}
	}
}

// TestParseScenario_CodecsInvalid tests that invalid codec names are preserved during parsing
func TestParseScenario_CodecsInvalid(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100",
        "register": true,
        "codecs": ["INVALID", "PCMU"]
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	instA, ok := graph.Instances["inst-a"]
	if !ok {
		t.Fatal("inst-a not found")
	}

	// 검증: 잘못된 코덱 이름도 파싱 단계에서는 원본 보존 (필터링은 stringToCodecs에서)
	expectedCodecs := []string{"INVALID", "PCMU"}
	if len(instA.Config.Codecs) != len(expectedCodecs) {
		t.Errorf("expected %d codecs, got %d", len(expectedCodecs), len(instA.Config.Codecs))
	}
	for i, codec := range expectedCodecs {
		if instA.Config.Codecs[i] != codec {
			t.Errorf("codec[%d]: expected %s, got %s", i, codec, instA.Config.Codecs[i])
		}
	}
}

// TestParseScenario_PlayAudioFields tests PlayAudio command field parsing
func TestParseScenario_PlayAudioFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "PlayAudio",
        "sipInstanceId": "inst-a",
        "filePath": "/path/to/audio.wav"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	// 검증: Command == "PlayAudio"
	if cmd1.CommandName() != "PlayAudio" {
		t.Errorf("expected command 'PlayAudio', got '%s'", cmd1.CommandName())
	}

	// 검증: FilePath 파싱됨
	if nodeFilePath(cmd1) != "/path/to/audio.wav" {
		t.Errorf("expected filePath '/path/to/audio.wav', got '%s'", nodeFilePath(cmd1))
	}
}

func TestParseScenario_RejectFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "Reject",
        "sipInstanceId": "inst-a",
        "responseCode": 486
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}
	if cmd1.CommandName() != "Reject" {
		t.Fatalf("expected command Reject, got %q", cmd1.CommandName())
	}
	if nodeResponseCode(cmd1) != 486 {
		t.Fatalf("expected responseCode 486, got %d", nodeResponseCode(cmd1))
	}
}

func TestParseScenario_RingingFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "Ringing",
        "sipInstanceId": "inst-a",
        "filePath": "/path/to/ringback.wav"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}
	if cmd1.CommandName() != "Ringing" {
		t.Fatalf("expected command Ringing, got %q", cmd1.CommandName())
	}
	if nodeFilePath(cmd1) != "" {
		t.Fatalf("expected Ringing to ignore filePath, got %q", nodeFilePath(cmd1))
	}
}

func TestParseScenario_LegacyRespondAliasNormalizesToReject(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "Respond",
        "sipInstanceId": "inst-a",
        "responseCode": 486
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}
	if cmd1.CommandName() != "Reject" {
		t.Fatalf("expected legacy Respond to normalize to Reject, got %q", cmd1.CommandName())
	}
}

func TestParseScenario_LegacyRingingEventAliasNormalizesToAlerted(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "position": {"x": 100, "y": 250},
      "data": {
        "event": "RINGING",
        "sipInstanceId": "inst-a"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	evt1 := graph.Nodes["evt-1"]
	if evt1 == nil {
		t.Fatal("evt-1 not found")
	}
	if evt1.EventName() != string(eventhandler.SIPEventAlerted) {
		t.Fatalf("expected legacy RINGING to normalize to %q, got %q", eventhandler.SIPEventAlerted, evt1.EventName())
	}
}

// TestParseScenario_SendDTMFFields tests SendDTMF command field parsing
func TestParseScenario_SendDTMFFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "SendDTMF",
        "sipInstanceId": "inst-a",
        "digits": "123*#",
        "intervalMs": 200
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	// 검증: Command == "SendDTMF"
	if cmd1.CommandName() != "SendDTMF" {
		t.Errorf("expected command 'SendDTMF', got '%s'", cmd1.CommandName())
	}

	// 검증: Digits 파싱됨
	if sendDTMFDigits(cmd1) != "123*#" {
		t.Errorf("expected digits '123*#', got '%s'", sendDTMFDigits(cmd1))
	}

	// 검증: IntervalMs 파싱됨
	if sendDTMFInterval(cmd1) != 200*time.Millisecond {
		t.Errorf("expected intervalMs 200, got %v", sendDTMFInterval(cmd1))
	}
}

// TestParseScenario_SendDTMFDefaults tests SendDTMF default intervalMs
func TestParseScenario_SendDTMFDefaults(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "SendDTMF",
        "sipInstanceId": "inst-a",
        "digits": "1"
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	// 검증: IntervalMs 기본값 100
	if sendDTMFInterval(cmd1) != 100*time.Millisecond {
		t.Errorf("expected default intervalMs 100, got %v", sendDTMFInterval(cmd1))
	}
}

// TestParseScenario_DTMFReceivedFields tests DtmfReceived event field parsing
func TestParseScenario_DTMFReceivedFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "position": {"x": 100, "y": 250},
      "data": {
        "event": "DtmfReceived",
        "sipInstanceId": "inst-a",
        "expectedDigit": "5"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "evt-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	evt1 := graph.Nodes["evt-1"]
	if evt1 == nil {
		t.Fatal("evt-1 not found")
	}

	// 검증: Event == "DtmfReceived"
	if evt1.EventName() != "DtmfReceived" {
		t.Errorf("expected event 'DtmfReceived', got '%s'", evt1.EventName())
	}

	// 검증: ExpectedDigit 파싱됨
	if expectedDTMFDigit(evt1) != "5" {
		t.Errorf("expected expectedDigit '5', got '%s'", expectedDTMFDigit(evt1))
	}
}

// TestParseScenario_DTMFReceivedNoExpectedDigit tests DtmfReceived without expectedDigit
func TestParseScenario_DTMFReceivedNoExpectedDigit(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "evt-1",
      "type": "event",
      "position": {"x": 100, "y": 250},
      "data": {
        "event": "DtmfReceived",
        "sipInstanceId": "inst-a"
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	evt1 := graph.Nodes["evt-1"]
	if evt1 == nil {
		t.Fatal("evt-1 not found")
	}

	// 검증: ExpectedDigit는 빈 문자열 (기본값)
	if expectedDTMFDigit(evt1) != "" {
		t.Errorf("expected empty expectedDigit, got '%s'", expectedDTMFDigit(evt1))
	}
}

// TestParseScenario_BlindTransferFields tests BlindTransfer command field parsing
func TestParseScenario_BlindTransferFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "BlindTransfer",
        "sipInstanceId": "inst-a",
        "callId": "primary",
        "number": "4300_1",
        "targetUser": "carol",
        "targetHost": "192.168.1.100:5060"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	// 검증: Command == "BlindTransfer"
	if cmd1.CommandName() != "BlindTransfer" {
		t.Errorf("expected command 'BlindTransfer', got '%s'", cmd1.CommandName())
	}

	if blindTransferNumber(cmd1) != "4300_1" {
		t.Errorf("expected number '4300_1', got '%s'", blindTransferNumber(cmd1))
	}

	// 검증: TargetUser 파싱됨
	if blindTransferTargetUser(cmd1) != "carol" {
		t.Errorf("expected targetUser 'carol', got '%s'", blindTransferTargetUser(cmd1))
	}

	// 검증: TargetHost 파싱됨
	if blindTransferTargetHost(cmd1) != "192.168.1.100:5060" {
		t.Errorf("expected targetHost '192.168.1.100:5060', got '%s'", blindTransferTargetHost(cmd1))
	}
	if nodeCallID(cmd1) != "primary" {
		t.Errorf("expected callID 'primary', got '%s'", nodeCallID(cmd1))
	}
}

func TestParseScenario_MakeCallNumberFirstWithLegacyFallback(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "data": {
        "command": "MakeCall",
        "sipInstanceId": "inst-a",
        "number": "4300_1",
        "targetUri": "sip:200@127.0.0.1:5062"
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd := graph.Nodes["cmd-1"]
	if cmd == nil {
		t.Fatal("cmd-1 not found")
	}
	if makeCallNumber(cmd) != "4300_1" {
		t.Fatalf("expected number 4300_1, got %q", makeCallNumber(cmd))
	}
	if makeCallTargetURI(cmd) != "sip:200@127.0.0.1:5062" {
		t.Fatalf("expected legacy targetUri fallback preserved, got %q", makeCallTargetURI(cmd))
	}
}

func TestParseScenario_MuteTransferFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "MuteTransfer",
        "sipInstanceId": "inst-a",
        "callId": "primary",
        "primaryCallId": "primary",
        "consultCallId": "consult"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	if cmd1.CommandName() != "MuteTransfer" {
		t.Errorf("expected command 'MuteTransfer', got '%s'", cmd1.CommandName())
	}
	if nodeCallID(cmd1) != "primary" {
		t.Errorf("expected callID 'primary', got '%s'", nodeCallID(cmd1))
	}
	if mutePrimaryCallID(cmd1) != "primary" {
		t.Errorf("expected primaryCallID 'primary', got '%s'", mutePrimaryCallID(cmd1))
	}
	if muteConsultCallID(cmd1) != "consult" {
		t.Errorf("expected consultCallID 'consult', got '%s'", muteConsultCallID(cmd1))
	}
}

// TestParseScenario_HoldFields tests Hold command field parsing (NF-01)
func TestParseScenario_HoldFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "Hold",
        "sipInstanceId": "inst-a"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	// 검증: Command == "Hold"
	if cmd1.CommandName() != "Hold" {
		t.Errorf("expected command 'Hold', got '%s'", cmd1.CommandName())
	}

	// 검증: TargetUser는 빈 문자열 (Hold는 target 파라미터 없음)
	if blindTransferTargetUser(cmd1) != "" {
		t.Errorf("expected empty targetUser for Hold, got '%s'", blindTransferTargetUser(cmd1))
	}

	// 검증: TargetHost는 빈 문자열 (Hold는 target 파라미터 없음)
	if blindTransferTargetHost(cmd1) != "" {
		t.Errorf("expected empty targetHost for Hold, got '%s'", blindTransferTargetHost(cmd1))
	}
}

// TestParseScenario_RetrieveFields tests Retrieve command field parsing (NF-01)
func TestParseScenario_RetrieveFields(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-1",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "Retrieve",
        "sipInstanceId": "inst-a"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-1",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	cmd1 := graph.Nodes["cmd-1"]
	if cmd1 == nil {
		t.Fatal("cmd-1 not found")
	}

	// 검증: Command == "Retrieve"
	if cmd1.CommandName() != "Retrieve" {
		t.Errorf("expected command 'Retrieve', got '%s'", cmd1.CommandName())
	}

	// 검증: TargetUser는 빈 문자열 (Retrieve는 target 파라미터 없음)
	if blindTransferTargetUser(cmd1) != "" {
		t.Errorf("expected empty targetUser for Retrieve, got '%s'", blindTransferTargetUser(cmd1))
	}
}

// TestParseScenario_V1_1_BackwardCompatibility tests that v1.1 scenario format
// parses successfully with v1.2 parser without breaking (NF-02)
func TestParseScenario_V1_1_BackwardCompatibility(t *testing.T) {
	// v1.1 시나리오 시뮬레이션: targetUser, targetHost, codecs 등 v1.2 신규 필드가 누락된 상태
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Instance A",
        "dn": "100"
      }
    },
    {
      "id": "inst-b",
      "type": "sipInstance",
      "position": {"x": 400, "y": 100},
      "data": {
        "label": "Instance B",
        "dn": "200"
      }
    },
    {
      "id": "cmd-makecall",
      "type": "command",
      "position": {"x": 100, "y": 250},
      "data": {
        "command": "MakeCall",
        "sipInstanceId": "inst-a",
        "targetUri": "sip:200@127.0.0.1:5062"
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
      "id": "cmd-playaudio",
      "type": "command",
      "position": {"x": 100, "y": 400},
      "data": {
        "command": "PlayAudio",
        "sipInstanceId": "inst-a",
        "filePath": "/audio/greeting.wav"
      }
    },
    {
      "id": "cmd-senddtmf",
      "type": "command",
      "position": {"x": 100, "y": 550},
      "data": {
        "command": "SendDTMF",
        "sipInstanceId": "inst-a",
        "digits": "9",
        "intervalMs": 150
      }
    },
    {
      "id": "evt-dtmf",
      "type": "event",
      "position": {"x": 400, "y": 550},
      "data": {
        "event": "DtmfReceived",
        "sipInstanceId": "inst-b",
        "expectedDigit": "9"
      }
    },
    {
      "id": "cmd-release",
      "type": "command",
      "position": {"x": 100, "y": 700},
      "data": {
        "command": "Release",
        "sipInstanceId": "inst-a"
      }
    },
    {
      "id": "evt-disconnected",
      "type": "event",
      "position": {"x": 400, "y": 700},
      "data": {
        "event": "Disconnected",
        "sipInstanceId": "inst-b"
      }
    }
  ],
  "edges": [
    {"id": "e1", "source": "inst-a", "target": "cmd-makecall", "sourceHandle": "success"},
    {"id": "e2", "source": "inst-b", "target": "evt-incoming", "sourceHandle": "success"},
    {"id": "e3", "source": "cmd-makecall", "target": "cmd-playaudio", "sourceHandle": "success"},
    {"id": "e4", "source": "evt-incoming", "target": "cmd-answer", "sourceHandle": "success"},
    {"id": "e5", "source": "cmd-playaudio", "target": "cmd-senddtmf", "sourceHandle": "success"},
    {"id": "e6", "source": "cmd-answer", "target": "evt-dtmf", "sourceHandle": "success"},
    {"id": "e7", "source": "cmd-senddtmf", "target": "cmd-release", "sourceHandle": "success"},
    {"id": "e8", "source": "evt-dtmf", "target": "evt-disconnected", "sourceHandle": "success"}
  ]
}`

	// 검증: v1.1 시나리오가 v1.2 파서에서 에러 없이 파싱됨
	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("v1.1 backward compatibility broken — ParseScenario failed: %v", err)
	}

	// 검증: 인스턴스 2개 존재
	if len(graph.Instances) != 2 {
		t.Errorf("expected 2 instances, got %d", len(graph.Instances))
	}

	// 검증: MakeCall의 TargetURI가 올바르게 파싱됨
	cmdMakeCall := graph.Nodes["cmd-makecall"]
	if cmdMakeCall == nil {
		t.Fatal("cmd-makecall not found")
	}
	if makeCallTargetURI(cmdMakeCall) != "sip:200@127.0.0.1:5062" {
		t.Errorf("expected targetUri 'sip:200@127.0.0.1:5062', got '%s'", makeCallTargetURI(cmdMakeCall))
	}

	// 검증: PlayAudio의 FilePath가 올바르게 파싱됨
	cmdPlayAudio := graph.Nodes["cmd-playaudio"]
	if cmdPlayAudio == nil {
		t.Fatal("cmd-playaudio not found")
	}
	if nodeFilePath(cmdPlayAudio) != "/audio/greeting.wav" {
		t.Errorf("expected filePath '/audio/greeting.wav', got '%s'", nodeFilePath(cmdPlayAudio))
	}

	// 검증: SendDTMF의 Digits, IntervalMs가 올바르게 파싱됨
	cmdSendDTMF := graph.Nodes["cmd-senddtmf"]
	if cmdSendDTMF == nil {
		t.Fatal("cmd-senddtmf not found")
	}
	if sendDTMFDigits(cmdSendDTMF) != "9" {
		t.Errorf("expected digits '9', got '%s'", sendDTMFDigits(cmdSendDTMF))
	}
	if sendDTMFInterval(cmdSendDTMF) != 150*time.Millisecond {
		t.Errorf("expected intervalMs 150, got %v", sendDTMFInterval(cmdSendDTMF))
	}

	// 검증: DtmfReceived의 ExpectedDigit가 올바르게 파싱됨
	evtDTMF := graph.Nodes["evt-dtmf"]
	if evtDTMF == nil {
		t.Fatal("evt-dtmf not found")
	}
	if expectedDTMFDigit(evtDTMF) != "9" {
		t.Errorf("expected expectedDigit '9', got '%s'", expectedDTMFDigit(evtDTMF))
	}

	// 검증: v1.2 신규 필드(TargetUser, TargetHost)는 빈 문자열 기본값 (getStringField 하위 호환성)
	if makeCallTargetUser(cmdMakeCall) != "" {
		t.Errorf("expected empty TargetUser for v1.1 MakeCall node, got '%s'", makeCallTargetUser(cmdMakeCall))
	}
	if makeCallTargetHost(cmdMakeCall) != "" {
		t.Errorf("expected empty TargetHost for v1.1 MakeCall node, got '%s'", makeCallTargetHost(cmdMakeCall))
	}
}

func TestParseScenario_DefaultCallID(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-makecall",
      "type": "command",
      "data": {
        "command": "MakeCall",
        "sipInstanceId": "inst-a",
        "targetUri": "sip:200@127.0.0.1:5062"
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	node := graph.Nodes["cmd-makecall"]
	if node == nil {
		t.Fatal("cmd-makecall not found")
	}
	if nodeCallID(node) != defaultCallID {
		t.Fatalf("expected default callID %q, got %q", defaultCallID, nodeCallID(node))
	}
}

func TestParseScenario_CustomCallID(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "A",
        "dn": "100"
      }
    },
    {
      "id": "evt-held",
      "type": "event",
      "data": {
        "event": "Held",
        "sipInstanceId": "inst-a",
        "callId": "primary"
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	node := graph.Nodes["evt-held"]
	if node == nil {
		t.Fatal("evt-held not found")
	}
	if nodeCallID(node) != "primary" {
		t.Fatalf("expected callID primary, got %q", nodeCallID(node))
	}
}

func TestParseScenario_InstanceNodeIDUsesInternalKey(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "A",
        "dn": "100"
      }
    },
    {
      "id": "cmd-makecall",
      "type": "command",
      "data": {
        "command": "MakeCall",
        "sipInstanceId": "inst-a",
        "targetUri": "200"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "inst-a",
      "target": "cmd-makecall",
      "sourceHandle": "success"
    }
  ]
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	inst, ok := graph.Instances["inst-a"]
	if !ok {
		t.Fatal("expected instance key inst-a in graph.Instances")
	}
	if len(inst.StartNodes) != 1 || inst.StartNodes[0].ID != "cmd-makecall" {
		t.Fatalf("expected cmd-makecall as start node for inst-a")
	}
	if graph.Nodes["cmd-makecall"].InstanceID != "inst-a" {
		t.Fatalf("expected command InstanceID to be inst-a, got %s", graph.Nodes["cmd-makecall"].InstanceID)
	}
}

func TestFilterRunnableFlowData_KeepsReachableChainsFromAllInstances(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": { "label": "A", "dn": "100" }
    },
    {
      "id": "inst-b",
      "type": "sipInstance",
      "data": { "label": "B", "dn": "200" }
    },
    {
      "id": "cmd-a",
      "type": "command",
      "data": { "command": "Answer" }
    },
    {
      "id": "cmd-b",
      "type": "command",
      "data": { "command": "Release" }
    },
    {
      "id": "cmd-orphan",
      "type": "command",
      "data": { "command": "PlayAudio", "filePath": "/tmp/a.wav" }
    }
  ],
  "edges": [
    { "id": "edge-a", "source": "inst-a", "target": "cmd-a", "sourceHandle": "success" },
    { "id": "edge-b", "source": "inst-b", "target": "cmd-b", "sourceHandle": "success" }
  ]
}`

	filteredFlow, err := compiler.FilterRunnableFlowData(flowJSON)
	if err != nil {
		t.Fatalf("FilterRunnableFlowData failed: %v", err)
	}

	graph, err := compiler.ParseScenario(filteredFlow)
	if err != nil {
		t.Fatalf("ParseScenario on filtered flow failed: %v", err)
	}

	if len(graph.Instances) != 2 {
		t.Fatalf("expected 2 instances after filtering, got %d", len(graph.Instances))
	}
	if _, ok := graph.Instances["inst-a"]; !ok {
		t.Fatal("expected inst-a to remain after filtering")
	}
	if _, ok := graph.Instances["inst-b"]; !ok {
		t.Fatal("expected inst-b to remain after filtering")
	}
	if _, ok := graph.Nodes["cmd-a"]; !ok {
		t.Fatal("expected cmd-a to remain after filtering")
	}
	if _, ok := graph.Nodes["cmd-b"]; !ok {
		t.Fatal("expected cmd-b to remain after filtering")
	}
	if _, ok := graph.Nodes["cmd-orphan"]; ok {
		t.Fatal("did not expect orphan node in filtered graph")
	}
}

func TestFilterRunnableFlowData_KeepsRegistrationOnlyInstances(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": { "label": "A", "dn": "100" }
    }
  ],
  "edges": []
}`

	filteredFlow, err := compiler.FilterRunnableFlowData(flowJSON)
	if err != nil {
		t.Fatalf("FilterRunnableFlowData failed: %v", err)
	}

	graph, err := compiler.ParseScenario(filteredFlow)
	if err != nil {
		t.Fatalf("ParseScenario on filtered flow failed: %v", err)
	}

	if len(graph.Instances) != 1 {
		t.Fatalf("expected 1 instance, got %d", len(graph.Instances))
	}
	if len(graph.Nodes) != 0 {
		t.Fatalf("expected no runnable nodes, got %d", len(graph.Nodes))
	}
}
