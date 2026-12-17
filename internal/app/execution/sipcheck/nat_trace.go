package sipcheck

import (
	"net/netip"

	"teleflow/internal/core/execution/ports"
)

type natRegisterID struct {
	callID string
	callTransaction
}

type natRegisterAttempt struct {
	label             string
	request, response ports.NATRegisterTrace
	sent, accepted    int64
}

type natInviteAttempt struct {
	order    int64
	invite   linkInvite
	answers  map[string]int64
	conflict bool
}

type natACK struct {
	cseq uint32
	tag  string
}

type natLegTrace struct {
	invites map[callTransaction]natInviteAttempt
	acks    map[natACK]int64
}

type natMediaID struct {
	linkInviteID
	toTag string
}

type natMediaWindows struct {
	audio connectedAudioWindows
	trace ports.NATMediaTrace
}

type natTracker struct {
	enabled       bool
	registrations map[string]map[natRegisterID]natRegisterAttempt
	legs          map[linkInviteID]*natLegTrace
	media         map[natMediaID]natMediaWindows
}

func (t *natTracker) observe(event, msg map[string]any, method string) {
	if !t.enabled || (method != "REGISTER" && method != "INVITE" && method != "ACK") || event["scenarioCleanup"] == true {
		return
	}
	instance, _ := event["instanceId"].(string)
	label, _ := event["instanceLabel"].(string)
	callID, _ := msg["callId"].(string)
	branch, _ := msg["branch"].(string)
	cseq, hasCSeq := msg["cseq"].(uint32)
	order, _ := event["sequence"].(int64)
	direction, _ := msg["direction"].(string)
	if instance == "" || callID == "" || branch == "" || !hasCSeq || order <= 0 || (direction != "sent" && direction != "received") {
		return
	}
	kind, _ := msg["messageType"].(string)
	code, _ := msg["responseCode"].(int)
	tx := callTransaction{branch: branch, seq: cseq}
	if method == "REGISTER" {
		trace, ok := msg["natRegister"].(ports.NATRegisterTrace)
		if !ok {
			return
		}
		t.register(instance, label, natRegisterID{callID: callID, callTransaction: tx}, kind, direction, order, code, trace)
		return
	}
	fromTag, _ := msg["fromTag"].(string)
	toTag, _ := msg["toTag"].(string)
	if fromTag == "" || (kind == "request" && method == "INVITE" && toTag != "") {
		return
	}
	inbound := direction == "received"
	if kind == "response" {
		if method != "INVITE" || code < 200 || code >= 300 || toTag == "" {
			return
		}
		inbound = !inbound
	} else if kind != "request" || (method == "ACK" && toTag == "") {
		return
	}
	id := linkInviteID{instance: instance, callID: callID, fromTag: fromTag, inbound: inbound}
	leg := t.legs[id]
	if leg == nil {
		if t.legs == nil {
			t.legs = make(map[linkInviteID]*natLegTrace)
		}
		leg = &natLegTrace{invites: make(map[callTransaction]natInviteAttempt)}
		t.legs[id] = leg
	}
	if method == "ACK" {
		if leg.acks == nil {
			leg.acks = make(map[natACK]int64)
		}
		key := natACK{cseq: cseq, tag: toTag}
		if order > leg.acks[key] {
			leg.acks[key] = order
		}
		return
	}
	invite := leg.invites[tx]
	if kind == "request" {
		seen := linkInvite{linkInviteID: id}
		seen.token, _ = msg["correlationToken"].(string)
		seen.ani, _ = msg["from"].(string)
		seen.target, _ = msg["to"].(string)
		if invite.order != 0 && invite.invite != seen {
			invite.conflict = true
		}
		if invite.order == 0 || order < invite.order {
			invite.order, invite.invite = order, seen
		}
	} else {
		if invite.answers == nil {
			invite.answers = make(map[string]int64)
		}
		if old := invite.answers[toTag]; old == 0 || order < old {
			invite.answers[toTag] = order
		}
	}
	leg.invites[tx] = invite
}

func (t *natTracker) register(instance, label string, id natRegisterID, kind, direction string, order int64, code int, trace ports.NATRegisterTrace) {
	request := kind == "request" && direction == "sent"
	response := kind == "response" && direction == "received" && code >= 200 && code < 300
	if !request && !response {
		return
	}
	if t.registrations == nil {
		t.registrations = make(map[string]map[natRegisterID]natRegisterAttempt)
	}
	attempts := t.registrations[instance]
	if attempts == nil {
		attempts = make(map[natRegisterID]natRegisterAttempt)
		t.registrations[instance] = attempts
	}
	attempt := attempts[id]
	if request && (attempt.sent == 0 || order < attempt.sent) {
		attempt.label, attempt.request, attempt.sent = label, trace, order
	} else if response && (attempt.accepted == 0 || order < attempt.accepted) {
		attempt.response, attempt.accepted = trace, order
	}
	attempts[id] = attempt
}

