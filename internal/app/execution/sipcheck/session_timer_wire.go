package sipcheck

import "slices"

type sessionTransactionKey struct {
	tx              callTransaction
	method, fromTag string
	inbound         bool
}

type sessionTransaction struct {
	request sessionPacket
	finals  []sessionPacket
}

func (t sessionTransaction) final() sessionPacket {
	if len(t.finals) == 0 {
		return sessionPacket{}
	}
	return t.finals[0]
}

func (c sessionCall) transactions() []sessionTransaction {
	index := make(map[sessionTransactionKey]int)
	var transactions []sessionTransaction
	for _, p := range c.packets {
		if p.code != 0 || p.method == "ACK" {
			continue
		}
		key := sessionTransactionKey{tx: p.tx, method: p.method, fromTag: p.fromTag, inbound: p.inbound}
		if _, exists := index[key]; !exists {
			index[key] = len(transactions)
			transactions = append(transactions, sessionTransaction{request: p})
		}
	}
	for _, p := range c.packets {
		if p.code < 200 {
			continue
		}
		i, exists := index[sessionTransactionKey{tx: p.tx, method: p.method, fromTag: p.fromTag, inbound: !p.inbound}]
		if !exists {
			continue
		}
		t := &transactions[i]
		if t.request.toTag != "" && p.toTag != t.request.toTag {
			continue
		}
		if !slices.ContainsFunc(t.finals, func(f sessionPacket) bool { return f.code == p.code && f.toTag == p.toTag }) {
			t.finals = append(t.finals, p)
		}
	}
	return transactions
}

func (c sessionCall) hasACK(request, response sessionPacket) bool {
	if request.method != "INVITE" {
		return true
	}
	if response.toTag == "" {
		return false
	}
	for _, p := range c.packets {
		if p.method == "ACK" && p.code == 0 && p.order > request.order && p.inbound == request.inbound && p.tx.seq == request.tx.seq &&
			p.fromTag == request.fromTag && p.toTag == response.toTag && (response.code < 300 || p.tx.branch == request.tx.branch) {
			return true
		}
	}
	return false
}

func sessionDialogMatches(p, invite, answer sessionPacket) bool {
	if p.toTag == "" {
		return false
	}
	if p.inbound == invite.inbound {
		return p.fromTag == invite.fromTag && p.toTag == answer.toTag
	}
	return p.fromTag == answer.toTag && p.toTag == invite.fromTag
}

type session422State struct {
	previous sessionPacket
	minSE    uint32
}

func (s *session422State) retry(request sessionPacket) bool {
	if s.previous.order == 0 {
		return true
	}
	if request.tx.branch == s.previous.tx.branch || request.tx.seq != s.previous.tx.seq+1 ||
		!request.hasExpiration || request.expiration < s.minSE || !request.hasMinSE || request.minSE < s.minSE {
		return false
	}
	s.previous = sessionPacket{}
	return true
}

func (s *session422State) reject(c sessionCall, request, response sessionPacket, evidence *SessionTimerEvidence) bool {
	evidence.Rejects422++
	if !response.hasMinSE || response.minSE < minimumSessionSeconds || !c.hasACK(request, response) {
		return false
	}
	s.minSE = max(s.minSE, response.minSE)
	evidence.MinSE = max(evidence.MinSE, s.minSE)
	s.previous = request
	return true
}

func sessionNegotiation(request, response sessionPacket, minSE uint32) string {
	if !response.hasExpiration {
		if request.required || response.required {
			return "invalid-negotiation"
		}
		return "not-negotiated"
	}
	if response.expiration < max(minimumSessionSeconds, request.minSE, minSE) ||
		(request.hasExpiration && (request.expiration < minimumSessionSeconds || response.expiration > request.expiration)) ||
		(request.hasMinSE && request.minSE < minimumSessionSeconds) ||
		(response.refresher != "uac" && response.refresher != "uas") ||
		(request.refresher != "" && request.refresher != response.refresher) ||
		(response.refresher == "uac" && !request.supports && !request.required) {
		return "invalid-negotiation"
	}
	return ""
}

func sessionRefresherInbound(request, response sessionPacket) bool {
	return request.inbound != (response.refresher == "uas")
}

func sessionDirection(inbound bool) string {
	if inbound {
		return "received"
	}
	return "sent"
}
