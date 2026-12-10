package sipcheck

import (
	"maps"
	"slices"

	"teleflow/internal/core/execution/ports"
)

type routingAttempt struct {
	headers             map[string]ports.RoutingHeaderValue
	target, token, ani  string
	seen, accepted, bad bool
}

type routingAttempts struct {
	enabled bool
	byLeg   map[linkInviteID]map[callTransaction]routingAttempt
}

func (t *routingAttempts) observe(event, msg map[string]any, method string) {
	if !t.enabled || method != "INVITE" || event["scenarioCleanup"] == true {
		return
	}
	var id linkInviteID
	id.instance, _ = event["instanceId"].(string)
	id.callID, _ = msg["callId"].(string)
	id.fromTag, _ = msg["fromTag"].(string)
	var tx callTransaction
	tx.branch, _ = msg["branch"].(string)
	seq, hasCSeq := msg["cseq"].(uint32)
	tx.seq = seq
	direction, _ := msg["direction"].(string)
	if id.instance == "" || id.callID == "" || id.fromTag == "" || tx.branch == "" || !hasCSeq ||
		(direction != "sent" && direction != "received") {
		return
	}
	kind, _ := msg["messageType"].(string)
	id.inbound = direction == "received"
	switch kind {
	case "request":
		if msg["inDialog"] == true {
			return
		}
	case "response":
		code, _ := msg["responseCode"].(int)
		if code < 200 || code >= 300 {
			return
		}
		id.inbound = !id.inbound
	default:
		return
	}
	if t.byLeg == nil {
		t.byLeg = make(map[linkInviteID]map[callTransaction]routingAttempt)
	}
	leg := t.byLeg[id]
	if leg == nil {
		leg = make(map[callTransaction]routingAttempt)
		t.byLeg[id] = leg
	}
	a := leg[tx]
	if kind == "response" {
		a.accepted = true
	} else {
		headers, _ := msg["routingHeaders"].(map[string]ports.RoutingHeaderValue)
		target, _ := msg["to"].(string)
		token, _ := msg["correlationToken"].(string)
		ani, _ := msg["from"].(string)
		if !a.seen {
			a.seen, a.headers, a.target, a.token, a.ani = true, headers, target, token, ani
		} else if a.target != target || a.token != token || a.ani != ani || (a.headers == nil) != (headers == nil) ||
			!maps.EqualFunc(a.headers, headers, routingHeaderEqual) {
			a.bad = true
			a.headers = nil
		}
	}
	leg[tx] = a
}

func routingHeaderEqual(a, b ports.RoutingHeaderValue) bool {
	return a.Malformed == b.Malformed && slices.Equal(a.Values, b.Values)
}

func (t *routingAttempts) selectInvite(leg linkInvite, mode linkMode) routingAttempt {
	var latest, accepted routingAttempt
	var highest uint32
	var tied bool
	for tx, attempt := range t.byLeg[leg.linkInviteID] {
		if !attempt.seen {
			continue
		}
		if attempt.accepted {
			if accepted.seen {
				return routingAttempt{}
			}
			accepted = attempt
		}
		if !latest.seen || tx.seq > highest {
			latest, highest, tied = attempt, tx.seq, false
		} else if tx.seq == highest {
			tied = true
		}
	}
	if accepted.seen {
		latest = accepted
	} else if tied {
		return routingAttempt{}
	}
	if latest.bad || (mode == linkToken && latest.token != leg.token) || (mode == linkANI && latest.ani != leg.ani) {
		return routingAttempt{}
	}
	return latest
}

func (r *linkRule) verifyRouting(link *CallLegLink, origin, arrival linkInvite, attempts *routingAttempts) CallFailure {
	out, in := attempts.selectInvite(origin, r.mode), attempts.selectInvite(arrival, r.mode)
	if in.seen {
		link.Target = in.target
	}
	var failure CallFailure
	if !out.seen || !in.seen {
		leg, step := origin, "TX initial INVITE"
		if out.seen {
			leg, step = arrival, "RX initial INVITE"
		}
		failure = CallFailure{
			CallID: leg.callID, Instance: leg.displayName(), Step: step,
			Reason: "Routing checks require an unambiguous, correlated INVITE attempt on both legs",
		}
		out.headers, in.headers = nil, nil
	}
	link.RoutingChecks = make([]RoutingHeaderEvidence, 0, len(r.routing))
	for _, a := range r.routing {
		evidence := a.evaluate(out.headers, in.headers)
		if !evidence.Passed && failure.Reason == "" {
			failure = routingFailure(a, evidence, origin, arrival)
		}
		link.RoutingChecks = append(link.RoutingChecks, evidence)
	}
	return failure
}
