package sipcheck

import (
	"cmp"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var prackSyntax = regexp.MustCompile(`(?i)^(RX|TX)\s+INVITE=([0-9]{3})(?:\s+ON\s+` + linkSelector + `)?(?:\s+<=\s*(\S+))?$`)

type prackRule struct {
	inbound bool
	code    int
	on      string
	limitMS int64
}

func parsePRACK(raw string) (*prackRule, error) {
	parts := prackSyntax.FindStringSubmatch(strings.TrimSpace(raw))
	if parts == nil {
		return nil, errors.New(`expected PRACK RX|TX INVITE=183 [ON "Instance"] [<= 1000ms]`)
	}
	code, _ := strconv.Atoi(parts[2])
	if code < 101 || code > 199 {
		return nil, errors.New("PRACK requires a provisional INVITE response code from 101 to 199")
	}
	r := prackRule{inbound: strings.EqualFold(parts[1], "RX"), code: code, on: parts[3]}
	if strings.HasPrefix(r.on, `"`) {
		var err error
		r.on, err = strconv.Unquote(r.on)
		if err != nil || strings.TrimSpace(r.on) == "" || strings.ContainsAny(r.on, "\r\n\x00") {
			return nil, errors.New("PRACK requires a valid instance label or ID after ON")
		}
	}
	if parts[4] != "" {
		limit, err := time.ParseDuration(parts[4])
		if err != nil || limit <= 0 || limit%time.Millisecond != 0 {
			return nil, errors.New("PRACK requires a positive whole-millisecond confirmation limit")
		}
		r.limitMS = limit.Milliseconds()
	}
	return &r, nil
}

func (r *prackRule) String() string {
	dir := "TX"
	if r.inbound {
		dir = "RX"
	}
	text := fmt.Sprintf("PRACK %s INVITE=%d", dir, r.code)
	if r.on != "" {
		text += fmt.Sprintf(" ON %q", r.on)
	}
	if r.limitMS > 0 {
		text += fmt.Sprintf(" <= %dms", r.limitMS)
	}
	return text
}

func RequiresPRACKChecks(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool { return e.prack != nil })
}

type prackCallKey struct{ instance, callID, fromTag string }

type prackRAck struct {
	rseq, cseq uint32
	method     string
	hasCSeq    bool
}

type prackPacket struct {
	tx        callTransaction
	rack      prackRAck
	toTag     string
	order, at int64
	code      int
	rseq      uint32
	inbound   bool
	isPRACK   bool
	requires  bool
	supports  bool
	hasSDP    bool
}

type prackCall struct {
	key     prackCallKey
	label   string
	packets []prackPacket
}

type prackTracker struct {
	rules []*prackRule
	index map[prackCallKey]int
	calls []prackCall
}

func (t *prackTracker) observe(event, msg map[string]any, method string) {
	if len(t.rules) == 0 || (method != "INVITE" && method != "PRACK") || event["scenarioCleanup"] == true {
		return
	}
	var key prackCallKey
	key.instance, _ = event["instanceId"].(string)
	key.callID, _ = msg["callId"].(string)
	key.fromTag, _ = msg["fromTag"].(string)
	var p prackPacket
	p.order, _ = event["sequence"].(int64)
	p.at, _ = event["timestamp"].(int64)
	p.tx.branch, _ = msg["branch"].(string)
	p.toTag, _ = msg["toTag"].(string)
	p.isPRACK = method == "PRACK"
	direction, _ := msg["direction"].(string)
	kind, _ := msg["messageType"].(string)
	cseq, hasCSeq := msg["cseq"].(uint32)
	if key.instance == "" || key.callID == "" || key.fromTag == "" || p.tx.branch == "" || !hasCSeq ||
		p.order <= 0 || (direction != "sent" && direction != "received") || (kind != "request" && kind != "response") {
		return
	}
	p.tx.seq, p.inbound = cseq, direction == "received"
	if kind == "response" {
		p.code, _ = msg["responseCode"].(int)
		if p.code <= 100 || p.code > 699 || (p.isPRACK && p.code < 200) {
			return
		}
		p.rseq, _ = msg["rseq"].(uint32)
		p.hasSDP, _ = msg["hasSDP"].(bool)
	} else if p.isPRACK {
		p.rack.rseq, _ = msg["rackRSeq"].(uint32)
		p.rack.cseq, p.rack.hasCSeq = msg["rackCSeq"].(uint32)
		p.rack.method, _ = msg["rackMethod"].(string)
	} else if p.toTag != "" || msg["inDialog"] == true {
		return
	}
	p.requires, _ = msg["require100rel"].(bool)
	p.supports, _ = msg["supported100rel"].(bool)
	if !p.inbound {
		start, _ := event["prackSIPSequence"].(int64)
		startAt, _ := event["prackSIPTimestamp"].(int64)
		if start <= 0 && !p.isPRACK && p.code > 100 && p.code < 200 {
			start, _ = event["ringGroupSendSequence"].(int64)
			startAt, _ = event["ringGroupSendTimestamp"].(int64)
		}
		if start > 0 && start < p.order {
			p.order = start
			if startAt > 0 {
				p.at = startAt
			}
		}
	}
	if t.index == nil {
		t.index = make(map[prackCallKey]int)
	}
	i, exists := t.index[key]
	if !exists {
		label, _ := event["instanceLabel"].(string)
		if label == "" {
			label = key.instance
		}
		i = len(t.calls)
		t.index[key] = i
		t.calls = append(t.calls, prackCall{key: key, label: label})
	}
	t.calls[i].packets = append(t.calls[i].packets, p)
}

func (t *prackTracker) finish(result *Result, observe callFailureSink) {
	for i := range t.calls {
		slices.SortStableFunc(t.calls[i].packets, func(a, b prackPacket) int { return cmp.Compare(a.order, b.order) })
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
		check.Passed = check.Calls > 0 && check.PassedCalls == check.Calls
		result.Passed = result.Passed && check.Passed
		result.CallChecks = append(result.CallChecks, check)
	}
}
