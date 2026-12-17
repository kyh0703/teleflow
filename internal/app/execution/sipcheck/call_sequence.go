package sipcheck

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"
)

const maxCallFailureSamples = 10

type callDirection uint8

const (
	callTX callDirection = iota + 1
	callRX
)

func (d callDirection) String() string {
	if d == callTX {
		return "TX"
	}
	return "RX"
}

func (d callDirection) reverse() callDirection {
	if d == callTX {
		return callRX
	}
	return callTX
}

type callStep struct {
	direction callDirection
	method    string
	code      int
	limitMS   int64
	sdp       bool
	codec     string
}

func (s callStep) label() string {
	label := s.direction.String() + " " + s.method
	if s.code != 0 {
		label += "=" + strconv.Itoa(s.code)
	}
	if s.sdp {
		label += " SDP"
	}
	if s.codec != "" {
		label += "=" + s.codec
		return label
	}
	return label
}

type callSequence struct {
	rule  string
	steps []callStep
	audio bool
}

func parseCallSequence(raw string) (*callSequence, error) {
	parts := strings.Split(raw, "->")
	if len(parts) < 2 || len(parts) > 16 {
		return nil, errors.New("CALL needs 2 to 16 steps separated by ->")
	}
	sequence := &callSequence{steps: make([]callStep, 0, len(parts))}
	var rule strings.Builder
	rule.WriteString("CALL ")
	for i, part := range parts {
		message, duration, timed := strings.Cut(part, "<=")
		fields := strings.Fields(message)
		if len(fields) < 2 || len(fields) > 3 {
			return nil, fmt.Errorf("CALL step %d: use TX or RX followed by METHOD or METHOD=CODE", i+1)
		}
		var step callStep
		switch strings.ToUpper(fields[0]) {
		case "TX":
			step.direction = callTX
		case "RX":
			step.direction = callRX
		default:
			return nil, fmt.Errorf("CALL step %d: direction must be TX or RX", i+1)
		}
		method, code, response := strings.Cut(fields[1], "=")
		step.method = strings.ToUpper(method)
		if step.method == connectedAudioStep {
			if len(fields) != 2 || response || timed || step.direction != callRX || i != len(parts)-1 ||
				!initialAnswerAndACK(sequence.steps) {
				return nil, fmt.Errorf("CALL step %d: RX AUDIO must be the final step after an initial INVITE 2xx and its ACK, without a time limit", i+1)
			}
			sequence.audio = true
		} else if step.early() {
			last := len(sequence.steps) - 1
			if len(fields) != 2 || i != len(parts)-1 || last < 1 || sequence.steps[0].direction != callTX ||
				step.direction != callRX || sequence.steps[last].direction != callRX ||
				sequence.steps[last].method != "INVITE" || sequence.steps[last].code != 183 || !sequence.steps[last].sdp {
				return nil, fmt.Errorf("CALL step %d: RX %s must be the final step after RX INVITE=183 SDP in a TX INVITE rule", i+1, step.method)
			}
			if response {
				step.codec = strings.ToUpper(code)
				if !validMediaCodec(step.codec) || (step.method == earlyAudio && step.codec != "PCMU" && step.codec != "PCMA") {
					return nil, fmt.Errorf("CALL step %d: invalid early media codec; EARLY-AUDIO supports PCMU or PCMA", i+1)
				}
			}
		} else if !validMethod(step.method) {
			return nil, fmt.Errorf("CALL step %d: invalid SIP method", i+1)
		}
		if response && !step.early() {
			value, err := strconv.Atoi(code)
			if err != nil || len(code) != 3 || value < 100 || value > 699 {
				return nil, fmt.Errorf("CALL step %d: use a SIP response code from 100 to 699", i+1)
			}
			step.code = value
		}
		if len(fields) == 3 {
			qualifier, codec, hasCodec := strings.Cut(strings.ToUpper(fields[2]), "=")
			if step.method != "INVITE" || qualifier != "SDP" || (hasCodec && !validMediaCodec(codec)) {
				return nil, fmt.Errorf("CALL step %d: add SDP or SDP=CODEC to an INVITE step", i+1)
			}
			step.sdp, step.codec = true, codec
		}
		if i == 0 && (step.method != "INVITE" || step.code != 0 || timed) {
			return nil, errors.New("CALL must start with TX INVITE or RX INVITE, without a time limit")
		}
		if timed {
			delay, err := time.ParseDuration(strings.TrimSpace(duration))
			if err != nil || delay <= 0 || delay%time.Millisecond != 0 {
				return nil, fmt.Errorf("CALL step %d: use a positive whole-millisecond time limit such as 1500ms", i+1)
			}
			step.limitMS = delay.Milliseconds()
		}
		if i > 0 {
			rule.WriteString(" -> ")
		}
		rule.WriteString(step.label())
		if timed {
			fmt.Fprintf(&rule, " <= %dms", step.limitMS)
		}
		sequence.steps = append(sequence.steps, step)
	}
	sequence.rule = rule.String()
	return sequence, nil
}

