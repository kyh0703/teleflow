package sipcheck

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"teleflow/internal/core/execution/rtpquality"
)

type Expectation struct {
	Method       string `json:"method"`
	Code         int    `json:"code"`
	sequence     *callSequence
	link         *linkRule
	transfer     *transferRule
	ringGroup    *ringGroupRule
	prack        *prackRule
	sessionTimer *sessionTimerRule
}

func Parse(value string) (Expectation, error) {
	value = strings.TrimSpace(value)
	if prefix, raw, found := strings.Cut(value, " "); found {
		switch {
		case strings.EqualFold(prefix, "CALL"):
			sequence, err := parseCallSequence(raw)
			return Expectation{sequence: sequence}, err
		case strings.EqualFold(prefix, "LINK"):
			link, err := parseLegLink(raw)
			return Expectation{link: link}, err
		case strings.EqualFold(prefix, "TRANSFER"):
			transfer, err := parseTransfer(raw)
			return Expectation{transfer: transfer}, err
		case strings.EqualFold(prefix, "RINGGROUP"):
			group, err := parseRingGroup(raw)
			return Expectation{ringGroup: group}, err
		case strings.EqualFold(prefix, "PRACK"):
			prack, err := parsePRACK(raw)
			return Expectation{prack: prack}, err
		case strings.EqualFold(prefix, "SESSION"):
			timer, err := parseSessionTimer(raw)
			return Expectation{sessionTimer: timer}, err
		}
	}
	method, raw, _ := strings.Cut(value, "=")
	method = strings.ToUpper(method)
	code, err := strconv.Atoi(raw)
	if !validMethod(method) ||
		err != nil || len(raw) != 3 || code < 100 || code > 699 {
		return Expectation{}, errors.New("expected METHOD=CODE with a SIP response code from 100 to 699")
	}
	return Expectation{Method: method, Code: code}, nil
}

func validMethod(method string) bool {
	return method != "" && strings.IndexFunc(method, func(r rune) bool { return r < 'A' || r > 'Z' }) < 0
}

type Check struct {
	Method        string `json:"method"`
	Code          int    `json:"code"`
	ObservedCodes []int  `json:"observedCodes"`
	Passed        bool   `json:"passed"`
	Reason        string `json:"reason,omitempty"`
}

type CallFailure struct {
	CallID    string `json:"callId"`
	Instance  string `json:"instance"`
	Step      string `json:"step"`
	Observed  string `json:"observed,omitempty"`
	ElapsedMS *int64 `json:"elapsedMs,omitempty"`
	LimitMS   *int64 `json:"limitMs,omitempty"`
	Reason    string `json:"reason"`
}

type CallLegLink struct {
	OutboundCallID   string                  `json:"outboundCallId"`
	OutboundInstance string                  `json:"outboundInstance"`
	InboundCallID    string                  `json:"inboundCallId"`
	InboundInstance  string                  `json:"inboundInstance"`
	Target           string                  `json:"target"`
	ElapsedMS        *int64                  `json:"elapsedMs,omitempty"`
	Passed           bool                    `json:"passed"`
	OutboundAudio    *ConnectedAudioEvidence `json:"outboundAudio,omitempty"`
	InboundAudio     *ConnectedAudioEvidence `json:"inboundAudio,omitempty"`
	OutboundResume   *ResumeAudioEvidence    `json:"outboundResume,omitempty"`
	InboundResume    *ResumeAudioEvidence    `json:"inboundResume,omitempty"`
	RoutingChecks    []RoutingHeaderEvidence `json:"routingChecks,omitempty"`
}

type CallAudioEvidence struct {
	CallID   string                 `json:"callId"`
	Instance string                 `json:"instance"`
	Audio    ConnectedAudioEvidence `json:"audio"`
}

type CallCheck struct {
	Rule        string                 `json:"rule"`
	Passed      bool                   `json:"passed"`
	Calls       int                    `json:"calls"`
	PassedCalls int                    `json:"passedCalls"`
	Failures    []CallFailure          `json:"failures"`
	Reason      string                 `json:"reason,omitempty"`
	Links       []CallLegLink          `json:"links,omitempty"`
	Transfers   []TransferEvidence     `json:"transfers,omitempty"`
	RingGroups  []RingGroupEvidence    `json:"ringGroups,omitempty"`
	PRACKs      []PRACKEvidence        `json:"pracks,omitempty"`
	Sessions    []SessionTimerEvidence `json:"sessions,omitempty"`
	NATs        []NATEvidence          `json:"nats,omitempty"`
	Audio       []CallAudioEvidence    `json:"audio,omitempty"`
}

