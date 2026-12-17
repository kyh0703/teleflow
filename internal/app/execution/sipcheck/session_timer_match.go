package sipcheck

import "fmt"

const maxSessionRefreshSamples = 32

func sessionInitialRequest(request sessionPacket, inbound bool) bool {
	return request.method == "INVITE" && request.toTag == "" && request.inbound == inbound
}

func (c sessionCall) evaluate(rule *sessionTimerRule, check *CallCheck, observe callFailureSink) {
	transactions := c.transactions()
	seen := make(map[string]struct{})
	for _, txn := range transactions {
		req := txn.request
		if !sessionInitialRequest(req, rule.inbound) {
			continue
		}
		if _, exists := seen[req.fromTag]; exists {
			continue
		}
		seen[req.fromTag] = struct{}{}
		check.Calls++
		e := c.evidence(rule, req.fromTag, transactions)
		if len(check.Sessions) < maxCallFailureSamples {
			check.Sessions = append(check.Sessions, e)
		}
		if e.Status == "expired" || e.Status == "refreshed" {
			check.PassedCalls++
		} else if observe != nil || len(check.Failures) < maxCallFailureSamples {
			reason := sessionFailure(e)
			failure := CallFailure{CallID: e.CallID, Instance: e.Instance, Step: "SIP session timer", Reason: reason}
			if e.Status == "missing-expiry" {
				failure.ElapsedMS = e.ByeElapsedMS
			} else if e.Status == "late" && len(e.Refreshes) > 0 {
				last := e.Refreshes[len(e.Refreshes)-1]
				failure.ElapsedMS, failure.LimitMS = last.ElapsedMS, last.DeadlineMS
			}
			observe.record(check, failure)
		}
	}
}

func (c sessionCall) initial(rule *sessionTimerRule, fromTag string, transactions []sessionTransaction, e *SessionTimerEvidence) (sessionPacket, sessionPacket, string) {
	var invite, answer sessionPacket
	var retry session422State
	for _, t := range transactions {
		req := t.request
		if !sessionInitialRequest(req, rule.inbound) || req.fromTag != fromTag {
			continue
		}
		if !retry.retry(req) {
			return invite, answer, "invalid-422"
		}
		final := t.final()
		if final.code == 422 && !retry.reject(c, req, final, e) {
			return invite, answer, "invalid-422"
		}
		for _, candidate := range t.finals {
			if !successfulSIP(candidate.code) {
				continue
			}
			if answer.order != 0 {
				return invite, answer, "ambiguous-dialog"
			}
			if retry.previous.order != 0 {
				return invite, answer, "invalid-422"
			}
			invite, answer = req, candidate
		}
	}
	if retry.previous.order != 0 || (answer.order == 0 && e.Rejects422 != 0) {
		return invite, answer, "invalid-422"
	}
	if answer.order == 0 {
		return invite, answer, "not-negotiated"
	}
	e.ToTag, e.SessionExpires, e.InitialRefresher = answer.toTag, answer.expiration, answer.refresher
	e.MinSE = max(e.MinSE, invite.minSE)
	if status := sessionNegotiation(invite, answer, retry.minSE); status != "" {
		return invite, answer, status
	}
	if !c.hasACK(invite, answer) {
		return invite, answer, "not-acked"
	}
	if answer.at <= 0 {
		return invite, answer, "unavailable-timing"
	}
	return invite, answer, ""
}

type sessionActiveTimer struct {
	from      sessionPacket
	refresher bool
}

func (t sessionActiveTimer) deadlineMS() int64 { return int64(t.from.expiration) * 1000 }

func (c sessionCall) refresh(rule *sessionTimerRule, t sessionTransaction, active sessionActiveTimer, retry *session422State, group *SessionTimerEvidence) (SessionRefreshEvidence, bool) {
	req, res := t.request, t.final()
	duration := active.deadlineMS()
	e := SessionRefreshEvidence{Method: req.method, Direction: sessionDirection(req.inbound), CSeq: req.tx.seq, ResponseCode: res.code,
		DeadlineMS: &duration, SessionExpires: res.expiration, Refresher: res.refresher}
	if res.at > 0 && res.at >= active.from.at {
		elapsed := res.at - active.from.at
		e.ElapsedMS = &elapsed
	}
	switch {
	case !retry.retry(req):
		e.Status = "invalid-422"
	case res.code == 422:
		if retry.reject(c, req, res, group) {
			e.Status = "rejected"
		} else {
			e.Status = "invalid-422"
		}
	case res.code == 0:
		e.Status = "missing-response"
	case !successfulSIP(res.code):
		e.Status = "rejected"
	case e.ElapsedMS == nil || req.at < active.from.at:
		e.Status = "unavailable-timing"
	case *e.ElapsedMS >= duration:
		e.Status = "late"
	case sessionNegotiation(req, res, retry.minSE) != "":
		e.Status = "not-renewed"
	case !c.hasACK(req, res):
		e.Status = "missing-ack"
	default:
		switch {
		case req.inbound != active.refresher:
			e.Status = "wrong-refresher"
		case rule.method != "" && rule.method != req.method:
			e.Status = "wrong-method"
		default:
			e.Status = "refreshed"
		}
		return e, true
	}
	return e, false
}