func (t *natTracker) registration(receiver, instance string, before int64) *NATRegistrationEvidence {
	if instance == "" && t.registrations[receiver] != nil {
		instance = receiver
	}
	if instance == "" {
		for id, attempts := range t.registrations {
			for _, attempt := range attempts {
				if attempt.label != receiver {
					continue
				}
				if instance != "" && instance != id {
					return nil
				}
				instance = id
				break
			}
		}
	}
	var latest natRegisterAttempt
	var callID string
	for id, attempt := range t.registrations[instance] {
		if attempt.sent > 0 && attempt.accepted > attempt.sent && attempt.accepted < before && attempt.accepted > latest.accepted {
			latest, callID = attempt, id.callID
		}
	}
	if callID == "" || latest.request.Removing || latest.request.Contact == "" {
		return nil
	}
	e := &NATRegistrationEvidence{
		CallID: callID, Contact: latest.request.Contact, SentBy: latest.request.SentBy, LocalSocket: latest.request.LocalSocket, Mapped: latest.response.Mapped,
		Status: "unobserved",
	}
	local, localErr := netip.ParseAddrPort(e.LocalSocket)
	mapped, mappedErr := netip.ParseAddrPort(e.Mapped)
	if localErr == nil && mappedErr == nil && !mapped.Addr().IsUnspecified() {
		switch {
		case local.Port() != mapped.Port():
			e.Status = "translated"
		case !local.Addr().IsUnspecified():
			if local.Addr().Unmap() == mapped.Addr().Unmap() {
				e.Status = "unchanged"
			} else {
				e.Status = "translated"
			}
		}
	}
	return e
}

func (t *natTracker) confirmed(leg linkInvite, mode linkMode) (string, string) {
	trace := t.legs[leg.linkInviteID]
	if trace == nil {
		return "", ""
	}
	var tag, target string
	for tx, attempt := range trace.invites {
		if attempt.order == 0 {
			continue
		}
		for toTag, answer := range attempt.answers {
			if tag != "" || attempt.conflict || attempt.invite.key(mode) != leg.key(mode) ||
				answer <= attempt.order || trace.acks[natACK{cseq: tx.seq, tag: toTag}] <= answer {
				return "", ""
			}
			tag, target = toTag, attempt.invite.target
		}
	}
	return tag, target
}

func (t *natTracker) firstInvite(leg linkInvite) int64 {
	trace := t.legs[leg.linkInviteID]
	if trace == nil {
		return 0
	}
	var order int64
	for _, attempt := range trace.invites {
		if attempt.order > 0 && (order == 0 || attempt.order < order) {
			order = attempt.order
		}
	}
	return order
}

func (t *natTracker) observeAudio(event map[string]any) {
	if !t.enabled {
		return
	}
	trace, ok := event["natMedia"].(ports.NATMediaTrace)
	audio, hasAudio := event["connectedAudio"].(ports.ConnectedAudioSample)
	id, hasID := audioInviteID(event)
	tag, _ := event["sipToTag"].(string)
	if !ok || !hasAudio || !hasID || tag == "" {
		return
	}
	if t.media == nil {
		t.media = make(map[natMediaID]natMediaWindows)
	}
	key := natMediaID{id, tag}
	window := t.media[key]
	before := window.audio.best
	window.audio.add(audio)
	if window.audio.count == 1 || window.audio.best != before ||
		(audio == window.audio.best && trace.UnexpectedPackets > window.trace.UnexpectedPackets) {
		window.trace = trace
	}
	t.media[key] = window
}

func (w natMediaWindows) evidence() (NATMediaEvidence, string) {
	audio, problem := w.audio.evidence()
	if problem != "" && w.trace.UnexpectedPackets > 0 && audio.AudioPackets == 0 {
		problem = "G.711 RTP arrived only from an unexpected source, not the negotiated SDP endpoint"
	}
	evidence := NATMediaEvidence{Audio: audio, ExpectedSource: w.trace.ExpectedSource, UnexpectedSource: w.trace.UnexpectedSource}
	if w.audio.count != 0 {
		evidence.UnexpectedPackets = &w.trace.UnexpectedPackets
	}
	return evidence, problem
}