type callRequestKey struct {
	method    string
	direction callDirection
}

type callTransaction struct {
	branch string
	seq    uint32
}

type observedRequest struct {
	tx       callTransaction
	final    int
	finalTag string
}

type callPacket struct {
	callRequestKey
	callTransaction
	code        int
	remoteTag   string
	fromTag     string
	toTag       string
	audioCodecs string
}

func (p callPacket) requestKey() callRequestKey {
	key := p.callRequestKey
	if p.code != 0 {
		key.direction = key.direction.reverse()
	}
	return key
}

func (p callPacket) label() string {
	return (callStep{direction: p.direction, method: p.method, code: p.code}).label()
}

type callProgress struct {
	matched    []callPacket
	requests   map[callRequestKey]observedRequest
	initial    callTransaction
	lastAt     int64
	failure    *CallFailure
	pendingSDP *CallFailure
}

type callObservation struct {
	callID     string
	instance   string
	peerTag    string
	common     callProgress
	forks      map[string]*callProgress
	passed     bool
	earlyMedia []earlyMediaSample
	audio      *callAudioObservation
}

type callSequenceTracker struct {
	sequence  *callSequence
	byLeg     map[callKey]*callObservation
	order     []*callObservation
	responses map[string]bool
	passed    int
}

func newCallSequenceTracker(sequence *callSequence) callSequenceTracker {
	tracked := callSequenceTracker{sequence: sequence, responses: map[string]bool{"INVITE": true}}
	for _, step := range sequence.steps {
		if step.code != 0 {
			tracked.responses[step.method] = true
		}
	}
	return tracked
}

func (t *Tracker) observeCallSequences(event, msg map[string]any, method string) {
	if len(t.callSequences) == 0 || method == "" {
		return
	}
	id, _ := msg["callId"].(string)
	instance, _ := event["instanceId"].(string)
	branch, _ := msg["branch"].(string)
	seq, hasSeq := msg["cseq"].(uint32)
	if id == "" || instance == "" || branch == "" || !hasSeq {
		return
	}
	var dir callDirection
	switch msg["direction"] {
	case "sent":
		dir = callTX
	case "received":
		dir = callRX
	default:
		return
	}
	p := callPacket{callRequestKey: callRequestKey{method, dir}, callTransaction: callTransaction{branch, seq}}
	switch msg["messageType"] {
	case "request":
	case "response":
		p.code, _ = msg["responseCode"].(int)
		if p.code < 100 || p.code > 699 {
			return
		}
	default:
		return
	}
	if p.requestKey().direction == callRX {
		p.remoteTag, _ = msg["fromTag"].(string)
	} else {
		p.remoteTag, _ = msg["toTag"].(string)
	}
	if t.trackCallAudio {
		p.fromTag, _ = msg["fromTag"].(string)
		p.toTag, _ = msg["toTag"].(string)
	}
	p.audioCodecs, _ = msg["audioCodecs"].(string)
	inDialog, _ := msg["inDialog"].(bool)
	initial := p.code == 0 && p.method == "INVITE" && !inDialog
	at, _ := event["timestamp"].(int64)
	label, _ := event["instanceLabel"].(string)
	if label == "" {
		label = instance
	}
	for i := range t.callSequences {
		t.callSequences[i].observe(callKey{instance, id}, label, p, initial, at)
	}
}

