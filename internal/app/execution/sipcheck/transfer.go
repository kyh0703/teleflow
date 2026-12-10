package sipcheck

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

var transferSyntax = regexp.MustCompile(`(?i)^` + linkSelector + `\s+VIA\s+` + linkSelector + `\s+TO\s+` + linkSelector + `\s+NUMBER\s+([0-9A-Za-z*#+._-]+)$`)

type transferRule struct{ transferor, peer, target, number string }

func parseTransfer(raw string) (*transferRule, error) {
	parts := transferSyntax.FindStringSubmatch(strings.TrimSpace(raw))
	if parts == nil {
		return nil, errors.New(`expected TRANSFER "Transferor" VIA "Peer" TO "Target" NUMBER 300`)
	}
	var r transferRule
	for i, dst := range []*string{&r.transferor, &r.peer, &r.target, &r.number} {
		value := parts[i+1]
		if strings.HasPrefix(value, `"`) {
			var err error
			value, err = strconv.Unquote(value)
			if err != nil {
				return nil, errors.New("invalid quoted TRANSFER selector")
			}
		}
		if strings.TrimSpace(value) == "" || strings.ContainsAny(value, "\r\n\x00") {
			return nil, errors.New("TRANSFER requires nonempty instance selectors and target number")
		}
		*dst = value
	}
	if r.transferor == r.peer || r.transferor == r.target || r.peer == r.target {
		return nil, errors.New("TRANSFER requires three different instances")
	}
	return &r, nil
}

func RequiresTransferChecks(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool { return e.transfer != nil })
}

type transferCallKey struct{ instance, id string }

type transferTags struct{ from, to string }

func (t transferTags) reverses(other transferTags) bool {
	return t.from != "" && t.to != "" && t.from == other.to && t.to == other.from
}

func (t transferTags) sameDialog(other transferTags) bool {
	return (t.from != "" && t.to != "" && t == other) || t.reverses(other)
}

type transferReplacement struct {
	id   string
	tags transferTags
}

type transferPacket struct {
	callTransaction
	tags         transferTags
	replace      transferReplacement
	method       string
	token        string
	number       string
	order        int
	code, notify int
	notifyID     uint32
	hasNotifyID  bool
	inbound      bool
}

type transferLeg struct {
	key   transferCallKey
	label string
	transferPacket
}

func (l transferLeg) matches(selector string) bool {
	return l.key.instance == selector || l.label == selector
}

func (l transferLeg) audioKey() linkInviteID {
	return linkInviteID{instance: l.key.instance, callID: l.key.id, fromTag: l.tags.from, inbound: l.inbound}
}

type transferTracker struct {
	rules   []*transferRule
	packets map[transferCallKey][]transferPacket
	refers  []transferLeg
	peers   map[string][]transferLeg
	invites map[string][]transferLeg
	order   int
}

func (t *transferTracker) observe(event, msg map[string]any, method string) {
	if len(t.rules) == 0 || event["scenarioCleanup"] == true {
		return
	}
	switch method {
	case "REFER", "NOTIFY", "INVITE", "ACK", "BYE":
	default:
		return
	}
	var key transferCallKey
	key.instance, _ = event["instanceId"].(string)
	key.id, _ = msg["callId"].(string)
	dir, _ := msg["direction"].(string)
	kind, _ := msg["messageType"].(string)
	seq, hasSeq := msg["cseq"].(uint32)
	branch, _ := msg["branch"].(string)
	if key.instance == "" || key.id == "" || !hasSeq || branch == "" ||
		(dir != "sent" && dir != "received") || (kind != "request" && kind != "response") {
		return
	}
	p := transferPacket{callTransaction: callTransaction{branch: branch, seq: seq}, method: method, inbound: dir == "received"}
	p.tags.from, _ = msg["fromTag"].(string)
	p.tags.to, _ = msg["toTag"].(string)
	if p.tags.from == "" {
		return
	}
	if kind == "response" {
		p.code, _ = msg["responseCode"].(int)
		if p.code < 200 || p.code > 699 || method == "NOTIFY" || method == "ACK" {
			return
		}
	} else {
		switch method {
		case "REFER":
			if p.tags.to == "" {
				return
			}
			p.token, _ = msg["transferToken"].(string)
			p.number, _ = msg["referTarget"].(string)
		case "INVITE":
			if p.tags.to != "" || msg["inDialog"] == true {
				return
			}
			p.token, _ = msg["correlationToken"].(string)
			p.number, _ = msg["to"].(string)
			if p.token == "" {
				return
			}
		case "NOTIFY":
			p.notify, _ = msg["referStatus"].(int)
			if p.notify < 200 || p.notify > 699 {
				return
			}
			p.notifyID, p.hasNotifyID = msg["referEventId"].(uint32)
		}
		if method == "REFER" || method == "INVITE" {
			p.replace.id, _ = msg["replacesCallId"].(string)
			p.replace.tags.from, _ = msg["replacesFromTag"].(string)
			p.replace.tags.to, _ = msg["replacesToTag"].(string)
		}
	}
	if t.packets == nil {
		t.packets = make(map[transferCallKey][]transferPacket)
		t.peers = make(map[string][]transferLeg)
		t.invites = make(map[string][]transferLeg)
	}
	packets := t.packets[key]
	for i := len(packets) - 1; i >= 0; i-- {
		p.order = packets[i].order
		if p == packets[i] {
			return
		}
	}
	t.order++
	p.order = t.order
	t.packets[key] = append(packets, p)
	if p.code == 0 && (method == "REFER" || method == "INVITE") {
		label, _ := event["instanceLabel"].(string)
		if label == "" {
			label = key.instance
		}
		leg := transferLeg{key: key, label: label, transferPacket: p}
		switch {
		case method == "REFER" && !p.inbound && (p.token != "" || p.number != ""):
			t.refers = append(t.refers, leg)
		case method == "REFER" && p.token != "":
			t.peers[p.token] = append(t.peers[p.token], leg)
		case method == "INVITE":
			t.invites[p.token] = append(t.invites[p.token], leg)
		}
	}
}

