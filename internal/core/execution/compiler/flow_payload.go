package compiler

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	executiondomain "teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

type parsedFlow struct {
	Nodes []parsedFlowNode
	Edges []parsedFlowEdge
}

type parsedFlowNode struct {
	ID            string
	Type          string
	CanonicalType string
	Start         startSourcePayload
	Command       commandPayload
	Event         eventPayload
}

type parsedFlowEdge struct {
	ID           string
	Source       string
	Target       string
	SourceHandle string
	BranchType   string
}

type startSourcePayload struct {
	Label                   string
	Register                bool
	RegisterAuth            bool
	AuthID                  string
	AuthPassword            string
	ANI                     string
	Color                   string
	Codecs                  []string
	PBXHost                 string
	PBXPort                 string
	PBXTransport            string
	RegisterIntervalSeconds int
	UseCustomLocalEndpoint  bool
	LocalIP                 string
	LocalPortProvided       bool
	LocalPort               requiredIntPayload
	DN                      string
	StartDN                 string
	EndDN                   string
	CPS                     requiredIntPayload
	MaxCalls                requiredIntPayload
	ConcurrencyCalls        requiredIntPayload
}

type commandPayload struct {
	SIPInstanceID string
	Name          string
	CallID        string
	TimeoutMs     float64
	Spec          commandSpecData
}

type eventPayload struct {
	SIPInstanceID string
	Name          string
	CallID        string
	TimeoutMs     float64
	Spec          eventSpecData
}

type requiredIntPayload struct {
	Value int
	Err   error
}

func (f requiredIntPayload) Int() (int, error) {
	if f.Err != nil {
		return 0, f.Err
	}
	return f.Value, nil
}

func parseFlowDefinitionPayload(flowDefinition scenariodomain.FlowDefinition) (parsedFlow, error) {
	var flow FlowData
	if err := json.Unmarshal([]byte(flowDefinition.String()), &flow); err != nil {
		return parsedFlow{}, fmt.Errorf("failed to unmarshal flowData: %w", err)
	}

	parsed := parsedFlow{
		Nodes: make([]parsedFlowNode, 0, len(flow.Nodes)),
		Edges: make([]parsedFlowEdge, 0, len(flow.Edges)),
	}

	for _, node := range flow.Nodes {
		canonicalType := normalizeStartSourceNodeType(node.Type)
		if canonicalType == "" {
			canonicalType = node.Type
		}
		parsedNode := parsedFlowNode{
			ID:            node.ID,
			Type:          node.Type,
			CanonicalType: canonicalType,
		}
		switch node.Type {
		case "command":
			parsedNode.Command = parseCommandPayload(node.Data)
		case "event":
			parsedNode.Event = parseEventPayload(node.Data)
		default:
			if isStartSourceNodeType(canonicalType) {
				parsedNode.Start = parseStartSourcePayload(node.Data)
			}
		}
		parsed.Nodes = append(parsed.Nodes, parsedNode)
	}

	for _, edge := range flow.Edges {
		parsed.Edges = append(parsed.Edges, parsedFlowEdge{
			ID:           edge.ID,
			Source:       edge.Source,
			Target:       edge.Target,
			SourceHandle: edge.SourceHandle,
			BranchType:   getStringField(edge.Data, "branchType", ""),
		})
	}

	return parsed, nil
}

func parseStartSourcePayload(data map[string]interface{}) startSourcePayload {
	return startSourcePayload{
		Label:                   getStringField(data, "label", ""),
		Register:                getBoolField(data, "register", true),
		RegisterAuth:            getBoolField(data, "registerAuth", false),
		AuthID:                  getStringField(data, "authId", ""),
		AuthPassword:            getStringField(data, "authPassword", ""),
		ANI:                     getStringField(data, "ani", ""),
		Color:                   getStringField(data, "color", ""),
		Codecs:                  getStringArrayField(data, "codecs", []string{"PCMU", "PCMA"}),
		PBXHost:                 getStringField(data, "pbxHost", ""),
		PBXPort:                 getStringField(data, "pbxPort", ""),
		PBXTransport:            getStringField(data, "pbxTransport", "UDP"),
		RegisterIntervalSeconds: int(getFloatField(data, "registerIntervalSeconds", 300)),
		UseCustomLocalEndpoint:  getBoolField(data, "useCustomLocalEndpoint", false),
		LocalIP:                 getStringField(data, "localIp", ""),
		LocalPortProvided:       hasNonEmptyField(data, "localPort"),
		LocalPort:               requiredIntField(data, "localPort"),
		DN:                      getStringField(data, "dn", ""),
		StartDN:                 strings.TrimSpace(getStringField(data, "startDn", "")),
		EndDN:                   strings.TrimSpace(getStringField(data, "endDn", "")),
		CPS:                     requiredIntField(data, "cps"),
		MaxCalls:                requiredIntField(data, "maxCall"),
		ConcurrencyCalls:        requiredIntField(data, "concurrencyCall"),
	}
}

