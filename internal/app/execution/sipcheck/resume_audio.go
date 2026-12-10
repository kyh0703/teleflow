package sipcheck

import (
	"cmp"
	"fmt"
	"slices"

	"teleflow/internal/core/execution/ports"
)

type resumeCallKey struct{ instance, callID string }

type resumeDialogKey struct {
	linkInviteID
	toTag string
}

type resumeAudioWindow struct {
	sample   ports.ConnectedAudioSample
	startSeq int64
	readyAt  int64
}

type resumeExchangeKey struct {
	fromTag, toTag string
	cseq           uint32
	inbound        bool
}

type resumeTransactionKey struct {
	resumeExchangeKey
	branch string
}

type resumeWirePacket struct {
	resumeTransactionKey
	seq, at      int64
	method, mode string
	code         int
}

type resumeExchange struct {
	key     resumeExchangeKey
	offer   string
	answer  string
	initial bool
	ackSeq  int64
	ackAt   int64
}

type resumeAudioTracker struct {
	enabled bool
	packets map[resumeCallKey][]resumeWirePacket
	windows map[resumeDialogKey][]resumeAudioWindow
}

func RequiresResumeAudio(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool { return e.link != nil && e.link.resume })
}

func (t *resumeAudioTracker) observe(event, msg map[string]any, method string) {
	if !t.enabled || (method != "INVITE" && method != "ACK") {
		return
	}
	var p resumeWirePacket
	p.method = method
	instance, _ := event["instanceId"].(string)
	callID, _ := msg["callId"].(string)
	p.seq, _ = event["sequence"].(int64)
	p.at, _ = event["timestamp"].(int64)
	p.branch, _ = msg["branch"].(string)
	p.fromTag, _ = msg["fromTag"].(string)
	p.toTag, _ = msg["toTag"].(string)
	p.mode, _ = msg["audioDirection"].(string)
	direction, _ := msg["direction"].(string)
	kind, _ := msg["messageType"].(string)
	cseq, hasCSeq := msg["cseq"].(uint32)
	if instance == "" || callID == "" || p.seq <= 0 || p.fromTag == "" || p.branch == "" || !hasCSeq ||
		(direction != "received" && direction != "sent") {
		return
	}
	p.cseq, p.inbound = cseq, direction == "received"
	switch kind {
	case "response":
		p.code, _ = msg["responseCode"].(int)
		if method != "INVITE" || p.toTag == "" || p.code < 200 || p.code > 699 {
			return
		}
	case "request":
		if method == "ACK" && p.toTag == "" {
			return
		}
	default:
		return
	}
	if t.packets == nil {
		t.packets = make(map[resumeCallKey][]resumeWirePacket)
	}
	key := resumeCallKey{instance: instance, callID: callID}
	t.packets[key] = append(t.packets[key], p)
}

func (t *resumeAudioTracker) observeAudio(event map[string]any, sample ports.ConnectedAudioSample) {
	if !t.enabled {
		return
	}
	start, _ := event["audioStartedSequence"].(int64)
	if start <= 0 {
		return
	}
	key, ok := audioInviteID(event)
	toTag, _ := event["sipToTag"].(string)
	if !ok || toTag == "" {
		return
	}
	ready, _ := event["audioReadyAt"].(int64)
	if t.windows == nil {
		t.windows = make(map[resumeDialogKey][]resumeAudioWindow)
	}
	dialog := resumeDialogKey{linkInviteID: key, toTag: toTag}
	t.windows[dialog] = append(t.windows[dialog], resumeAudioWindow{sample: sample, startSeq: start, readyAt: ready})
}

func resumeExchanges(packets []resumeWirePacket) []resumeExchange {
	slices.SortFunc(packets, func(a, b resumeWirePacket) int { return cmp.Compare(a.seq, b.seq) })
	requests := make(map[resumeTransactionKey]resumeWirePacket)
	answers := make(map[resumeExchangeKey]resumeExchange)
	var result []resumeExchange
	for _, p := range packets {
		switch {
		case p.method == "ACK":
			answer, ok := answers[p.resumeExchangeKey]
			if ok && answer.ackSeq == 0 {
				answer.ackSeq, answer.ackAt = p.seq, p.at
				answers[p.resumeExchangeKey] = answer
				result = append(result, answer)
			}
		case p.code == 0:
			if _, exists := requests[p.resumeTransactionKey]; !exists {
				requests[p.resumeTransactionKey] = p
			}
		default:
			key := p.resumeTransactionKey
			key.inbound = !key.inbound
			request, ok := requests[key]
			if !ok {
				key.toTag = ""
				request, ok = requests[key]
			}
			if !ok {
				continue
			}
			ackKey := p.resumeExchangeKey
			ackKey.inbound = !ackKey.inbound
			if _, exists := answers[ackKey]; !exists && p.code < 300 {
				answers[ackKey] = resumeExchange{key: ackKey, offer: request.mode, answer: p.mode, initial: request.toTag == ""}
			}
		}
	}
	return result
}

