package engine

import (
	"encoding/json"
	"fmt"
	"slices"
	"time"

	"teleflow/internal/pkg/eventhandler"
)

// FlowData는 프론트엔드에서 저장하는 JSON 구조를 파싱하기 위한 타입
type FlowData struct {
	Nodes []FlowNode
	Edges []FlowEdge
}

// FlowNode는 JSON 노드 표현
type FlowNode struct {
	ID   string
	Type string
	Data map[string]interface{}
}

// FlowEdge는 JSON 엣지 표현
type FlowEdge struct {
	ID           string
	Source       string
	Target       string
	SourceHandle string
	Data         map[string]interface{}
}

// GraphNode는 실행 그래프 노드
type GraphNode struct {
	ID             string
	Type           string // command|event
	InstanceID     string
	CallID         string
	Command        string                 // MakeCall|Answer|Ringing|Reject|Release|PlayAudio|SendDTMF|Hold|Retrieve|BlindTransfer|MuteTransfer (command 노드 전용)
	Number         string                 // MakeCall / BlindTransfer number-first target
	ResponseCode   int                    // Reject response code
	TargetURI      string                 // MakeCall 대상 URI (command 노드 전용)
	FilePath       string                 // PlayAudio / Ringing WAV/raw PCM 파일 경로 (command 노드 전용)
	Digits         string                 // SendDTMF 전송할 DTMF digit 문자열 (command 노드 전용)
	IntervalMs     float64                // SendDTMF digit 간 전송 간격 ms (command 노드 전용)
	Event          string                 // Incoming|Disconnected|Alerted|Connected|Timeout|DtmfReceived|Held|Retrieved|Transferred (event 노드 전용)
	ExpectedDigit  string                 // DtmfReceived 대기할 특정 digit (event 노드 전용)
	IncomingNumber string                 // Incoming 대기 번호 (event 노드 전용)
	Timeout        time.Duration          // 타임아웃 (기본 10초)
	TransferTarget string                 // 레거시 (Phase 10 대비)
	TargetUser     string                 // BlindTransfer 대상 user 부분 (Phase 11)
	TargetHost     string                 // BlindTransfer 대상 host:port (Phase 11)
	PrimaryCallID  string                 // MuteTransfer 대상 primary dialog call ID
	ConsultCallID  string                 // MuteTransfer 대상 consult dialog call ID
	SuccessNext    *GraphNode             // 성공 분기 다음 노드
	FailureNext    *GraphNode             // 실패 분기 다음 노드
	Data           map[string]interface{} // 원본 노드 데이터 (executePlayAudio에서 필요)
}

// SipInstanceConfig는 SIP Instance 설정
type SipInstanceConfig struct {
	ID                      string
	Label                   string
	DN                      string
	Register                bool
	RegisterAuth            bool
	AuthID                  string
	AuthPassword            string
	Color                   string
	Codecs                  []string // ["PCMU", "PCMA"] — 사용자 선택 코덱 (우선순위 순서)
	PBXInstanceID           string
	PBXHost                 string
	PBXPort                 string
	PBXTransport            string
	RegisterIntervalSeconds int
}

// InstanceChain은 인스턴스별 실행 체인
type InstanceChain struct {
	Config     SipInstanceConfig
	StartNodes []*GraphNode // 인스턴스 노드에서 직접 연결된 시작 노드들
}

// ExecutionGraph는 전체 실행 그래프
type ExecutionGraph struct {
	Instances map[string]*InstanceChain // instanceID -> 체인
	Nodes     map[string]*GraphNode     // nodeID -> 노드
}

const defaultCallID = "call-1"