func (t *callSequenceTracker) observe(leg callKey, label string, p callPacket, initial bool, at int64) {
	steps := t.sequence.steps
	call := t.byLeg[leg]
	if call == nil {
		if !initial || p.direction != steps[0].direction {
			return
		}
		if t.byLeg == nil {
			t.byLeg = make(map[callKey]*callObservation)
		}
		call = &callObservation{
			callID: leg.callID, instance: label, peerTag: p.remoteTag,
			common: callProgress{initial: p.callTransaction, requests: map[callRequestKey]observedRequest{
				p.requestKey(): {tx: p.callTransaction},
			}},
		}
		if t.sequence.audio {
			call.audio = &callAudioObservation{fromTag: p.fromTag}
		}
		if call.common.acceptSDP(steps[0], p) {
			call.common.advance(p, at)
		}
		t.byLeg[leg] = call
		t.order = append(t.order, call)
		return
	}
	if call.passed {
		return
	}
	if call.audio != nil && p.method == "INVITE" && p.code >= 200 && p.code < 300 &&
		p.direction != steps[0].direction && p.callTransaction == call.common.initial && p.fromTag == call.audio.fromTag && p.toTag != "" {
		call.audio.answer.add(p.audioDialog())
	}
	if steps[0].direction == callRX {
		if call.peerTag != "" && p.remoteTag != "" && call.peerTag != p.remoteTag {
			return
		}
		if t.advanceCandidate(&call.common, p, initial, at) {
			t.pass(call)
		}
		return
	}

	if p.remoteTag == "" || call.common.isSharedInviteTraffic(p) {
		if t.advanceCandidate(&call.common, p, initial, at) {
			t.pass(call)
			return
		}
		for _, candidate := range call.forks {
			if t.advanceCandidate(candidate, p, initial, at) {
				t.pass(call)
				return
			}
		}
		return
	}

	candidate := call.forks[p.remoteTag]
	if candidate == nil {
		if p.direction != callRX || p.method != "INVITE" || p.code == 0 || p.callTransaction != call.common.initial {
			return
		}
		if call.forks == nil {
			call.forks = make(map[string]*callProgress)
		}
		fork := call.common
		fork.matched = slices.Clone(fork.matched)
		fork.requests = maps.Clone(fork.requests)
		candidate = &fork
		call.forks[p.remoteTag] = candidate
	}
	if t.advanceCandidate(candidate, p, initial, at) {
		t.pass(call)
	}
}

func (t *callSequenceTracker) pass(call *callObservation) {
	t.passed++
	call.passed = true
	call.common = callProgress{}
	call.forks = nil
}

func (s *callProgress) isSharedInviteTraffic(p callPacket) bool {
	switch {
	case p.method == "INVITE" && p.direction == callRX && p.callTransaction == s.initial:
		return p.code == 100 || p.code == 401 || p.code == 407
	case p.method == "ACK" && p.direction == callTX && p.code == 0:
		return s.isChallengeACK(p)
	default:
		return false
	}
}

func (t *callSequenceTracker) advanceCandidate(s *callProgress, p callPacket, initial bool, at int64) bool {
	if s.failure != nil {
		return false
	}
	steps := t.sequence.steps
	key := p.requestKey()
	if p.code != 0 {
		req, found := s.requests[key]
		if !found || req.tx != p.callTransaction {
			return false
		}
		if p.method == "INVITE" && p.code >= 200 {
			req.final, req.finalTag = p.code, p.remoteTag
			s.requests[key] = req
		}
	} else {
		if p.method == "ACK" && !s.matchesInviteACK(p) {
			return false
		}
		if t.responses[p.method] {
			if previous, exists := s.requests[key]; !exists || p.seq > previous.tx.seq {
				s.requests[key] = observedRequest{tx: p.callTransaction}
			}
		}
		if initial {
			if p.direction == steps[0].direction && p.seq > s.initial.seq {
				s.initial = p.callTransaction
			}
			return false
		}
	}
	if slices.Contains(s.matched, p) {
		return false
	}
	step := steps[len(s.matched)]
	if t.sequence.audio && len(s.matched) == len(steps)-2 && p.method == "ACK" {
		answer := s.matched[len(s.matched)-1]
		if answer.callTransaction != s.initial || p.fromTag == "" || p.toTag == "" || p.audioDialog() != answer.audioDialog() ||
			p.fromTag != answer.fromTag {
			return false
		}
	}
	if !s.matches(step, p) {
		if step.method == "INVITE" && step.code >= 200 && p.code >= 200 && p.code != 401 && p.code != 407 && p.code != 422 {
			final := step
			final.code = p.code
			if s.matches(final, p) {
				s.failure = &CallFailure{Step: step.label(), Observed: p.label(), Reason: "Unexpected final INVITE response"}
				return false
			}
		}
		for _, later := range steps[len(s.matched)+1:] {
			if s.matches(later, p) {
				s.failure = &CallFailure{Step: step.label(), Observed: p.label(), Reason: "SIP message arrived out of order"}
				break
			}
		}
		return false
	}
	if !s.acceptSDP(step, p) {
		return false
	}
	if step.limitMS != 0 {
		if s.lastAt == 0 || at == 0 || at < s.lastAt {
			s.failure = &CallFailure{Step: step.label(), Observed: p.label(), LimitMS: &step.limitMS, Reason: "Valid timestamps were not available for both steps"}
			return false
		}
		elapsed := at - s.lastAt
		if elapsed > step.limitMS {
			s.failure = &CallFailure{Step: step.label(), Observed: p.label(), ElapsedMS: &elapsed, LimitMS: &step.limitMS, Reason: "Time since the previous SIP step exceeded its limit"}
			return false
		}
	}
	s.advance(p, at)
	return len(s.matched) == len(steps)
}