type Message struct {
	Direction string `json:"direction"`
	Code      int    `json:"code"`
	Reason    string `json:"reason"`
	CallID    string `json:"callId"`
	Instance  string `json:"instance"`
	Time      string `json:"time"`
}

type Result struct {
	Passed         bool                 `json:"passed"`
	Execution      string               `json:"execution"`
	Error          string               `json:"error,omitempty"`
	Checks         []Check              `json:"checks"`
	Evidence       map[string][]Message `json:"evidence"`
	Metrics        Metrics              `json:"metrics"`
	Gates          []GateCheck          `json:"gates"`
	CallChecks     []CallCheck          `json:"callChecks,omitempty"`
	ProtocolChecks []ProtocolProblem    `json:"protocolChecks,omitempty"`
}

type observation struct {
	codes    []int
	messages []Message
	hasSent  bool
}

type Tracker struct {
	expectations    []Expectation
	callSequences   []callSequenceTracker
	trackCallAudio  bool
	legLinks        legLinkTracker
	transfers       transferTracker
	ringGroups      ringGroupTracker
	pracks          prackTracker
	sessionTimers   sessionTimerTracker
	observations    map[string]*observation
	captureEvidence bool
	metrics         metricTracker
	rtp             rtpquality.Aggregate
	protocol        protocolTracker
}

func NewTracker(expectations []Expectation, captureEvidence bool) *Tracker {
	t := &Tracker{expectations: expectations, captureEvidence: captureEvidence, observations: make(map[string]*observation)}
	for _, want := range expectations {
		if want.sequence != nil {
			t.callSequences = append(t.callSequences, newCallSequenceTracker(want.sequence))
			t.trackCallAudio = t.trackCallAudio || want.sequence.audio
			continue
		}
		if want.link != nil {
			t.legLinks.rules = append(t.legLinks.rules, want.link)
			t.legLinks.trackAudio = t.legLinks.trackAudio || want.link.audio
			t.legLinks.resumeAudio.enabled = t.legLinks.resumeAudio.enabled || want.link.resume
			t.legLinks.routing.enabled = t.legLinks.routing.enabled || len(want.link.routing) > 0
			t.legLinks.nat.enabled = t.legLinks.nat.enabled || want.link.nat
			continue
		}
		if want.transfer != nil {
			t.transfers.rules = append(t.transfers.rules, want.transfer)
			t.legLinks.trackAudio = true
			continue
		}
		if want.ringGroup != nil {
			t.ringGroups.rules = append(t.ringGroups.rules, want.ringGroup)
			t.legLinks.trackGroupInvites = true
			continue
		}
		if want.prack != nil {
			t.pracks.rules = append(t.pracks.rules, want.prack)
			continue
		}
		if want.sessionTimer != nil {
			t.sessionTimers.rules = append(t.sessionTimers.rules, want.sessionTimer)
			continue
		}
		if t.observations[want.Method] == nil {
			t.observations[want.Method] = &observation{codes: []int{}}
		}
	}
	return t
}