func negotiatedHold(offer, answer string) bool {
	switch offer {
	case "sendonly":
		return answer == "recvonly" || answer == "inactive"
	case "recvonly":
		return answer == "sendonly" || answer == "inactive"
	case "inactive":
		return answer == "inactive"
	default:
		return false
	}
}

func (t *resumeAudioTracker) evaluate(leg linkInvite, limitMS int64) (ResumeAudioEvidence, *ConnectedAudioEvidence, string) {
	evidence := ResumeAudioEvidence{Status: "not-held"}
	if limitMS > 0 {
		evidence.LimitMS = &limitMS
	}
	var initial resumeExchange
	exchanges := resumeExchanges(t.packets[resumeCallKey{instance: leg.instance, callID: leg.callID}])
	for _, exchange := range exchanges {
		if !exchange.initial || exchange.key.fromTag != leg.fromTag || exchange.key.inbound != leg.inbound {
			continue
		}
		if initial.ackSeq != 0 && exchange.key.toTag != initial.key.toTag {
			evidence.Status = "ambiguous-dialog"
			return evidence, nil, "multiple initial dialog forks were acknowledged"
		}
		if initial.ackSeq == 0 {
			initial = exchange
		}
	}
	if initial.ackSeq == 0 {
		return evidence, nil, "no initial INVITE 2xx/ACK confirmed the dialog before hold"
	}
	var resume resumeExchange
	for _, exchange := range exchanges {
		if exchange.initial || exchange.ackSeq <= initial.ackSeq || !sameResumeDialog(exchange.key, initial.key) {
			continue
		}
		switch {
		case negotiatedHold(exchange.offer, exchange.answer):
			evidence.HoldOffer, evidence.HoldAnswer = exchange.offer, exchange.answer
			resume = resumeExchange{}
		case evidence.HoldOffer != "" && exchange.offer == "sendrecv" && exchange.answer == "sendrecv":
			if resume.ackSeq == 0 {
				resume = exchange
			}
		case exchange.offer != "" && exchange.answer != "":
			resume = resumeExchange{}
		}
	}
	if evidence.HoldOffer == "" {
		return evidence, nil, "no compatible hold SDP completed re-INVITE 2xx/ACK"
	}
	if resume.ackSeq == 0 {
		evidence.Status = "not-resumed"
		return evidence, nil, "no sendrecv offer and answer completed re-INVITE 2xx/ACK after hold"
	}
	evidence.ResumeOffer, evidence.ResumeAnswer = resume.offer, resume.answer
	var windows connectedAudioWindows
	var firstReady int64
	for _, window := range t.windows[resumeDialogKey{linkInviteID: leg.linkInviteID, toTag: initial.key.toTag}] {
		if window.startSeq <= resume.ackSeq {
			continue
		}
		windows.add(window.sample)
		if window.sample.G711 && window.sample.NonSilentPackets >= ports.MinConnectedAudioPackets && resume.ackAt > 0 && window.readyAt >= resume.ackAt &&
			(firstReady == 0 || window.readyAt < firstReady) {
			firstReady = window.readyAt
		}
	}
	audio, problem := windows.evidence()
	if audio.Status == "not-measured" {
		evidence.Status = "unmeasured"
		return evidence, &audio, "inbound RTP was not measured after resume ACK"
	}
	if problem != "" {
		evidence.Status = "audio-failed"
		return evidence, &audio, problem
	}
	if firstReady > 0 {
		elapsed := firstReady - resume.ackAt
		evidence.ElapsedMS = &elapsed
	}
	if limitMS > 0 {
		if evidence.ElapsedMS == nil {
			evidence.Status = "unavailable-timing"
			return evidence, &audio, "post-resume audio timing was unavailable"
		}
		if *evidence.ElapsedMS > limitMS {
			evidence.Status = "late"
			return evidence, &audio, fmt.Sprintf("audio recovery exceeded %d ms (%d ms measured)", limitMS, *evidence.ElapsedMS)
		}
	}
	evidence.Status = "recovered"
	return evidence, &audio, ""
}

func sameResumeDialog(a, b resumeExchangeKey) bool {
	if a.inbound == b.inbound {
		return a.fromTag == b.fromTag && a.toTag == b.toTag
	}
	return a.fromTag == b.toTag && a.toTag == b.fromTag
}

func (t *resumeAudioTracker) check(link *CallLegLink, origin, arrival linkInvite, limitMS int64) string {
	out, outAudio, outProblem := t.evaluate(origin, limitMS)
	in, inAudio, inProblem := t.evaluate(arrival, limitMS)
	link.OutboundResume, link.OutboundAudio = &out, outAudio
	link.InboundResume, link.InboundAudio = &in, inAudio
	switch {
	case outProblem != "" && inProblem != "":
		return fmt.Sprintf("Resume audio failed: %q: %s; %q: %s", origin.displayName(), outProblem, arrival.displayName(), inProblem)
	case outProblem != "":
		return fmt.Sprintf("Resume audio failed: %q: %s", origin.displayName(), outProblem)
	case inProblem != "":
		return fmt.Sprintf("Resume audio failed: %q: %s", arrival.displayName(), inProblem)
	default:
		return ""
	}
}