func (s *callProgress) matches(step callStep, p callPacket) bool {
	if step.method == connectedAudioStep {
		return false
	}
	if step.direction != p.direction || step.method != p.method || step.code != p.code {
		return false
	}
	if p.code == 0 {
		return true
	}
	key := p.requestKey()
	for i := len(s.matched) - 1; i >= 0; i-- {
		request := s.matched[i]
		if request.code != 0 || request.callRequestKey != key {
			continue
		}
		if i == 0 {
			return s.initial == p.callTransaction
		}
		return request.callTransaction == p.callTransaction
	}
	return true
}

func (s *callProgress) isChallengeACK(p callPacket) bool {
	inv, found := s.requests[callRequestKey{"INVITE", p.direction}]
	return found && inv.tx.seq == p.seq && p.remoteTag == inv.finalTag && (inv.final == 401 || inv.final == 407)
}

func (s *callProgress) matchesInviteACK(p callPacket) bool {
	inv, found := s.requests[callRequestKey{"INVITE", p.direction}]
	if !found || inv.tx.seq != p.seq {
		return false
	}
	if inv.final != 401 && inv.final != 407 {
		return true
	}
	last := s.matched[len(s.matched)-1]
	return last.method == "INVITE" && last.code == inv.final && last.callTransaction == inv.tx && p.remoteTag == inv.finalTag
}

func (s *callProgress) advance(packet callPacket, at int64) {
	s.matched = append(s.matched, packet)
	s.lastAt = at
	s.pendingSDP = nil
}

func (call *callObservation) evaluateCandidate(candidate *callProgress, steps []callStep) (CallFailure, bool) {
	var failure CallFailure
	switch {
	case candidate.failure != nil:
		failure = *candidate.failure
	case candidate.pendingSDP != nil:
		failure = *candidate.pendingSDP
	default:
		next := steps[len(candidate.matched)]
		if next.early() {
			var passed bool
			failure, passed = checkEarlyMedia(next, candidate.matched[len(candidate.matched)-1], call.earlyMedia)
			if passed {
				return CallFailure{}, true
			}
		} else {
			failure = CallFailure{Step: next.label(), Reason: "Expected SIP step was not observed"}
		}
	}
	failure.CallID, failure.Instance = call.callID, call.instance
	return failure, false
}

func (call *callObservation) evaluate(steps []callStep) (CallFailure, bool) {
	best, bestTag := &call.common, ""
	failure, passed := call.evaluateCandidate(best, steps)
	if passed {
		return CallFailure{}, true
	}
	for tag, candidate := range call.forks {
		nextFailure, passed := call.evaluateCandidate(candidate, steps)
		if passed {
			return CallFailure{}, true
		}
		matchCount, bestCount := len(candidate.matched), len(best.matched)
		hasEvidence := candidate.failure != nil || candidate.pendingSDP != nil
		bestHasEvidence := best.failure != nil || best.pendingSDP != nil
		if matchCount > bestCount || (matchCount == bestCount &&
			((hasEvidence && !bestHasEvidence) ||
				(hasEvidence == bestHasEvidence && bestTag != "" && tag < bestTag))) {
			best, bestTag, failure = candidate, tag, nextFailure
		}
	}
	return failure, false
}

func (t *callSequenceTracker) result(observe callFailureSink) CallCheck {
	check := CallCheck{Rule: t.sequence.rule, Calls: len(t.byLeg), PassedCalls: t.passed}
	early := t.sequence.steps[len(t.sequence.steps)-1].early()
	for _, call := range t.order {
		if call.passed {
			continue
		}
		if observe == nil && !early && !t.sequence.audio && len(check.Failures) >= maxCallFailureSamples {
			break
		}
		var failure CallFailure
		var ok bool
		if t.sequence.audio {
			failure, ok = t.evaluateAudio(call, &check)
		} else {
			failure, ok = call.evaluate(t.sequence.steps)
		}
		if ok {
			check.PassedCalls++
		} else {
			observe.record(&check, failure)
		}
	}
	if check.Calls == 0 {
		check.Reason = "No calls started with " + t.sequence.steps[0].label()
	}
	check.Passed = check.Calls > 0 && check.PassedCalls == check.Calls
	return check
}