func (t *Tracker) Observe(event map[string]any) {
	if event["dialogSelected"] == true {
		t.observeCallAudio(event)
		return
	}
	if event["source"] == "early-media" {
		t.observeEarlyMedia(event)
		return
	}
	if sample, ok := event["rtpQuality"].(rtpquality.Sample); ok {
		t.rtp.Add(sample)
		t.observeCallAudio(event)
		t.legLinks.observeAudio(event)
		t.legLinks.nat.observeAudio(event)
		return
	}
	if event["source"] != "sip" {
		return
	}
	msg, _ := event["sipMessage"].(map[string]any)
	method, _ := msg["method"].(string)
	t.protocol.observe(event, msg)
	t.metrics.observe(event, msg, method)
	t.observeCallSequences(event, msg, method)
	t.legLinks.observe(event, msg, method)
	t.transfers.observe(event, msg, method)
	t.ringGroups.observe(event, msg, method)
	t.pracks.observe(event, msg, method)
	t.sessionTimers.observe(event, msg, method)
	o := t.observations[method]
	if o == nil {
		return
	}
	direction, _ := msg["direction"].(string)
	kind, _ := msg["messageType"].(string)
	code := 0
	switch {
	case direction == "received" && kind == "response":
		code, _ = msg["responseCode"].(int)
		if code < 100 || code > 699 || slices.Contains(o.codes, code) {
			return
		}
		o.codes = append(o.codes, code)
	case t.captureEvidence && direction == "sent" && kind == "request" && !o.hasSent:
		o.hasSent = true
	default:
		return
	}
	if t.captureEvidence {
		evidence := Message{Direction: direction, Code: code}
		evidence.Reason, _ = msg["reasonPhrase"].(string)
		evidence.CallID, _ = msg["callId"].(string)
		evidence.Instance, _ = event["instanceLabel"].(string)
		if evidence.Instance == "" {
			evidence.Instance, _ = event["instanceId"].(string)
		}
		if ts, ok := event["timestamp"].(int64); ok && ts != 0 {
			evidence.Time = time.UnixMilli(ts).UTC().Format(time.RFC3339Nano)
		}
		o.messages = append(o.messages, evidence)
	}
}

type callFailureSink func(CallFailure)

func (observe callFailureSink) record(check *CallCheck, failure CallFailure) {
	if observe != nil {
		observe(failure)
	}
	if len(check.Failures) < maxCallFailureSamples {
		check.Failures = append(check.Failures, failure)
	}
}

func (t *Tracker) Finish(execution, reason string, gates []Gate) Result {
	return t.FinishWithCallFailures(execution, reason, gates, nil)
}

func (t *Tracker) FinishWithCallFailures(execution, reason string, gates []Gate, observe func(CallFailure)) Result {
	result := Result{Passed: execution == "completed", Execution: execution, Error: reason, Checks: []Check{}, Gates: []GateCheck{}}
	if t == nil {
		return result
	}
	result.Metrics = t.metrics.finish()
	result.Metrics.RTP = t.rtp.Metrics()
	result.Metrics.SIPMessages, result.Metrics.SIPProblems, result.ProtocolChecks = t.protocol.finish()
	result.Metrics.ProtocolKindsDropped = t.protocol.dropped
	for _, gate := range gates {
		check := gate.evaluate(result.Metrics, t.metrics.tlsConnections)
		result.Passed = result.Passed && check.Passed
		result.Gates = append(result.Gates, check)
	}
	result.Checks = make([]Check, 0, len(t.expectations)-len(t.callSequences)-len(t.legLinks.rules)-len(t.transfers.rules)-len(t.ringGroups.rules)-len(t.pracks.rules)-len(t.sessionTimers.rules))
	for _, want := range t.expectations {
		if want.sequence != nil || want.link != nil || want.transfer != nil || want.ringGroup != nil || want.prack != nil || want.sessionTimer != nil {
			continue
		}
		seen := t.observations[want.Method].codes
		check := Check{Method: want.Method, Code: want.Code, ObservedCodes: seen, Passed: slices.Contains(seen, want.Code)}
		if !check.Passed {
			result.Passed = false
			if len(seen) == 0 {
				check.Reason = fmt.Sprintf("expected %s %d; no received %s responses", want.Method, want.Code, want.Method)
			} else {
				check.Reason = fmt.Sprintf("expected %s %d; received codes %v", want.Method, want.Code, seen)
			}
		}
		result.Checks = append(result.Checks, check)
	}
	for i := range t.callSequences {
		check := t.callSequences[i].result(observe)
		result.Passed = result.Passed && check.Passed
		result.CallChecks = append(result.CallChecks, check)
	}
	t.legLinks.finish(&result, observe)
	t.transfers.finish(&result, t.legLinks.audio, observe)
	t.ringGroups.finish(&result, t.legLinks.invites, observe)
	t.pracks.finish(&result, observe)
	t.sessionTimers.finish(&result, observe)
	if t.captureEvidence {
		result.Evidence = make(map[string][]Message, len(t.observations))
		for method, o := range t.observations {
			result.Evidence[method] = o.messages
		}
	}
	return result
}
