package runlog

import (
	"strings"
	"time"
)

func FromPayload(runID, name string, data map[string]any) (Entry, bool) {
	if name == "scenario:rtp-quality" || name == "scenario:pool-load" || name == "scenario:suite-step" {
		return Entry{}, false
	}
	kind := strings.TrimPrefix(name, "scenario:")
	switch kind {
	case "action-log":
		kind = "action"
	case "started", "completed", "failed", "stopped":
		kind = "lifecycle"
	case "node-state", "instance-state", "early-media":
	default:
		return Entry{}, false
	}
	e := Entry{RunID: runID, Event: Event{Kind: kind, Sequence: number(data["sequence"]), Timestamp: number(data["timestamp"]), Level: text(data, "level"), Source: text(data, "source"), NodeID: text(data, "nodeId"), InstanceID: text(data, "instanceId"), InstanceLabel: text(data, "instanceLabel"), CallID: text(data, "callId"), Message: text(data, "message")}}
	if e.Timestamp == 0 {
		e.Timestamp = time.Now().UnixMilli()
	}
	if e.Level == "" {
		e.Level = "info"
	}
	if e.Source == "" {
		e.Source = "action"
		if kind != "action" {
			e.Source = "engine"
		}
	}
	if kind == "action" && (e.Source == "backend" || e.Source == "library") {
		e.Kind = e.Source
	}
	if e.Message == "" {
		e.Message = describe(name, data, e)
		if text(data, "error") != "" {
			e.Level = "error"
		}
	}
	if sip, ok := data["sipMessage"].(map[string]any); ok {
		e.Kind = "sip"
		e.SIPMessage = sip
		e.Raw = text(sip, "raw")
		e.SIPCallID = text(sip, "callId")
	}
	e.Data = make(map[string]any)
	for k, v := range data {
		switch k {
		case "sequence", "timestamp", "level", "source", "nodeId", "instanceId", "instanceLabel", "callId", "message", "raw", "sipMessage":
		default:
			e.Data[k] = v
		}
	}
	return e, true
}
func describe(name string, data map[string]any, e Entry) string {
	reason := text(data, "error")
	switch name {
	case "scenario:started":
		return "Scenario started"
	case "scenario:completed":
		return "Scenario completed"
	case "scenario:stopped":
		return "Scenario stopped"
	case "scenario:failed":
		if reason == "" {
			return "Scenario failed"
		}
		return "Scenario failed: " + reason
	case "scenario:node-state":
		return "Node " + e.NodeID + ": " + transition(data)
	case "scenario:instance-state":
		who := e.InstanceLabel
		if who == "" {
			who = e.InstanceID
		}
		if phase := text(data, "phase"); phase != "" {
			who += " " + phase
		}
		return who + ": " + transition(data)
	}
	if reason != "" {
		return reason
	}
	return name
}
func transition(data map[string]any) string {
	return text(data, "previousState") + " → " + text(data, "newState")
}
func text(m map[string]any, k string) string { v, _ := m[k].(string); return v }
func number(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case uint64:
		return int64(n)
	case int:
		return int64(n)
	case float64:
		return int64(n)
	}
	return 0
}
