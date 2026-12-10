package runlog

import (
	"strings"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func FromPayload(runID, name string, data map[string]any) (Entry, bool) {
	switch name {
	case "scenario:suite-step":
		return Entry{}, false
	case ports.EventRTPQuality, ports.EventPoolLoad:
		return seriesEntry(runID, name, data)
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
func seriesEntry(runID, name string, data map[string]any) (Entry, bool) {
	e := Entry{RunID: runID, SIPCallID: text(data, "sipCallId"), Event: Event{Kind: strings.TrimPrefix(name, "scenario:"), Sequence: number(data["sequence"]), Timestamp: number(data["timestamp"]), Level: "info", Source: "engine", NodeID: text(data, "nodeId"), InstanceID: text(data, "instanceId"), CallID: text(data, "callId")}}
	if e.Timestamp == 0 {
		e.Timestamp = time.Now().UnixMilli()
	}
	if name == ports.EventPoolLoad {
		sample, ok := data["sample"].(ports.PoolLoadSample)
		if !ok {
			return Entry{}, false
		}
		e.Pool = new(PoolPoint(sample))
		return e, true
	}
	sample, ok := data["rtpQuality"].(rtpquality.Sample)
	if !ok {
		return Entry{}, false
	}
	e.RTP = &sample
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
