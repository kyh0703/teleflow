package engine

import (
	"fmt"
	"strconv"
	"strings"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
)

type FlowData = domain.FlowData
type FlowNode = domain.FlowNode
type FlowEdge = domain.FlowEdge
type GraphNode = domain.GraphNode
type SipInstanceConfig = domain.SipInstanceConfig
type StartPoolConfig = domain.StartPoolConfig
type InstanceChain = domain.InstanceChain
type ExecutionGraph = domain.ExecutionGraph

const defaultCallID = domain.DefaultCallID
const maxStartPoolDNRange = domain.MaxStartPoolDNRange
const maxStartPoolCalls = domain.MaxStartPoolCalls
const maxStartPoolConcurrency = domain.MaxStartPoolConcurrency

func ParseScenario(flowData string) (*ExecutionGraph, error) {
	return compiler.ParseScenario(flowData)
}

func FilterRunnableFlowData(flowData string) (string, error) {
	return compiler.FilterRunnableFlowData(flowData)
}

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

func validateDNRange(startDN, endDN string) error {
	return compiler.ValidateDNRange(startDN, endDN)
}

func expandDNRange(startDN, endDN string) ([]string, error) {
	return compiler.ExpandDNRange(startDN, endDN)
}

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
