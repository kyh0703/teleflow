package domain

import (
	"encoding/json"
	"fmt"
	"strings"
)

// FlowDefinition is the persisted scenario file payload owned by a Scenario.
type FlowDefinition struct {
	raw string
}

func NewFlowDefinition(raw string) (FlowDefinition, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		trimmed = "{}"
	}

	var decoded map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &decoded); err != nil {
		return FlowDefinition{}, fmt.Errorf("flow definition must be valid JSON: %w", err)
	}

	return FlowDefinition{raw: trimmed}, nil
}

func MustFlowDefinition(raw string) FlowDefinition {
	flow, err := NewFlowDefinition(raw)
	if err != nil {
		panic(err)
	}
	return flow
}

func (f FlowDefinition) String() string {
	if f.raw == "" {
		return "{}"
	}
	return f.raw
}