func finalTransferResponse(packets []transferPacket, request transferPacket, requireTags bool) int {
	for _, p := range packets {
		if p.order > request.order && p.code >= 200 && p.method == request.method && p.inbound != request.inbound &&
			p.callTransaction == request.callTransaction && p.tags.from == request.tags.from && (!requireTags || p.tags == request.tags) {
			return p.code
		}
	}
	return 0
}

func successfulSIP(code int) bool { return code >= 200 && code < 300 }

func finalTransferNotify(packets []transferPacket, request transferPacket) int {
	ambiguous := slices.ContainsFunc(packets, func(p transferPacket) bool {
		return p.method == "REFER" && p.code == 0 && !p.inbound && p.tags == request.tags && p.callTransaction != request.callTransaction
	})
	status := 0
	for _, p := range packets {
		if p.order <= request.order || p.notify == 0 || !p.inbound || !p.tags.reverses(request.tags) ||
			(p.hasNotifyID && p.notifyID != request.seq) || (!p.hasNotifyID && ambiguous) {
			continue
		}
		if status == 0 || !successfulSIP(p.notify) {
			status = p.notify
		}
	}
	return status
}

func transferDialogClosed(packets []transferPacket, tags transferTags, after int) bool {
	for _, p := range packets {
		if p.method == "BYE" && p.code == 0 && p.order > after && p.tags.sameDialog(tags) && successfulSIP(finalTransferResponse(packets, p, true)) {
			return true
		}
	}
	return false
}

func transferInviteConfirmed(packets []transferPacket, leg transferLeg) bool {
	var confirmedTag string
	for i, p := range packets {
		if p.method != "INVITE" || !successfulSIP(p.code) || p.inbound == leg.inbound || p.tags.from != leg.tags.from || p.tags.to == "" {
			continue
		}
		request := slices.ContainsFunc(packets[:i], func(q transferPacket) bool {
			return q.order >= leg.order && q.method == "INVITE" && q.code == 0 && q.inbound == leg.inbound && q.tags.from == leg.tags.from &&
				q.callTransaction == p.callTransaction && q.token == leg.token && q.number == leg.number && q.replace == leg.replace
		})
		if !request {
			continue
		}
		ack := slices.ContainsFunc(packets[i+1:], func(q transferPacket) bool {
			return q.method == "ACK" && q.code == 0 && q.inbound == leg.inbound && q.seq == p.seq && q.tags == p.tags
		})
		if ack {
			if confirmedTag != "" && confirmedTag != p.tags.to {
				return false
			}
			confirmedTag = p.tags.to
		}
	}
	return confirmedTag != ""
}

func matchingTransferLeg(legs []transferLeg, inbound bool, after int) (transferLeg, string) {
	var found transferLeg
	for _, leg := range legs {
		if leg.inbound != inbound || leg.order <= after {
			continue
		}
		if found.order != 0 {
			if found.audioKey() != leg.audioKey() || found.number != leg.number || found.replace != leg.replace {
				return transferLeg{}, "multiple new dialogs carry the transfer marker"
			}
			continue
		}
		found = leg
	}
	if found.order == 0 {
		return found, "no matching new INVITE carries the transfer marker"
	}
	return found, ""
}

