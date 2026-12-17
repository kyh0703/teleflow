package sipcheck

import "slices"

type groupCallKey struct{ instance, callID string }

type groupPacket struct {
	callTransaction
	method, fromTag, toTag string
	seq, at                int64
	code                   int
	inbound                bool
}

type groupINVITE struct {
	request, ringing, final groupPacket
}

type groupTransaction struct {
	request, ringing groupPacket
	finals           []groupPacket
}

type ringGroupTracker struct {
	rules   []*ringGroupRule
	packets map[groupCallKey][]groupPacket
}

func (t *ringGroupTracker) observe(event, msg map[string]any, method string) {
	if len(t.rules) == 0 || event["scenarioCleanup"] == true {
		return
	}
	switch method {
	case "INVITE", "CANCEL", "ACK", "BYE":
	default:
		return
	}
	instance, _ := event["instanceId"].(string)
	id, _ := msg["callId"].(string)
	dir, _ := msg["direction"].(string)
	kind, _ := msg["messageType"].(string)
	var p groupPacket
	p.method = method
	p.inbound = dir == "received"
	p.seq, _ = event["sequence"].(int64)
	p.at, _ = event["timestamp"].(int64)
	p.branch, _ = msg["branch"].(string)
	p.fromTag, _ = msg["fromTag"].(string)
	p.toTag, _ = msg["toTag"].(string)
	cseq, hasCSeq := msg["cseq"].(uint32)
	p.callTransaction.seq = cseq
	if instance == "" || id == "" || p.seq <= 0 || p.branch == "" || p.fromTag == "" || !hasCSeq ||
		(dir != "sent" && dir != "received") {
		return
	}
	switch kind {
	case "request":
		if method == "INVITE" && (msg["inDialog"] == true || p.toTag != "") {
			return
		}
	case "response":
		p.code, _ = msg["responseCode"].(int)
		if method == "ACK" || (p.code != 180 && (p.code < 200 || p.code > 699)) {
			return
		}
		if !p.inbound && method == "INVITE" && (p.code == 180 || successfulSIP(p.code)) {
			if start, _ := event["ringGroupSendSequence"].(int64); start > 0 && start < p.seq {
				p.seq = start
				if at, _ := event["ringGroupSendTimestamp"].(int64); at > 0 {
					p.at = at
				}
			}
		}
	default:
		return
	}
	if t.packets == nil {
		t.packets = make(map[groupCallKey][]groupPacket)
	}
	key := groupCallKey{instance: instance, callID: id}
	t.packets[key] = append(t.packets[key], p)
}

func firstGroupPacket(old, candidate groupPacket) groupPacket {
	if old.seq == 0 || candidate.seq < old.seq {
		return candidate
	}
	return old
}

func groupTransactions(packets []groupPacket, leg linkInvite) []groupTransaction {
	var txs []groupTransaction
	for _, p := range packets {
		if p.method != "INVITE" || p.fromTag != leg.fromTag || p.inbound != leg.inbound || p.code != 0 {
			continue
		}
		i := slices.IndexFunc(txs, func(tx groupTransaction) bool { return tx.request.callTransaction == p.callTransaction })
		if i == -1 {
			txs = append(txs, groupTransaction{request: p})
		} else {
			txs[i].request = firstGroupPacket(txs[i].request, p)
		}
	}
	for _, p := range packets {
		if p.method != "INVITE" || p.fromTag != leg.fromTag || p.inbound == leg.inbound || p.code == 0 || p.toTag == "" {
			continue
		}
		i := slices.IndexFunc(txs, func(tx groupTransaction) bool { return tx.request.callTransaction == p.callTransaction })
		if i == -1 || p.seq <= txs[i].request.seq {
			continue
		}
		tx := &txs[i]
		if p.code == 180 {
			tx.ringing = firstGroupPacket(tx.ringing, p)
			continue
		}
		idx := slices.IndexFunc(tx.finals, func(f groupPacket) bool { return f.code == p.code && f.toTag == p.toTag })
		if idx == -1 {
			tx.finals = append(tx.finals, p)
		} else {
			tx.finals[idx] = firstGroupPacket(tx.finals[idx], p)
		}
	}
	return txs
}

