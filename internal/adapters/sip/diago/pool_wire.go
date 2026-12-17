package diago

import (
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type poolWireCall struct {
	branch, from, to   string
	inviteUS, answerUS int64
	cseq               uint32
	challenge          int
	progress           bool
	resolved           bool
	connected          bool
	oneWay             bool
}

func (m *poolLoadMeter) observe(name string, data map[string]any) {
	switch name {
	case ports.EventActionLog:
		if data["source"] != "sip" || data["scenarioCleanup"] == true {
			return
		}
		msg, _ := data["sipMessage"].(map[string]any)
		if msg["unparsed"] == true || (msg["method"] != "INVITE" && msg["method"] != "BYE") {
			return
		}
		id, _ := msg["callId"].(string)
		if id == "" {
			return
		}
		at, ok := msg["timestampMicros"].(int64)
		if !ok {
			ms, _ := data["timestamp"].(int64)
			at = ms * 1000
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		m.observePoolSIP(id, at, msg)
	case ports.EventRTPQuality, ports.EventRTPTraffic:
		id, _ := data["sipCallId"].(string)
		m.mu.Lock()
		defer m.mu.Unlock()
		if call := m.calls[id]; call != nil && call.to != "" {
			m.observePoolRTP(call, name, data)
		}
	}
}

func (m *poolLoadMeter) observePoolSIP(id string, at int64, msg map[string]any) {
	call := m.calls[id]
	from, _ := msg["fromTag"].(string)
	to, _ := msg["toTag"].(string)
	if msg["method"] == "BYE" {
		if call == nil || !call.connected || msg["messageType"] != "request" {
			return
		}
		switch msg["direction"] {
		case "received":
			from, to = to, from
		case "sent":
		default:
			return
		}
		if call.from == from && call.to == to {
			call.connected = false
			m.current.Connected--
			m.current.Ended++
			m.talkUS += max(0, at-call.answerUS)
			m.current.MeanTalkMS = float64(m.talkUS) / 1000 / float64(m.current.Ended)
		}
		return
	}

	seq, ok := msg["cseq"].(uint32)
	branch, _ := msg["branch"].(string)
	if !ok || branch == "" || from == "" || msg["inDialog"] == true {
		return
	}
	if msg["messageType"] == "request" && msg["direction"] == "sent" && to == "" {
		if call == nil {
			if m.calls == nil {
				m.calls = make(map[string]*poolWireCall)
			}
			m.calls[id] = &poolWireCall{inviteUS: at, branch: branch, cseq: seq, from: from}
			m.current.Invites++
		} else if !call.resolved && seq > call.cseq && call.from == from {
			call.cseq, call.branch, call.challenge = seq, branch, 0
		}
		return
	}
	if msg["messageType"] != "response" || msg["direction"] != "received" || call == nil || call.resolved ||
		call.challenge != 0 || call.cseq != seq || call.branch != branch || call.from != from {
		return
	}
	code, _ := msg["responseCode"].(int)
	answered := code >= 200 && code < 300
	if !call.progress && (code == 180 || code == 183 || answered) && at >= call.inviteUS {
		call.progress = true
		m.pddUS += at - call.inviteUS
		m.current.PDDSamples++
		m.current.PDDMS = float64(m.pddUS) / 1000 / float64(m.current.PDDSamples)
	}
	switch {
	case code < 200 || code > 699:
		return
	case code == 401 || code == 407 || code == 422:
		call.challenge = code
		return
	case answered:
		call.answerUS, call.to, call.connected = at, to, true
		m.current.Answered++
		m.current.Connected++
	}
	m.resolveInvite(id, call, code)
}

func (m *poolLoadMeter) resolveInvite(id string, call *poolWireCall, code int) {
	call.resolved = true
	m.current.Resolved++
	if code != 0 {
		if m.current.Codes == nil {
			m.current.Codes = make(map[int]int)
		}
		m.current.Codes[code]++
	}
	if !call.connected {
		m.current.LastFailedCallID = id
	}
	if call.connected || code == 480 || code == 486 || code == 600 || code == 603 {
		m.current.NER++
	}
}

func (m *poolLoadMeter) observePoolRTP(call *poolWireCall, name string, data map[string]any) {
	if name == ports.EventRTPTraffic {
		if data["final"] != true || data["rxEnabled"] != true {
			return
		}
		sent, _ := data["sent"].(uint64)
		received, ok := data["received"].(uint64)
		if ok && sent > 0 && received == 0 && !call.oneWay {
			call.oneWay = true
			m.current.OneWay++
		} else if received > 0 && call.oneWay {
			call.oneWay = false
			m.current.OneWay--
		}
		return
	}
	if data["sipLegDirection"] != "sent" || data["sipFromTag"] != call.from || data["sipToTag"] != call.to {
		return
	}
	sample, ok := data["rtpQuality"].(rtpquality.Sample)
	if !ok || sample.ExpectedForLoss == 0 {
		return
	}
	m.rtpLost += int64(sample.Lost)
	m.rtpExpected += int64(sample.ExpectedForLoss)
	m.current.RTPSamples++
	m.current.LossPercent = 100 * float64(m.rtpLost) / float64(m.rtpExpected)
	if sample.JitterMS != nil {
		m.current.JitterMS = max(m.current.JitterMS, *sample.JitterMS)
	}
}