func (t *transferTracker) evaluate(r *transferRule, refer transferLeg, audio map[linkInviteID]connectedAudioWindows) (TransferEvidence, string) {
	old := t.packets[refer.key]
	e := TransferEvidence{Transferor: refer.label, Peer: r.peer, Target: r.target, Number: r.number, OriginalCallID: refer.key.id, ConsultCallID: refer.replace.id}
	e.ReferCode = finalTransferResponse(old, refer.transferPacket, true)
	e.NotifyCode = finalTransferNotify(old, refer.transferPacket)
	peer, peerProblem := transferLeg{}, "missing matching REFER at the original peer"
	for _, candidate := range t.peers[refer.token] {
		if candidate.number != refer.number || candidate.replace != refer.replace {
			continue
		}
		if peer.order == 0 {
			peer, peerProblem = candidate, ""
		} else if peer.key != candidate.key || peer.tags != candidate.tags {
			peerProblem = "multiple original dialogs received the transfer marker"
		}
	}
	if peerProblem == "" {
		e.Peer = peer.label
		e.OriginalClosed = transferDialogClosed(old, refer.tags, refer.order) && transferDialogClosed(t.packets[peer.key], peer.tags, peer.order)
	}
	origin, originProblem := matchingTransferLeg(t.invites[refer.token], false, peer.order)
	arrival, arrivalProblem := matchingTransferLeg(t.invites[refer.token], true, 0)
	if origin.order != 0 {
		e.PeerCallID = origin.key.id
	}
	if arrival.order != 0 {
		e.TargetCallID, e.Target = arrival.key.id, arrival.label
	}
	var audioProblem string
	if origin.order != 0 && arrival.order != 0 {
		e.Connected = transferInviteConfirmed(t.packets[origin.key], origin) && transferInviteConfirmed(t.packets[arrival.key], arrival)
		if e.Connected {
			out, in, problem := checkConnectedAudio(origin.label, arrival.label, audio[origin.audioKey()], audio[arrival.audioKey()])
			e.PeerAudio, e.TargetAudio, audioProblem = &out, &in, problem
		}
	}
	if refer.replace.id != "" {
		fromConsult := transferCallKey{instance: refer.key.instance, id: refer.replace.id}
		toConsult := transferCallKey{instance: arrival.key.instance, id: refer.replace.id}
		closed := fromConsult != refer.key && toConsult != arrival.key &&
			transferDialogClosed(t.packets[fromConsult], refer.replace.tags, refer.order) &&
			transferDialogClosed(t.packets[toConsult], refer.replace.tags, origin.order)
		e.ConsultClosed = &closed
	}
	switch {
	case !successfulSIP(e.ReferCode):
		if e.ReferCode != 0 {
			return e, fmt.Sprintf("REFER was rejected with SIP %d", e.ReferCode)
		}
		return e, "No final response to REFER was observed"
	case !successfulSIP(e.NotifyCode):
		if e.NotifyCode != 0 {
			return e, fmt.Sprintf("Final REFER NOTIFY reported SIP %d", e.NotifyCode)
		}
		return e, "Final REFER NOTIFY was missing or could not be matched to this REFER"
	case refer.token == "":
		return e, "REFER did not carry a transfer marker"
	case refer.number != r.number:
		return e, fmt.Sprintf("REFER selected the wrong target: %q, expected %q", refer.number, r.number)
	case peerProblem != "":
		return e, peerProblem
	case !peer.matches(r.peer) || peer.key.instance == refer.key.instance:
		return e, "REFER reached the wrong original peer"
	case originProblem != "":
		return e, "Transfer peer: " + originProblem
	case arrivalProblem != "":
		return e, "Transfer target: " + arrivalProblem
	case origin.key.instance != peer.key.instance || origin.key == peer.key:
		return e, "New INVITE did not originate on a new dialog at the original peer"
	case !arrival.matches(r.target) || arrival.key.instance == peer.key.instance || arrival.key.instance == refer.key.instance || arrival.number != r.number:
		return e, fmt.Sprintf("New INVITE reached the wrong target: %q at %q", arrival.number, arrival.label)
	case origin.replace != refer.replace || arrival.replace != refer.replace:
		return e, "New INVITE did not preserve the expected Replaces dialog"
	case !e.Connected:
		return e, "Referred dialog did not complete INVITE 200/ACK at both endpoints"
	case audioProblem != "":
		return e, audioProblem
	case !e.OriginalClosed:
		return e, "BYE with a successful response was not observed on both sides of the original dialog"
	case e.ConsultClosed != nil && !*e.ConsultClosed:
		return e, "BYE with a successful response was not observed on the replaced consultation dialog at both endpoints"
	default:
		e.Passed = true
		return e, ""
	}
}

func (t *transferTracker) finish(result *Result, audio map[linkInviteID]connectedAudioWindows) {
	for _, rule := range t.rules {
		check := CallCheck{Rule: fmt.Sprintf("TRANSFER %q VIA %q TO %q NUMBER %s", rule.transferor, rule.peer, rule.target, rule.number)}
		for _, refer := range t.refers {
			if !refer.matches(rule.transferor) {
				continue
			}
			check.Calls++
			e, reason := t.evaluate(rule, refer, audio)
			if len(check.Transfers) < maxCallFailureSamples {
				check.Transfers = append(check.Transfers, e)
			}
			if e.Passed {
				check.PassedCalls++
			} else if len(check.Failures) < maxCallFailureSamples {
				check.Failures = append(check.Failures, CallFailure{CallID: refer.key.id, Instance: refer.label, Step: "Transfer completion", Reason: reason})
			}
		}
		if check.Calls == 0 {
			check.Reason = fmt.Sprintf("No outbound in-dialog REFER was observed from %q", rule.transferor)
		}
		check.Passed = check.Calls > 0 && check.Calls == check.PassedCalls
		result.Passed = result.Passed && check.Passed
		result.CallChecks = append(result.CallChecks, check)
	}
}
