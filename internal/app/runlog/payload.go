package runlog

import (
	"fmt"
	"strings"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func FromPayload(runID, name string, data map[string]any) (Entry, bool) {
	switch name {
	case "scenario:suite-step":
		return Entry{}, false
	case ports.EventRTPQuality, ports.EventRTPTrend, ports.EventPoolLoad:
		return seriesEntry(runID, name, data)
	}
	kind := strings.TrimPrefix(name, "scenario:")
	switch kind {
	case "action-log":
		kind = "action"
	case "started", "completed", "failed", "stopped":
		kind = "lifecycle"
	case "node-state", "instance-state", "early-media":
	case "registrar", "pbx-monitor":
		kind = "instance-state"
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
	if name == "scenario:pbx-monitor" && number(data["failures"]) > 0 {
		e.Level = "warning"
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
		e.SIPMessage = sip
		e.Raw = text(sip, "raw")
		e.SIPCallID = text(sip, "callId")
		if text(data, "source") != "action" || e.Raw != "" {
			e.Kind = "sip"
		}
	}
	if audio, ok := data["negotiatedAudio"].(map[string]any); ok && e.Kind == "action" && e.SIPMessage == nil {
		e.Kind = "audio-codec"
		e.SIPCallID = text(audio, "callId")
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
		e.Pool = &PoolPoint{
			PoolID: sample.PoolID, ElapsedMS: sample.ElapsedMS, TargetCPS: sample.TargetCPS, CPS: sample.CPS,
			TargetConcurrency: sample.TargetConcurrency, MaxCPS: sample.MaxCPS, MaxConcurrency: sample.MaxConcurrency,
			Started: sample.Started, Active: sample.Active, PeakActive: sample.PeakActive, Failed: sample.Failed, Final: sample.Final,
		}
		if sample.LoadMeasured {
			e.Pool.Telemetry = &sample
		}
		if sample.Planned > 0 {
			e.Pool.Planned, e.Pool.Succeeded, e.Pool.TimedOut = &sample.Planned, &sample.Succeeded, &sample.TimedOut
			e.Pool.Canceled, e.Pool.NotStarted = &sample.Canceled, &sample.NotStarted
		}
		return e, true
	}
	key := "rtpQuality"
	if name == ports.EventRTPTrend {
		if strings.TrimSpace(e.SIPCallID) == "" {
			return Entry{}, false
		}
		key = "rtpTrend"
	}
	sample, ok := data[key].(rtpquality.Sample)
	if !ok {
		return Entry{}, false
	}
	e.RTP = &sample
	e.RTPStartedAt = number(data["rtpStartedAt"])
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
	case "scenario:pbx-monitor":
		result := "no response"
		if code := number(data["code"]); code != 0 {
			result = fmt.Sprintf("SIP %d · %d ms", code, number(data["rttMs"]))
		}
		return fmt.Sprintf("%s · OPTIONS %s:%d · %s · %s · %d/%d", e.InstanceID, text(data, "host"), number(data["port"]), text(data, "status"), result, number(data["failures"]), number(data["limit"]))
	case "scenario:registrar":
		message := fmt.Sprintf("%s · %s %s:%d · %s", e.InstanceID, text(data, "role"), text(data, "host"), number(data["port"]), text(data, "status"))
		if data["active"] == true {
			message += " · active"
		}
		if why := text(data, "reason"); why != "" {
			message += " · " + why
		}
		return message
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