func parseCommandPayload(data map[string]interface{}) commandPayload {
	command := normalizeSIPCommandAlias(getStringField(data, "command", ""))
	return commandPayload{
		SIPInstanceID: getStringField(data, "sipInstanceId", ""),
		Name:          command,
		CallID:        getStringField(data, "callId", defaultCallID),
		TimeoutMs:     getFloatField(data, "timeout", 10000),
		Spec: commandSpecData{
			Number:         getStringField(data, "number", ""),
			ResponseCode:   int(getFloatField(data, "responseCode", 0)),
			TargetURI:      getStringField(data, "targetUri", ""),
			FilePath:       getStringField(data, "filePath", ""),
			Digits:         getStringField(data, "digits", ""),
			IntervalMs:     getFloatField(data, "intervalMs", 100),
			TransferTarget: getStringField(data, "transferTarget", ""),
			TargetUser:     getStringField(data, "targetUser", ""),
			TargetHost:     getStringField(data, "targetHost", ""),
			PrimaryCallID:  getStringField(data, "primaryCallId", ""),
			ConsultCallID:  getStringField(data, "consultCallId", ""),
			SourceDN:       getStringField(data, "sourceDn", ""),
		},
	}
}

func parseEventPayload(data map[string]interface{}) eventPayload {
	event := normalizeSIPEventAlias(getStringField(data, "event", ""))
	incomingNumber := ""
	if event == string(executiondomain.SIPEventIncoming) {
		incomingNumber = getStringField(data, "number", "")
	}
	return eventPayload{
		SIPInstanceID: getStringField(data, "sipInstanceId", ""),
		Name:          event,
		CallID:        getStringField(data, "callId", defaultCallID),
		TimeoutMs:     getFloatField(data, "timeout", 10000),
		Spec: eventSpecData{
			ExpectedDigit:  getStringField(data, "expectedDigit", ""),
			IncomingNumber: incomingNumber,
			MatchMode:      getStringField(data, "matchMode", ""),
		},
	}
}

func requiredIntField(data map[string]interface{}, key string) requiredIntPayload {
	value, err := getRequiredIntField(data, key)
	return requiredIntPayload{Value: value, Err: err}
}

// getStringField safely extracts a string from map[string]interface{}.
func getStringField(data map[string]interface{}, key, defaultVal string) string {
	if val, ok := data[key]; ok {
		if str, ok := val.(string); ok {
			return str
		}
	}
	return defaultVal
}

func getBoolField(data map[string]interface{}, key string, defaultVal bool) bool {
	if val, ok := data[key]; ok {
		if b, ok := val.(bool); ok {
			return b
		}
	}
	return defaultVal
}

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

func getStringArrayField(data map[string]interface{}, key string, defaultVal []string) []string {
	val, ok := data[key]
	if !ok || val == nil {
		return append([]string(nil), defaultVal...)
	}

	switch typed := val.(type) {
	case []string:
		if len(typed) == 0 {
			return append([]string(nil), defaultVal...)
		}
		return append([]string(nil), typed...)
	case []interface{}:
		result := make([]string, 0, len(typed))
		for _, item := range typed {
			str, ok := item.(string)
			if !ok || strings.TrimSpace(str) == "" {
				continue
			}
			result = append(result, str)
		}
		if len(result) == 0 {
			return append([]string(nil), defaultVal...)
		}
		return result
	default:
		return append([]string(nil), defaultVal...)
	}
}