// ParseScenario는 FlowData JSON 문자열을 ExecutionGraph로 변환한다
func ParseScenario(flowData string) (*ExecutionGraph, error) {
	var flow FlowData
	if err := json.Unmarshal([]byte(flowData), &flow); err != nil {
		return nil, fmt.Errorf("failed to unmarshal flowData: %w", err)
	}

	graph := &ExecutionGraph{
		Instances: make(map[string]*InstanceChain),
		Nodes:     make(map[string]*GraphNode),
	}

	// 1. sipInstance 노드를 SipInstanceConfig로 변환
	nodeTypeMap := make(map[string]string) // nodeID -> type (sipInstance|command|event)
	dnToInstanceID := make(map[string]string)
	for _, node := range flow.Nodes {
		nodeTypeMap[node.ID] = node.Type

		if node.Type == "sipInstance" {
			config := SipInstanceConfig{
				ID:                      node.ID,
				Label:                   getStringField(node.Data, "label", ""),
				DN:                      getStringField(node.Data, "dn", ""),
				Register:                getBoolField(node.Data, "register", true),
				RegisterAuth:            getBoolField(node.Data, "registerAuth", false),
				AuthID:                  getStringField(node.Data, "authId", ""),
				AuthPassword:            getStringField(node.Data, "authPassword", ""),
				Color:                   getStringField(node.Data, "color", ""),
				Codecs:                  getStringArrayField(node.Data, "codecs", []string{"PCMU", "PCMA"}),
				PBXInstanceID:           getStringField(node.Data, "pbxInstanceId", getStringField(node.Data, "serverId", "")),
				PBXHost:                 getStringField(node.Data, "pbxHost", ""),
				PBXPort:                 getStringField(node.Data, "pbxPort", ""),
				PBXTransport:            getStringField(node.Data, "pbxTransport", "UDP"),
				RegisterIntervalSeconds: int(getFloatField(node.Data, "registerIntervalSeconds", 300)),
			}
			graph.Instances[node.ID] = &InstanceChain{
				Config:     config,
				StartNodes: []*GraphNode{},
			}
			if config.DN != "" {
				dnToInstanceID[config.DN] = node.ID
			}
		}
	}

	// 2. command/event 노드를 GraphNode로 변환
	for _, node := range flow.Nodes {
		if node.Type == "command" || node.Type == "event" {
			sipInstanceID := getStringField(node.Data, "sipInstanceId", "")
			incomingNumber := ""
			if node.Type == "event" && normalizeSIPEventAlias(getStringField(node.Data, "event", "")) == string(eventhandler.SIPEventIncoming) {
				incomingNumber = getStringField(node.Data, "number", "")
			}
			if sipInstanceID != "" {
				if _, exists := graph.Instances[sipInstanceID]; !exists {
					return nil, fmt.Errorf("node %s references unknown instance %s", node.ID, sipInstanceID)
				}
			}

			gnode := &GraphNode{
				ID:         node.ID,
				Type:       node.Type,
				InstanceID: sipInstanceID,
				CallID:     getStringField(node.Data, "callId", defaultCallID),
				Data:       node.Data, // 원본 데이터 저장
			}

			if node.Type == "command" {
				gnode.Command = normalizeSIPCommandAlias(getStringField(node.Data, "command", ""))
				if gnode.Command != "" && !slices.Contains(supportedCommands, gnode.Command) {
					return nil, fmt.Errorf("node %s uses unsupported command %s", node.ID, gnode.Command)
				}
				gnode.Number = getStringField(node.Data, "number", "")
				gnode.ResponseCode = int(getFloatField(node.Data, "responseCode", 0))
				gnode.TargetURI = getStringField(node.Data, "targetUri", "")
				gnode.FilePath = getStringField(node.Data, "filePath", "")
				gnode.Digits = getStringField(node.Data, "digits", "")
				gnode.IntervalMs = getFloatField(node.Data, "intervalMs", 100)
				gnode.TransferTarget = getStringField(node.Data, "transferTarget", "")
				gnode.TargetUser = getStringField(node.Data, "targetUser", "")
				gnode.TargetHost = getStringField(node.Data, "targetHost", "")
				gnode.PrimaryCallID = getStringField(node.Data, "primaryCallId", "")
				gnode.ConsultCallID = getStringField(node.Data, "consultCallId", "")
				timeoutMs := getFloatField(node.Data, "timeout", 10000)
				gnode.Timeout = time.Duration(timeoutMs) * time.Millisecond
			} else if node.Type == "event" {
				gnode.Event = normalizeSIPEventAlias(getStringField(node.Data, "event", ""))
				if gnode.Event != "" && !slices.Contains(supportedEvents, gnode.Event) {
					return nil, fmt.Errorf("node %s uses unsupported event %s", node.ID, gnode.Event)
				}
				gnode.ExpectedDigit = getStringField(node.Data, "expectedDigit", "")
				gnode.IncomingNumber = incomingNumber
				timeoutMs := getFloatField(node.Data, "timeout", 10000)
				gnode.Timeout = time.Duration(timeoutMs) * time.Millisecond
			}

			graph.Nodes[node.ID] = gnode
		}
	}

	// 3. 엣지를 순회하여 SuccessNext/FailureNext 설정 및 StartNodes 구축
	for _, edge := range flow.Edges {
		sourceType := nodeTypeMap[edge.Source]
		targetNode, targetExists := graph.Nodes[edge.Target]

		// failure 분기 판단
		isFailure := edge.SourceHandle == "failure"
		if !isFailure {
			// edge.Data의 branchType도 확인
			branchType := getStringField(edge.Data, "branchType", "")
			isFailure = branchType == "failure"
		}

		if sourceType == "sipInstance" {
			// sipInstance -> command/event: StartNodes에 추가
			if targetExists {
				instance := graph.Instances[edge.Source]
				instance.StartNodes = append(instance.StartNodes, targetNode)
				if targetNode.InstanceID == "" {
					targetNode.InstanceID = edge.Source
				}
			}
		} else if sourceType == "command" || sourceType == "event" {
			// command/event -> command/event: SuccessNext/FailureNext 설정
			sourceNode, sourceExists := graph.Nodes[edge.Source]
			if sourceExists && targetExists {
				if isFailure {
					sourceNode.FailureNext = targetNode
				} else {
					sourceNode.SuccessNext = targetNode
				}
			}
		}
	}

	if err := propagateInstanceIDs(graph); err != nil {
		return nil, err
	}

	// 4. 검증: 모든 command/event 노드는 최종적으로 인스턴스가 결정되어야 함
	for _, node := range graph.Nodes {
		if node.InstanceID == "" {
			return nil, fmt.Errorf("node %s is missing sipInstanceId", node.ID)
		}
		if _, exists := graph.Instances[node.InstanceID]; !exists {
			return nil, fmt.Errorf("node %s references unknown instance %s", node.ID, node.InstanceID)
		}
	}

	// 5. 검증: 인스턴스가 0개이면 에러
	if len(graph.Instances) == 0 {
		return nil, fmt.Errorf("no sipInstance nodes found")
	}

	return graph, nil
}

