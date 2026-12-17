package sipcheck

import "fmt"

type prackForkKey struct {
	tx    callTransaction
	toTag string
}

type prackProvisional struct {
	packet          prackPacket
	status          string
	retransmissions int
	needsFirstACK   bool
}

type prackFork struct {
	invite  prackPacket
	toTag   string
	replies []prackProvisional
	first   int
	last    uint32
}

func (f *prackFork) observe(p prackPacket) {
	entry := prackProvisional{packet: p}
	for i := range f.replies {
		old := &f.replies[i]
		if old.packet.requires != p.requires || old.packet.rseq != p.rseq {
			continue
		}
		if old.packet.code == p.code {
			if p.requires && p.rseq != 0 {
				old.retransmissions++
			}
			return
		}
		if p.requires && p.rseq != 0 {
			old.status, entry.status = "invalid-rseq", "invalid-rseq"
		}
	}
	if entry.status == "" {
		switch {
		case !p.requires:
			entry.status = "not-reliable"
		case !f.invite.supports && !f.invite.requires:
			entry.status = "not-negotiated"
		case p.toTag == "" || p.rseq == 0 || (f.last == 0 && p.rseq >= 1<<31) || (f.last != 0 && p.rseq != f.last+1):
			entry.status = "invalid-rseq"
		default:
			if f.last == 0 {
				f.first = len(f.replies)
			} else {
				entry.needsFirstACK = f.last == f.replies[f.first].packet.rseq
			}
			f.last = p.rseq
		}
	}
	f.replies = append(f.replies, entry)
}

func (c prackCall) forks(inbound bool) ([]prackFork, prackPacket) {
	var first prackPacket
	invites := make(map[callTransaction]prackPacket)
	var forks []prackFork
	index := make(map[prackForkKey]int)
	for _, p := range c.packets {
		if p.isPRACK {
			continue
		}
		if p.code == 0 && p.inbound != inbound {
			if first.order == 0 {
				first = p
			}
			if _, exists := invites[p.tx]; !exists {
				invites[p.tx] = p
			}
			continue
		}
		if p.code < 101 || p.code > 199 || p.inbound != inbound {
			continue
		}
		invite, ok := invites[p.tx]
		if !ok {
			continue
		}
		key := prackForkKey{tx: p.tx, toTag: p.toTag}
		i, exists := index[key]
		if !exists {
			i = len(forks)
			index[key] = i
			forks = append(forks, prackFork{invite: invite, toTag: p.toTag})
		}
		forks[i].observe(p)
	}
	return forks, first
}

type prackExchange struct {
	request, response prackPacket
	status            string
}

func (rack prackRAck) matches(prov prackPacket) bool {
	return rack.hasCSeq && rack.cseq == prov.tx.seq && rack.rseq != 0 && rack.rseq == prov.rseq && rack.method == "INVITE"
}

func (c prackCall) prackReply(request prackPacket) prackPacket {
	for _, p := range c.packets {
		if p.isPRACK && p.code >= 200 && p.inbound != request.inbound && p.tx == request.tx && p.toTag == request.toTag {
			return p
		}
	}
	return prackPacket{}
}

func (c prackCall) exchange(prov prackPacket) prackExchange {
	var good, invalid, early prackPacket
	for _, p := range c.packets {
		if !p.isPRACK || p.code != 0 || p.inbound == prov.inbound || p.toTag != prov.toTag {
			continue
		}
		if p.rack.matches(prov) && p.tx.seq > prov.tx.seq && p.tx.branch != prov.tx.branch {
			if p.order > prov.order {
				if good.order == 0 {
					good = p
				}
				if reply := c.prackReply(p); successfulSIP(reply.code) {
					return prackExchange{request: p, response: reply}
				}
			} else if early.order == 0 {
				early = p
			}
			continue
		}
		if p.order > prov.order && invalid.order == 0 && !c.acknowledgesAnother(p, prov) {
			invalid = p
		}
	}
	switch {
	case good.order != 0:
		return prackExchange{request: good, response: c.prackReply(good)}
	case early.order != 0:
		return prackExchange{request: early, response: c.prackReply(early), status: "out-of-order"}
	case invalid.order != 0:
		return prackExchange{request: invalid, response: c.prackReply(invalid), status: "invalid-rack"}
	default:
		return prackExchange{status: "missing-prack"}
	}
}

func (c prackCall) acknowledgesAnother(req, current prackPacket) bool {
	if !req.rack.hasCSeq || req.rack.rseq == 0 || req.rack.method != "INVITE" || req.rack.matches(current) {
		return false
	}
	for _, p := range c.packets {
		if !p.isPRACK && p.code >= 101 && p.code < 200 && p.requires && p.toTag == req.toTag &&
			p.inbound != req.inbound && req.order > p.order && req.rack.matches(p) {
			return true
		}
	}
	return false
}

func (c prackCall) inviteAcceptedBeforePRACK(prov, request prackPacket) bool {
	for _, p := range c.packets {
		if !p.isPRACK && successfulSIP(p.code) && p.tx == prov.tx && p.toTag == prov.toTag && p.inbound == prov.inbound && p.order < request.order {
			return true
		}
	}
	return false
}

