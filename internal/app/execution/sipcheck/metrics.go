package sipcheck

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type Gate struct {
	Metric   string  `json:"metric"`
	Operator string  `json:"operator"`
	Limit    float64 `json:"limit"`
}

type GateCheck struct {
	Metric   string   `json:"metric"`
	Operator string   `json:"operator"`
	Limit    float64  `json:"limit"`
	Actual   *float64 `json:"actual"`
	Passed   bool     `json:"passed"`
	Reason   string   `json:"reason,omitempty"`
}

func ParseGates(input string) ([]Gate, error) {
	input = strings.TrimSpace(input)
	if input == "" {
		return nil, nil
	}
	var gates []Gate
	for term := range strings.SplitSeq(input, ",") {
		term = strings.TrimSpace(term)
		metric, operator, raw := "asr", ">=", ""
		switch {
		case strings.HasPrefix(term, "asr>="):
			raw = strings.TrimPrefix(term, "asr>=")
		case strings.HasPrefix(term, "p95<="):
			metric, operator, raw = "p95", "<=", strings.TrimPrefix(term, "p95<=")
		case strings.HasPrefix(term, "loss<="):
			metric, operator, raw = "loss", "<=", strings.TrimPrefix(term, "loss<=")
		case strings.HasPrefix(term, "jitter<="):
			metric, operator, raw = "jitter", "<=", strings.TrimPrefix(term, "jitter<=")
		case strings.HasPrefix(term, "mos>="):
			metric, operator, raw = "mos", ">=", strings.TrimPrefix(term, "mos>=")
		case strings.HasPrefix(term, "problems<="):
			metric, operator, raw = "problems", "<=", strings.TrimPrefix(term, "problems<=")
		case strings.HasPrefix(term, "tls-reconnects>="):
			count, err := strconv.ParseUint(strings.TrimPrefix(term, "tls-reconnects>="), 10, 32)
			if err != nil || count == 0 {
				return nil, fmt.Errorf("invalid gate %q: use tls-reconnects>=COUNT with a positive integer", term)
			}
			gates = append(gates, Gate{Metric: "tls-reconnects", Operator: ">=", Limit: float64(count)})
			continue
		default:
			return nil, fmt.Errorf("unsupported gate %q; use asr>=PERCENT, p95<=MS, loss<=PERCENT, jitter<=MS, mos>=SCORE, problems<=COUNT, or tls-reconnects>=COUNT", term)
		}
		limit, err := strconv.ParseFloat(raw, 64)
		if err != nil || math.IsNaN(limit) || math.IsInf(limit, 0) || limit < 0 ||
			((metric == "asr" || metric == "loss") && limit > 100) || (metric == "mos" && (limit < 1 || limit > 4.5)) {
			return nil, fmt.Errorf("invalid gate %q: use 0–100%% for ASR or loss, non-negative milliseconds for latency or jitter, and 1–4.5 for MOS", term)
		}
		gates = append(gates, Gate{Metric: metric, Operator: operator, Limit: limit})
	}
	return gates, nil
}

type Metrics struct {
	Attempted            int                `json:"attempted"`
	Answered             int                `json:"answered"`
	ResponseSamples      int                `json:"responseSamples"`
	ASR                  *float64           `json:"asr"`
	P50                  *float64           `json:"p50"`
	P95                  *float64           `json:"p95"`
	P99                  *float64           `json:"p99"`
	RTP                  rtpquality.Metrics `json:"rtp"`
	SIPMessages          int                `json:"sipMessages"`
	SIPProblems          int                `json:"sipProblems"`
	ProtocolKindsDropped int                `json:"protocolKindsDropped"`

	Pools []ports.PoolLoadSample `json:"pools,omitempty"`
}

type callKey struct{ instance, callID string }

type transactionKey struct {
	call           callKey
	method, branch string
	seq            uint32
}

type transactionSample struct {
	sentAt   int64
	initial  bool
	measured bool
}

type metricTracker struct {
	tlsConnections *ports.TLSConnections
	calls          map[callKey]bool
	transactions   map[transactionKey]transactionSample
	latency        map[int64]int
	answered       int
	samples        int
}

