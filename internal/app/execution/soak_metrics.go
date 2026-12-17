package execution

import (
	"time"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type soakDialog struct {
	id, method, direction string
}

func (r *soakRun) alert(kind string, code int, at int64) {
	alerts := r.status.Alerts
	if len(alerts) == 8 {
		alerts = alerts[:copy(alerts, alerts[1:])]
	}
	r.status.Alerts = append(alerts, SoakAlert{At: at, Kind: kind, Code: code})
	r.status.AlertCount++
}

func (r *soakRun) observe(name string, data map[string]any) bool {
	at, _ := data["timestamp"].(int64)
	instance, _ := data["instanceId"].(string)
	local := r.status.Mode == templates.SoakLoopback
	switch name {
	case EventActionLog:
		if data["source"] == "sip" && data["scenarioCleanup"] != true && instance != "receiver" {
			msg, _ := data["sipMessage"].(map[string]any)
			r.observeSIP(msg, at)
		}
	case "scenario:registrar":
		if data["role"] == "primary" {
			r.primaryDown = data["status"] == "failed"
		} else if data["role"] == "secondary" && data["status"] == "failed" && r.primaryDown && r.status.State == "running" {
			r.status.Error = "PBX registration lost on both servers"
			r.cancel()
		}
	case EventNodeState:
		if data["newState"] != "running" || r.status.State == "stopping" {
			break
		}
		switch data["nodeId"] {
		case "hold-1":
			r.held = time.Now()
			r.status.State, r.status.HoldingAt = "running", r.held.UnixMilli()
			r.lastRX = r.status.HoldingAt
			if r.status.Mode == templates.SoakCall && r.status.SessionExpires == 0 {
				r.alert("no-timer", 0, r.status.HoldingAt)
			}
		case "release":
			r.released = time.Now()
		}
	case ports.EventRTPTraffic:
		if !local || instance == "caller" {
			r.status.Sent, _ = data["sent"].(uint64)
		}
		if !local || instance == "receiver" {
			received, _ := data["received"].(uint64)
			if received > r.status.Received || data["rxActive"] != true || data["rxEnabled"] != true {
				r.lastRX, r.rxOutage = at, false
			} else if r.lastRX > 0 && at-r.lastRX >= 3000 && !r.rxOutage && data["final"] != true {
				r.alert("rtp-gap", 0, at)
				r.rxOutage = true
			}
			r.status.Received = received
		}
	case ports.EventRTPTrend, ports.EventRTPQuality:
		if local && instance != "receiver" {
			break
		}
		key := "rtpQuality"
		if name == ports.EventRTPTrend {
			key = "rtpTrend"
		}
		if sample, ok := data[key].(rtpquality.Sample); ok {
			r.status.Lost = r.priorLost + sample.Lost
			r.status.JitterMS = sample.JitterMS
			if name == ports.EventRTPQuality {
				r.priorLost += sample.Lost
			}
		}
		if name == ports.EventRTPTrend && r.status.DurationSeconds > 3600 {
			if at-r.lastTrend < 10000 {
				return false
			}
			r.lastTrend = at
		}
	}
	return true
}

func (r *soakRun) observeSIP(msg map[string]any, at int64) {
	id, _ := msg["callId"].(string)
	method, _ := msg["method"].(string)
	direction, _ := msg["direction"].(string)
	if id == "" {
		return
	}
	if method == "BYE" && id == r.status.CallID && msg["messageType"] == "request" && r.status.State == "running" && r.released.IsZero() {
		if msg["sessionExpired"] == true {
			r.alert("expired", 0, at)
		} else if direction == "received" {
			r.alert("peer-bye", 0, at)
		}
		return
	}
	if msg["messageType"] != "response" || (method != "REGISTER" && method != "INVITE" && method != "UPDATE") {
		return
	}
	if direction != "received" && (id != r.status.CallID || method == "REGISTER") {
		return
	}
	code, _ := msg["responseCode"].(int)
	cseq, ok := msg["cseq"].(uint32)
	key := soakDialog{id, method, direction}
	if !ok || code < 200 || code == 401 || code == 407 || code == 422 {
		return
	}
	if previous, seen := r.responses[key]; seen && cseq <= previous {
		return
	}
	r.responses[key] = cseq
	if code >= 300 {
		r.status.SIPFailures++
		r.alert("sip", code, at)
		return
	}
	if method == "REGISTER" {
		if msg["registrationExpires"] != uint32(0) {
			r.status.RegisterOK++
			r.status.LastRegisterAt = at
		}
		return
	}
	if r.status.CallID == "" && method == "INVITE" {
		r.status.CallID = id
	}
	if id != r.status.CallID {
		return
	}
	expires, _ := msg["sessionExpires"].(uint32)
	if expires >= 90 && (msg["sessionRefresher"] == "uac" || msg["sessionRefresher"] == "uas") {
		r.status.SessionExpires = expires
		if !r.held.IsZero() {
			r.status.SessionRefreshes++
			r.status.LastRefreshAt = at
		}
	}
}