func (c prackCall) evidence(rule *prackRule, prov prackProvisional, fork *prackFork) PRACKEvidence {
	e := c.baseEvidence(rule, prov.packet.tx.seq)
	e.ToTag, e.RSeq, e.Retransmissions = prov.packet.toTag, prov.packet.rseq, prov.retransmissions
	if prov.status != "" {
		e.Status = prov.status
		return e
	}
	exchange := c.exchange(prov.packet)
	if exchange.request.order != 0 {
		rack := exchange.request.rack
		e.RackRSeq, e.RackMethod = rack.rseq, rack.method
		if rack.hasCSeq {
			e.RackCSeq = &rack.cseq
		}
	}
	e.PRACKCode = exchange.response.code
	if prov.packet.at > 0 && exchange.response.at >= prov.packet.at {
		elapsed := exchange.response.at - prov.packet.at
		e.ElapsedMS = &elapsed
	}
	switch {
	case exchange.status != "":
		e.Status = exchange.status
	case prov.packet.hasSDP && c.inviteAcceptedBeforePRACK(prov.packet, exchange.request):
		e.Status = "out-of-order"
	case prov.needsFirstACK && !c.firstPRACKBefore(fork, prov.packet.order):
		e.Status = "out-of-order"
	case e.PRACKCode == 0:
		e.Status = "missing-response"
	case !successfulSIP(e.PRACKCode):
		e.Status = "rejected"
	case rule.limitMS > 0 && e.ElapsedMS == nil:
		e.Status = "unavailable-timing"
	case rule.limitMS > 0 && *e.ElapsedMS > rule.limitMS:
		e.Status = "late"
	default:
		e.Status = "acknowledged"
	}
	return e
}

func (c prackCall) firstPRACKBefore(fork *prackFork, order int64) bool {
	if fork.replies[fork.first].status != "" {
		return false
	}
	first := c.exchange(fork.replies[fork.first].packet)
	return first.status == "" && first.request.order > 0 && first.request.order < order
}

func (c prackCall) baseEvidence(rule *prackRule, cseq uint32) PRACKEvidence {
	e := PRACKEvidence{Instance: c.label, CallID: c.key.callID, Direction: "sent", ProvisionalCode: rule.code, InviteCSeq: cseq}
	if rule.inbound {
		e.Direction = "received"
	}
	if rule.limitMS > 0 {
		e.LimitMS = &rule.limitMS
	}
	return e
}

func (c prackCall) evaluate(rule *prackRule, check *CallCheck, observe callFailureSink) {
	forks, first := c.forks(rule.inbound)
	if first.order == 0 {
		return
	}
	check.Calls++
	matched := false
	passed := true
	for i := range forks {
		fork := &forks[i]
		for _, prov := range fork.replies {
			if prov.packet.code != rule.code {
				continue
			}
			matched = true
			e := c.evidence(rule, prov, fork)
			passed = appendPRACKEvidence(check, e, observe) && passed
		}
	}
	if !matched {
		e := c.baseEvidence(rule, first.tx.seq)
		e.Status = "missing-provisional"
		appendPRACKEvidence(check, e, observe)
	} else if passed {
		check.PassedCalls++
	}
}

func appendPRACKEvidence(check *CallCheck, evidence PRACKEvidence, observe callFailureSink) bool {
	if len(check.PRACKs) < maxCallFailureSamples {
		check.PRACKs = append(check.PRACKs, evidence)
	}
	if evidence.Status == "acknowledged" {
		return true
	}
	if observe != nil || len(check.Failures) < maxCallFailureSamples {
		observe.record(check, CallFailure{
			CallID: evidence.CallID, Instance: evidence.Instance, Step: fmt.Sprintf("Reliable INVITE %d / PRACK", evidence.ProvisionalCode),
			Reason: prackFailure(evidence), ElapsedMS: evidence.ElapsedMS, LimitMS: evidence.LimitMS,
		})
	}
	return false
}

func prackFailure(e PRACKEvidence) string {
	switch e.Status {
	case "missing-provisional":
		return fmt.Sprintf("No INVITE %d provisional response was observed", e.ProvisionalCode)
	case "not-reliable":
		return "Provisional response lacked Require: 100rel"
	case "not-negotiated":
		return "Initial INVITE did not advertise Supported or Require: 100rel"
	case "invalid-rseq":
		return "Provisional response did not carry a valid in-order RSeq and early dialog tag"
	case "missing-prack":
		return "No matching PRACK was observed on the early dialog"
	case "invalid-rack":
		return "PRACK did not carry the matching RAck tuple in a separate, increasing-CSeq transaction"
	case "missing-response":
		return "No final SIP response matched the PRACK transaction"
	case "rejected":
		return fmt.Sprintf("Matching PRACK was rejected with SIP %d", e.PRACKCode)
	case "late":
		return "PRACK confirmation exceeded its time limit"
	case "unavailable-timing":
		return "PRACK confirmation timing was unavailable"
	default:
		return "Reliable provisional, PRACK, or final INVITE response arrived out of order"
	}
}