func (m *metricTracker) observe(event, msg map[string]any, method string) {
	if method == "" || method == "ACK" {
		return
	}
	callID, _ := msg["callId"].(string)
	seq, hasSeq := msg["cseq"].(uint32)
	branch, _ := msg["branch"].(string)
	instance, _ := event["instanceId"].(string)
	if callID == "" || branch == "" || !hasSeq {
		return
	}
	key := transactionKey{call: callKey{instance, callID}, method: method, seq: seq, branch: branch}
	kind, _ := msg["messageType"].(string)
	direction, _ := msg["direction"].(string)
	timestamp, _ := event["timestamp"].(int64)
	prev, found := m.transactions[key]

	switch {
	case direction == "sent" && kind == "request" && !found:
		inDialog, _ := msg["inDialog"].(bool)
		initial := method == "INVITE" && !inDialog
		if initial {
			if m.calls == nil {
				m.calls = make(map[callKey]bool)
			}
			if _, known := m.calls[key.call]; !known {
				m.calls[key.call] = false
			}
		}
		if m.transactions == nil {
			m.transactions = make(map[transactionKey]transactionSample)
		}
		m.transactions[key] = transactionSample{sentAt: timestamp, initial: initial}
	case direction == "received" && kind == "response" && found:
		code, _ := msg["responseCode"].(int)
		if code < 200 || code > 699 {
			return
		}
		if prev.initial && code < 300 && !m.calls[key.call] {
			m.calls[key.call] = true
			m.answered++
		}
		if !prev.measured {
			prev.measured = true
			m.transactions[key] = prev
			if prev.sentAt != 0 && timestamp >= prev.sentAt {
				if m.latency == nil {
					m.latency = make(map[int64]int)
				}
				m.latency[timestamp-prev.sentAt]++
				m.samples++
			}
		}
	}
}

func (m *metricTracker) finish() Metrics {
	metrics := Metrics{Attempted: len(m.calls), Answered: m.answered, ResponseSamples: m.samples}
	if metrics.Attempted != 0 {
		asr := 100 * float64(metrics.Answered) / float64(metrics.Attempted)
		metrics.ASR = &asr
	}
	if m.samples != 0 {
		bins := slices.Sorted(maps.Keys(m.latency))
		ranks := [...]int{m.samples - m.samples/2, m.samples - m.samples/20, m.samples - m.samples/100}
		percentiles := [...]**float64{&metrics.P50, &metrics.P95, &metrics.P99}
		index, seen := 0, 0
		for _, ms := range bins {
			seen += m.latency[ms]
			for index < len(ranks) && seen >= ranks[index] {
				value := float64(ms)
				*percentiles[index] = &value
				index++
			}
			if index == len(ranks) {
				break
			}
		}
	}
	return metrics
}

func (g Gate) evaluate(metrics Metrics, connections *ports.TLSConnections) GateCheck {
	actual := metrics.P95
	eligible, total := 0, 0
	switch g.Metric {
	case "asr":
		actual = metrics.ASR
	case "loss":
		actual = metrics.RTP.LossPercent
		eligible, total = metrics.RTP.LossWindows, metrics.RTP.Windows
	case "jitter":
		actual = metrics.RTP.JitterMS
		eligible, total = metrics.RTP.JitterWindows, metrics.RTP.Windows
	case "mos":
		actual = metrics.RTP.MOS
		eligible, total = metrics.RTP.MOSWindows, metrics.RTP.Windows
	case "tls-reconnects":
		actual = nil
		if connections != nil {
			if count, measured := connections.Reconnects(); measured {
				actual = new(float64(count))
			}
		}
	case "problems":
		actual = nil
		if metrics.SIPMessages != 0 {
			problems := float64(metrics.SIPProblems)
			actual = &problems
		}
	}
	check := GateCheck{Metric: g.Metric, Operator: g.Operator, Limit: g.Limit, Actual: actual}
	if eligible < total {
		check.Reason = fmt.Sprintf("incomplete RTP coverage: %d/%d eligible windows", eligible, total)
		return check
	}
	if actual == nil {
		check.Reason = "no eligible samples"
		return check
	}
	check.Passed = (g.Operator == ">=" && *actual >= g.Limit) || (g.Operator == "<=" && *actual <= g.Limit)
	if !check.Passed {
		check.Reason = fmt.Sprintf("observed %.4g does not meet %s%.4g", *actual, g.Operator, g.Limit)
	}
	return check
}