func (c sessionCall) evidence(rule *sessionTimerRule, fromTag string, transactions []sessionTransaction) SessionTimerEvidence {
	e := SessionTimerEvidence{Instance: c.label, CallID: c.key.callID, Direction: sessionDirection(rule.inbound)}
	invite, answer, status := c.initial(rule, fromTag, transactions, &e)
	if status != "" {
		e.Status = status
		return e
	}
	active := sessionActiveTimer{from: answer, refresher: sessionRefresherInbound(invite, answer)}
	var retries [2]session422State
	renewedAny := false
	var fault string
	for _, t := range transactions {
		req := t.request
		if (req.method != "INVITE" && req.method != "UPDATE") || !sessionDialogMatches(req, invite, answer) {
			continue
		}
		i := 0
		if req.inbound {
			i = 1
		}
		retry := &retries[i]
		row, renewed := c.refresh(rule, t, active, retry, &e)
		if renewed {
			renewedAny = true
			active = sessionActiveTimer{from: t.final(), refresher: sessionRefresherInbound(req, t.final())}
		}
		if len(e.Refreshes) < maxSessionRefreshSamples {
			e.Refreshes = append(e.Refreshes, row)
		}
		switch {
		case row.Status == "refreshed":
			e.Cycles++
		case row.Status == "invalid-422":
			e.Status = row.Status
			return e
		case row.ResponseCode == 422 && row.Status == "rejected" && retry.previous.order != 0:
		default:
			if fault == "" {
				fault = row.Status
			}
		}
	}
	if retries[0].previous.order != 0 || retries[1].previous.order != 0 {
		e.Status = "invalid-422"
		return e
	}
	if rule.retry422 && e.Rejects422 == 0 {
		e.Status = "missing-422"
		return e
	}
	c.observeSessionExpiry(&e, invite, answer, active, transactions)
	switch {
	case rule.expires && renewedAny:
		e.Status = "unexpected-refresh"
	case rule.expires && e.Expired:
		e.Status = "expired"
	case rule.expires:
		e.Status = "missing-expiry"
	case fault != "":
		e.Status = fault
	case e.Cycles < rule.cycles || e.Expired:
		e.Status = "missing-refresh"
	default:
		e.Status = "refreshed"
	}
	return e
}

func (c sessionCall) observeSessionExpiry(e *SessionTimerEvidence, invite, answer sessionPacket, active sessionActiveTimer, transactions []sessionTransaction) {
	earliest := active.deadlineMS() - int64(min(32, active.from.expiration/3))*1000
	for _, t := range transactions {
		req := t.request
		if req.method != "BYE" || !req.expired || req.inbound == active.refresher || !sessionDialogMatches(req, invite, answer) ||
			req.at <= 0 || req.at < active.from.at {
			continue
		}
		elapsed := req.at - active.from.at
		e.ByeElapsedMS, e.ByeCode = &elapsed, t.final().code
		if elapsed >= earliest && successfulSIP(e.ByeCode) {
			e.Expired = true
			return
		}
	}
}

func sessionFailure(e SessionTimerEvidence) string {
	switch e.Status {
	case "not-negotiated":
		return "Initial INVITE did not establish a Session-Expires timer in a 2xx response"
	case "invalid-negotiation":
		return "Negotiated session interval, Min-SE, or refresher parameter was invalid"
	case "not-acked":
		return "Initial INVITE 2xx did not receive its matching ACK"
	case "missing-refresh":
		if e.Expired {
			return "Session expired because the negotiated refresh did not renew it"
		}
		return fmt.Sprintf("Required session refresh cycles did not complete (%d observed)", e.Cycles)
	case "wrong-refresher":
		return "Refresh was not sent by the negotiated refresher"
	case "wrong-method":
		return "Refresh did not use the required SIP method"
	case "rejected":
		return "The matching session refresh received a non-2xx response"
	case "late":
		return "The matching refresh 2xx arrived after the negotiated deadline"
	case "not-renewed":
		return "Refresh 2xx did not carry a valid renewed Session-Expires and refresher"
	case "missing-expiry":
		return "No matching 2xx confirmed a timer-expiry BYE from the non-refresher near the negotiated deadline"
	case "unexpected-refresh":
		return "A successful refresh occurred; the expected missed-refresh expiration was not proven"
	case "invalid-422":
		return "422 did not carry a valid Min-SE and lead to a corrected retry on a new transaction"
	case "missing-422":
		return "No 422 response was observed for the matched session"
	case "ambiguous-dialog":
		return "More than one initial successful dialog matched this session timer rule"
	case "unavailable-timing":
		return "Valid timestamps were unavailable to compare the refresh with the negotiated deadline"
	case "missing-response":
		return "No final response matched the session refresh transaction"
	case "missing-ack":
		return "Re-INVITE refresh 2xx did not receive its matching ACK"
	default:
		return "Session timer validation did not complete"
	}
}