func FilterRunnableFlowData(flowData string) (string, error) {
	var flow FlowData
	if err := json.Unmarshal([]byte(flowData), &flow); err != nil {
		return "", fmt.Errorf("failed to unmarshal flowData: %w", err)
	}

	nodeByID := make(map[string]FlowNode, len(flow.Nodes))
	for _, node := range flow.Nodes {
		nodeByID[node.ID] = node
	}

	outgoingEdges := make(map[string][]FlowEdge)
	for _, edge := range flow.Edges {
		outgoingEdges[edge.Source] = append(outgoingEdges[edge.Source], edge)
	}

	includedNodeIDs := make(map[string]struct{})
	includedEdgeIDs := make(map[string]struct{})
	queue := make([]string, 0)

	for _, node := range flow.Nodes {
		if node.Type != "sipInstance" {
			continue
		}

		includedNodeIDs[node.ID] = struct{}{}
		queue = append(queue, node.ID)
	}

	for len(queue) > 0 {
		currentID := queue[0]
		queue = queue[1:]
		currentNode := nodeByID[currentID]

		for _, edge := range outgoingEdges[currentID] {
			targetNode, exists := nodeByID[edge.Target]
			if !exists {
				continue
			}

			allowTarget := false
			switch currentNode.Type {
			case "sipInstance":
				allowTarget = targetNode.Type == "command" || targetNode.Type == "event"
			case "command", "event":
				allowTarget = targetNode.Type == "command" || targetNode.Type == "event"
			}

			if !allowTarget {
				continue
			}

			includedEdgeIDs[edge.ID] = struct{}{}
			if _, seen := includedNodeIDs[targetNode.ID]; seen {
				continue
			}

			includedNodeIDs[targetNode.ID] = struct{}{}
			queue = append(queue, targetNode.ID)
		}
	}

	filtered := FlowData{
		Nodes: make([]FlowNode, 0, len(includedNodeIDs)),
		Edges: make([]FlowEdge, 0, len(includedEdgeIDs)),
	}

	for _, node := range flow.Nodes {
		if _, ok := includedNodeIDs[node.ID]; ok {
			filtered.Nodes = append(filtered.Nodes, node)
		}
	}

	for _, edge := range flow.Edges {
		if _, ok := includedEdgeIDs[edge.ID]; ok {
			filtered.Edges = append(filtered.Edges, edge)
		}
	}

	payload, err := json.Marshal(filtered)
	if err != nil {
		return "", fmt.Errorf("failed to marshal filtered flowData: %w", err)
	}

	return string(payload), nil
}

