package engine

import (
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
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
	Kind                    string
	DN                      string
	ANI                     string
	Register                bool
	RegisterAuth            bool
	AuthID                  string
	AuthPassword            string
	Color                   string
	Codecs                  []string // ["PCMU", "PCMA"] — 사용자 선택 코덱 (우선순위 순서)
	PBXHost                 string
	PBXPort                 string
	PBXTransport            string
	RegisterIntervalSeconds int
	LocalIP                 string
	LocalPort               int
	UseCustomLocalEndpoint  bool
}

// StartPoolConfig describes a range-backed Start Pool node.
type StartPoolConfig struct {
	Kind             string
	StartDN          string
	EndDN            string
	CPS              int
	MaxCalls         int
	ConcurrencyCalls int
}

// InstanceChain은 인스턴스별 실행 체인
type InstanceChain struct {
	Config     SipInstanceConfig
	Pool       *StartPoolConfig
	StartNodes []*GraphNode // 인스턴스 노드에서 직접 연결된 시작 노드들
}

// ExecutionGraph는 전체 실행 그래프
type ExecutionGraph struct {
	Instances map[string]*InstanceChain // instanceID -> 체인
	Nodes     map[string]*GraphNode     // nodeID -> 노드
}

const defaultCallID = "call-1"
const maxStartPoolDNRange = 10000
const maxStartPoolCalls = 100000
const maxStartPoolConcurrency = 1000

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

	// 1. start source 노드를 SipInstanceConfig로 변환
	nodeTypeMap := make(map[string]string) // nodeID -> canonical type
	dnToInstanceID := make(map[string]string)
	for _, node := range flow.Nodes {
		canonicalType := normalizeStartSourceNodeType(node.Type)
		if canonicalType == "" {
			canonicalType = node.Type
		}
		nodeTypeMap[node.ID] = canonicalType

		if isStartSourceNodeType(canonicalType) {
			instanceKind := instanceKindForNodeType(canonicalType)
			config := SipInstanceConfig{
				ID:                      node.ID,
				Label:                   getStringField(node.Data, "label", ""),
				Kind:                    instanceKind,
				Register:                getBoolField(node.Data, "register", true),
				RegisterAuth:            getBoolField(node.Data, "registerAuth", false),
				AuthID:                  getStringField(node.Data, "authId", ""),
				AuthPassword:            getStringField(node.Data, "authPassword", ""),
				ANI:                     getStringField(node.Data, "ani", ""),
				Color:                   getStringField(node.Data, "color", ""),
				Codecs:                  getStringArrayField(node.Data, "codecs", []string{"PCMU", "PCMA"}),
				PBXHost:                 getStringField(node.Data, "pbxHost", ""),
				PBXPort:                 getStringField(node.Data, "pbxPort", ""),
				PBXTransport:            getStringField(node.Data, "pbxTransport", "UDP"),
				RegisterIntervalSeconds: int(getFloatField(node.Data, "registerIntervalSeconds", 300)),
				UseCustomLocalEndpoint:  getBoolField(node.Data, "useCustomLocalEndpoint", false),
			}
			if config.UseCustomLocalEndpoint {
				if !hasNonEmptyField(node.Data, "localPort") {
					config.UseCustomLocalEndpoint = false
				} else {
					config.LocalIP = getStringField(node.Data, "localIp", "")
					localPort, err := getRequiredIntField(node.Data, "localPort")
					if err != nil {
						return nil, fmt.Errorf("%s %s requires valid localPort: %w", node.Type, node.ID, err)
					}
					if localPort < 1 || localPort > 65535 {
						return nil, fmt.Errorf("%s %s localPort must be between 1 and 65535", node.Type, node.ID)
					}
					config.LocalPort = localPort
				}
			}

			if config.Kind == "trunk" {
				config.Register = false
			}
			if node.Type == "phone" {
				config.Register = true
			}

			var poolConfig *StartPoolConfig
			if isPoolNodeType(canonicalType) {
				cps, err := getRequiredIntField(node.Data, "cps")
				if err != nil {
					return nil, fmt.Errorf("%s %s requires valid cps: %w", canonicalType, node.ID, err)
				}
				maxCalls, err := getRequiredIntField(node.Data, "maxCall")
				if err != nil {
					return nil, fmt.Errorf("%s %s requires valid maxCall: %w", canonicalType, node.ID, err)
				}
				concurrencyCalls, err := getRequiredIntField(node.Data, "concurrencyCall")
				if err != nil {
					return nil, fmt.Errorf("%s %s requires valid concurrencyCall: %w", canonicalType, node.ID, err)
				}
				poolConfig = &StartPoolConfig{
					Kind:             canonicalType,
					CPS:              cps,
					MaxCalls:         maxCalls,
					ConcurrencyCalls: concurrencyCalls,
				}
				if canonicalType == "trunkPool" {
					config.Register = false
				} else {
					startDN := strings.TrimSpace(getStringField(node.Data, "startDn", ""))
					endDN := strings.TrimSpace(getStringField(node.Data, "endDn", ""))
					if startDN == "" || endDN == "" {
						return nil, fmt.Errorf("phonePool %s requires startDn and endDn", node.ID)
					}
					if err := validateDNRange(startDN, endDN); err != nil {
						return nil, fmt.Errorf("phonePool %s: %w", node.ID, err)
					}
					config.DN = startDN
					poolConfig.StartDN = startDN
					poolConfig.EndDN = endDN
				}
				if poolConfig.CPS <= 0 || poolConfig.MaxCalls <= 0 || poolConfig.ConcurrencyCalls <= 0 {
					return nil, fmt.Errorf("%s %s requires positive cps, maxCall, and concurrencyCall", canonicalType, node.ID)
				}
				if poolConfig.MaxCalls > maxStartPoolCalls {
					return nil, fmt.Errorf("%s %s maxCall is too large: maximum %d", canonicalType, node.ID, maxStartPoolCalls)
				}
				if poolConfig.ConcurrencyCalls > maxStartPoolConcurrency {
					return nil, fmt.Errorf("%s %s concurrencyCall is too large: maximum %d", canonicalType, node.ID, maxStartPoolConcurrency)
				}
			} else {
				if config.Kind != "trunk" {
					config.DN = getStringField(node.Data, "dn", "")
					if strings.TrimSpace(config.DN) == "" {
						return nil, fmt.Errorf("phone %s requires dn", node.ID)
					}
				}
			}

			if config.Kind == "phone" {
				if err := claimInstanceDNs(dnToInstanceID, node.ID, config.DN, poolConfig); err != nil {
					return nil, err
				}
			}

			graph.Instances[node.ID] = &InstanceChain{
				Config:     config,
				Pool:       poolConfig,
				StartNodes: []*GraphNode{},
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

		if isStartSourceNodeType(sourceType) {
			// Start source -> command/event: StartNodes에 추가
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
	applyTrunkIncomingANIDefaults(graph)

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

func normalizeStartSourceNodeType(nodeType string) string {
	switch nodeType {
	case "sipInstance", "phone":
		return "phone"
	case "startPool", "phonePool":
		return "phonePool"
	case "trunk":
		return "trunk"
	case "trunkPool":
		return "trunkPool"
	default:
		return ""
	}
}

func isStartSourceNodeType(nodeType string) bool {
	return nodeType == "phone" || nodeType == "trunk" || nodeType == "phonePool" || nodeType == "trunkPool"
}

func isPoolNodeType(nodeType string) bool {
	return nodeType == "phonePool" || nodeType == "trunkPool"
}

func instanceKindForNodeType(nodeType string) string {
	if nodeType == "trunk" || nodeType == "trunkPool" {
		return "trunk"
	}
	return "phone"
}

func claimInstanceDNs(dnToInstanceID map[string]string, instanceID string, dn string, poolConfig *StartPoolConfig) error {
	if poolConfig != nil {
		dns, err := expandDNRange(poolConfig.StartDN, poolConfig.EndDN)
		if err != nil {
			return err
		}
		for _, poolDN := range dns {
			if err := claimInstanceDN(dnToInstanceID, instanceID, poolDN); err != nil {
				return err
			}
		}
		return nil
	}

	return claimInstanceDN(dnToInstanceID, instanceID, dn)
}

func claimInstanceDN(dnToInstanceID map[string]string, instanceID string, dn string) error {
	trimmedDN := strings.TrimSpace(dn)
	if trimmedDN == "" {
		return nil
	}

	if existingID, exists := dnToInstanceID[trimmedDN]; exists && existingID != instanceID {
		return fmt.Errorf("duplicate DN %q for instances %s and %s", trimmedDN, existingID, instanceID)
	}
	dnToInstanceID[trimmedDN] = instanceID
	return nil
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
		if !isStartSourceNodeType(normalizeStartSourceNodeType(node.Type)) {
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
			case "sipInstance", "startPool", "phone", "trunk", "phonePool", "trunkPool":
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

func applyTrunkIncomingANIDefaults(graph *ExecutionGraph) {
	if graph == nil {
		return
	}

	for _, node := range graph.Nodes {
		if node == nil || node.Type != "event" || node.Event != string(eventhandler.SIPEventIncoming) {
			continue
		}
		if strings.TrimSpace(node.IncomingNumber) != "" {
			continue
		}
		if getStringField(node.Data, "matchMode", "") == incomingMatchModeAnyCaller {
			continue
		}

		instance := graph.Instances[node.InstanceID]
		if instance == nil || instance.Config.Kind != "trunk" {
			continue
		}

		ani := strings.TrimSpace(instance.Config.ANI)
		if ani == "" {
			continue
		}

		node.IncomingNumber = ani
	}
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

func hasNonEmptyField(data map[string]interface{}, key string) bool {
	val, ok := data[key]
	if !ok || val == nil {
		return false
	}

	if str, ok := val.(string); ok {
		return strings.TrimSpace(str) != ""
	}

	return true
}

func getRequiredIntField(data map[string]interface{}, key string) (int, error) {
	val, ok := data[key]
	if !ok {
		return 0, fmt.Errorf("missing %s", key)
	}

	switch typed := val.(type) {
	case float64:
		if typed != float64(int(typed)) {
			return 0, fmt.Errorf("%s must be an integer", key)
		}
		return int(typed), nil
	case int:
		return typed, nil
	case string:
		trimmed := strings.TrimSpace(typed)
		if trimmed == "" {
			return 0, fmt.Errorf("%s must be an integer", key)
		}
		parsed, err := strconv.Atoi(trimmed)
		if err != nil {
			return 0, fmt.Errorf("%s must be an integer", key)
		}
		return parsed, nil
	default:
		return 0, fmt.Errorf("%s must be an integer", key)
	}
}

func validateDNRange(startDN, endDN string) error {
	if !isDigitsOnly(startDN) {
		return fmt.Errorf("startDn must be numeric")
	}
	if !isDigitsOnly(endDN) {
		return fmt.Errorf("endDn must be numeric")
	}

	start, err := strconv.Atoi(startDN)
	if err != nil {
		return fmt.Errorf("startDn must be numeric")
	}
	end, err := strconv.Atoi(endDN)
	if err != nil {
		return fmt.Errorf("endDn must be numeric")
	}
	if end < start {
		return fmt.Errorf("endDn must be greater than or equal to startDn")
	}
	if end-start+1 > maxStartPoolDNRange {
		return fmt.Errorf("start pool range is too large: maximum %d DNs", maxStartPoolDNRange)
	}
	return nil
}

func isDigitsOnly(value string) bool {
	if value == "" {
		return false
	}
	for _, r := range value {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func expandDNRange(startDN, endDN string) ([]string, error) {
	if err := validateDNRange(startDN, endDN); err != nil {
		return nil, err
	}

	start, _ := strconv.Atoi(startDN)
	end, _ := strconv.Atoi(endDN)
	width := len(startDN)

	dns := make([]string, 0, end-start+1)
	for current := start; current <= end; current++ {
		dns = append(dns, fmt.Sprintf("%0*d", width, current))
	}
	return dns, nil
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
