package sipcheck

import (
	"cmp"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const minimumSessionSeconds = 90

var sessionTimerSyntax = regexp.MustCompile(`(?i)^(TX|RX)\s+INVITE(?:\s+ON\s+` + linkSelector + `)?(?:(\s+EXPIRES)|(?:\s+REFRESH\s+(INVITE|UPDATE))?(?:\s+CYCLES\s+([0-9]+))?)?(?:\s+(RETRY422))?$`)

type sessionTimerRule struct {
	inbound, expires, retry422 bool
	on, method                 string
	cycles                     int
}

func parseSessionTimer(raw string) (*sessionTimerRule, error) {
	parts := sessionTimerSyntax.FindStringSubmatch(strings.TrimSpace(raw))
	if parts == nil {
		return nil, errors.New(`expected SESSION TX|RX INVITE [ON "Instance"] [REFRESH INVITE|UPDATE] [CYCLES 1..16] [RETRY422], or EXPIRES instead of REFRESH/CYCLES`)
	}
	r := sessionTimerRule{inbound: strings.EqualFold(parts[1], "RX"), on: parts[2], expires: parts[3] != "", method: strings.ToUpper(parts[4]), cycles: 1, retry422: parts[6] != ""}
	if strings.HasPrefix(r.on, `"`) {
		var err error
		r.on, err = strconv.Unquote(r.on)
		if err != nil || strings.TrimSpace(r.on) == "" || strings.ContainsAny(r.on, "\r\n\x00") {
			return nil, errors.New("SESSION requires a valid instance label or ID after ON")
		}
	}
	if parts[5] != "" {
		count, err := strconv.Atoi(parts[5])
		if err != nil || count < 1 || count > 16 {
			return nil, errors.New("SESSION requires between 1 and 16 refresh cycles")
		}
		r.cycles = count
	}
	return &r, nil
}

func (r *sessionTimerRule) String() string {
	dir := "TX"
	if r.inbound {
		dir = "RX"
	}
	s := "SESSION " + dir + " INVITE"
	if r.on != "" {
		s += fmt.Sprintf(" ON %q", r.on)
	}
	if r.expires {
		s += " EXPIRES"
	} else {
		if r.method != "" {
			s += " REFRESH " + r.method
		}
		if r.cycles > 1 {
			s += fmt.Sprintf(" CYCLES %d", r.cycles)
		}
	}
	if r.retry422 {
		s += " RETRY422"
	}
	return s
}

func RequiresSessionTimerChecks(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool { return e.sessionTimer != nil })
}

type sessionCallKey struct{ instance, callID string }

type sessionPacket struct {
	tx                          callTransaction
	method, fromTag, toTag      string
	order, at                   int64
	code                        int
	expiration, minSE           uint32
	refresher                   string
	inbound, supports, required bool
	hasExpiration, hasMinSE     bool
	expired                     bool
}

type sessionCall struct {
	key     sessionCallKey
	label   string
	packets []sessionPacket
}

type sessionTimerTracker struct {
	rules []*sessionTimerRule
	index map[sessionCallKey]int
	calls []sessionCall
}

func (t *sessionTimerTracker) observe(event, msg map[string]any, method string) {
	if len(t.rules) == 0 || event["scenarioCleanup"] == true {
		return
	}
	switch method {
	case "INVITE", "UPDATE", "ACK", "BYE":
	default:
		return
	}
	instance, _ := event["instanceId"].(string)
	callID, _ := msg["callId"].(string)
	dir, _ := msg["direction"].(string)
	kind, _ := msg["messageType"].(string)
	cseq, hasCSeq := msg["cseq"].(uint32)
	var p sessionPacket
	p.method, p.inbound, p.tx.seq = method, dir == "received", cseq
	p.tx.branch, _ = msg["branch"].(string)
	p.fromTag, _ = msg["fromTag"].(string)
	p.toTag, _ = msg["toTag"].(string)
	p.order, _ = event["sequence"].(int64)
	p.at, _ = event["timestamp"].(int64)
	if instance == "" || callID == "" || p.fromTag == "" || !hasCSeq || p.tx.branch == "" || p.order <= 0 ||
		(dir != "sent" && dir != "received") || (kind != "request" && kind != "response") {
		return
	}
	if kind == "response" {
		p.code, _ = msg["responseCode"].(int)
		if p.code < 200 || p.code > 699 || method == "ACK" {
			return
		}
	}
	p.expiration, _ = msg["sessionExpires"].(uint32)
	p.hasExpiration = p.expiration != 0 || msg["sessionExpiresPresent"] == true
	p.minSE, _ = msg["minSE"].(uint32)
	p.hasMinSE = p.minSE != 0 || msg["minSEPresent"] == true
	p.refresher, _ = msg["sessionRefresher"].(string)
	p.supports = msg["supportsTimer"] == true
	p.required = msg["requiresTimer"] == true
	p.expired = msg["sessionExpired"] == true
	if !p.inbound {
		start, _ := event["sessionSIPSequence"].(int64)
		startAt, _ := event["sessionSIPTimestamp"].(int64)
		if start > 0 && start < p.order {
			p.order = start
			if startAt > 0 {
				p.at = startAt
			}
		}
	}
	key := sessionCallKey{instance: instance, callID: callID}
	if t.index == nil {
		t.index = make(map[sessionCallKey]int)
	}
	i, exists := t.index[key]
	if !exists {
		label, _ := event["instanceLabel"].(string)
		if label == "" {
			label = instance
		}
		i = len(t.calls)
		t.index[key] = i
		t.calls = append(t.calls, sessionCall{key: key, label: label})
	}
	t.calls[i].packets = append(t.calls[i].packets, p)
}

func (t *sessionTimerTracker) finish(result *Result, observe callFailureSink) {
	for i := range t.calls {
		slices.SortStableFunc(t.calls[i].packets, func(a, b sessionPacket) int { return cmp.Compare(a.order, b.order) })
	}
	for _, rule := range t.rules {
		check := CallCheck{Rule: rule.String()}
		for _, call := range t.calls {
			if rule.on != "" && rule.on != call.key.instance && rule.on != call.label {
				continue
			}
			call.evaluate(rule, &check, observe)
		}
		if check.Calls == 0 {
			check.Reason = "No initial INVITE was observed in the required direction"
			if rule.on != "" {
				check.Reason += fmt.Sprintf(" on %q", rule.on)
			}
		}
		check.Passed = check.Calls > 0 && check.Calls == check.PassedCalls
		result.Passed = result.Passed && check.Passed
		result.CallChecks = append(result.CallChecks, check)
	}
}