func propagateInstanceIDs(graph *ExecutionGraph) error {
	type queueItem struct {
		node       *GraphNode
		instanceID string
	}

	queue := make([]queueItem, 0)
	for instanceID, chain := range graph.Instances {
		for _, startNode := range chain.StartNodes {
			queue = append(queue, queueItem{
				node:       startNode,
				instanceID: instanceID,
			})
		}
	}

	for len(queue) > 0 {
		item := queue[0]
		queue = queue[1:]

		if item.node == nil {
			continue
		}

		if item.node.InstanceID != "" && item.node.InstanceID != item.instanceID {
			return fmt.Errorf(
				"node %s belongs to multiple sip instances (%s, %s)",
				item.node.ID,
				item.node.InstanceID,
				item.instanceID,
			)
		}

		if item.node.InstanceID == "" {
			item.node.InstanceID = item.instanceID
		}

		if item.node.SuccessNext != nil {
			queue = append(queue, queueItem{
				node:       item.node.SuccessNext,
				instanceID: item.instanceID,
			})
		}
		if item.node.FailureNext != nil {
			queue = append(queue, queueItem{
				node:       item.node.FailureNext,
				instanceID: item.instanceID,
			})
		}
	}

	return nil
}

// getStringField는 map[string]interface{}에서 안전하게 string 값을 추출한다
func getStringField(data map[string]interface{}, key, defaultVal string) string {
	if val, ok := data[key]; ok {
		if str, ok := val.(string); ok {
			return str
		}
	}
	return defaultVal
}

// getBoolField는 map[string]interface{}에서 안전하게 bool 값을 추출한다
func getBoolField(data map[string]interface{}, key string, defaultVal bool) bool {
	if val, ok := data[key]; ok {
		if b, ok := val.(bool); ok {
			return b
		}
	}
	return defaultVal
}

// getFloatField는 map[string]interface{}에서 안전하게 float64 값을 추출한다
func getFloatField(data map[string]interface{}, key string, defaultVal float64) float64 {
	if val, ok := data[key]; ok {
		if f, ok := val.(float64); ok {
			return f
		}
	}
	return defaultVal
}

// getStringArrayField는 map[string]interface{}에서 안전하게 []string 값을 추출한다
func getStringArrayField(data map[string]interface{}, key string, defaultVal []string) []string {
	if val, ok := data[key]; ok {
		if arr, ok := val.([]interface{}); ok {
			result := make([]string, 0, len(arr))
			for _, v := range arr {
				if s, ok := v.(string); ok {
					result = append(result, s)
				}
			}
			if len(result) > 0 {
				return result
			}
		}
	}
	return defaultVal
}