func groupMemberINVITE(packets []groupPacket, leg linkInvite) (groupINVITE, bool) {
	var chosen groupINVITE
	for _, tx := range groupTransactions(packets, leg) {
		if tx.ringing.seq == 0 && len(tx.finals) == 1 && (tx.finals[0].code == 401 || tx.finals[0].code == 407) {
			continue
		}
		if chosen.request.seq != 0 || len(tx.finals) > 1 {
			return groupINVITE{}, false
		}
		chosen.request, chosen.ringing = tx.request, tx.ringing
		if len(tx.finals) == 1 {
			chosen.final = tx.finals[0]
		}
	}
	return chosen, true
}

func groupACK(packets []groupPacket, final groupPacket) groupPacket {
	if final.code < 200 {
		return groupPacket{}
	}
	var ack groupPacket
	for _, p := range packets {
		if p.method == "ACK" && p.code == 0 && p.seq > final.seq && p.inbound != final.inbound &&
			p.callTransaction.seq == final.callTransaction.seq && p.fromTag == final.fromTag && p.toTag == final.toTag &&
			(final.code < 300 || p.branch == final.branch) {
			ack = firstGroupPacket(ack, p)
		}
	}
	return ack
}

func responseToGroupRequest(packets []groupPacket, req groupPacket, matchToTag bool) int {
	var response groupPacket
	for _, p := range packets {
		if p.method == req.method && p.code >= 200 && p.seq > req.seq && p.inbound != req.inbound &&
			p.callTransaction == req.callTransaction && p.fromTag == req.fromTag && (!matchToTag || p.toTag == req.toTag) {
			response = firstGroupPacket(response, p)
		}
	}
	return response.code
}

func groupCancel(packets []groupPacket, tx groupINVITE) (groupPacket, int) {
	if tx.request.seq == 0 {
		return groupPacket{}, 0
	}
	var cancel groupPacket
	for _, p := range packets {
		if p.method == "CANCEL" && p.code == 0 && p.seq > tx.request.seq && p.inbound == tx.request.inbound &&
			p.callTransaction == tx.request.callTransaction && p.fromTag == tx.request.fromTag {
			cancel = firstGroupPacket(cancel, p)
		}
	}
	if cancel.seq == 0 {
		return cancel, 0
	}
	return cancel, responseToGroupRequest(packets, cancel, false)
}

func hasCancelBefore(packets []groupPacket, tx groupINVITE, cutoff int64) bool {
	cancel, _ := groupCancel(packets, tx)
	return cancel.seq > 0 && cancel.seq < cutoff
}

func groupPeerBYE(packets []groupPacket, final, ack groupPacket) int {
	if ack.seq == 0 {
		return 0
	}
	code := 0
	for _, p := range packets {
		if p.method == "BYE" && p.code == 0 && p.inbound && p.seq > ack.seq && p.fromTag == final.fromTag && p.toTag == final.toTag {
			if response := responseToGroupRequest(packets, p, true); response != 0 {
				if successfulSIP(response) {
					return response
				}
				code = response
			}
		}
	}
	return code
}

func groupCallerConfirmed(packets []groupPacket, caller, winner linkInvite, reply groupPacket) bool {
	if reply.seq == 0 {
		return false
	}
	preserved := caller.callID == winner.callID && caller.fromTag == winner.fromTag
	var confirmedTag string
	for _, tx := range groupTransactions(packets, caller) {
		for _, p := range tx.finals {
			if !successfulSIP(p.code) || groupACK(packets, p).seq == 0 {
				continue
			}
			if preserved {
				if p.toTag == reply.toTag {
					return true
				}
				continue
			}
			if confirmedTag != "" && confirmedTag != p.toTag {
				return false
			}
			confirmedTag = p.toTag
		}
	}
	return confirmedTag != ""
}
