package sipcheck

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const linkSelector = `("(?:[^"\\]|\\.)+"|[^\s"<]+)`

var linkSyntax = regexp.MustCompile(`(?i)^` + linkSelector + `\s+->\s+` + linkSelector + `\s+BY\s+(TOKEN|CALL-ID|ANI)(?:\s+TO\s+` + linkSelector + `)?(?:\s+<=\s*(\S+))?(?:\s+(AUDIO|NAT|RESUME-AUDIO)(?:\s+<=\s*(\S+))?)?(?:\s+WHERE\s+(.+))?$`)

type linkMode uint8

const (
	linkToken linkMode = iota
	linkCallID
	linkANI
	linkModeCount
)

var linkModeNames = [linkModeCount]string{"TOKEN", "CALL-ID", "ANI"}

type linkRule struct {
	source, receiver, target string
	mode                     linkMode
	limitMS                  int64
	resumeLimitMS            int64
	audio                    bool
	resume                   bool
	nat                      bool
	routing                  []routingAssertion
}

func parseLegLink(raw string) (*linkRule, error) {
	parts := linkSyntax.FindStringSubmatch(strings.TrimSpace(raw))
	if parts == nil {
		return nil, errors.New(`expected LINK "Caller" -> "Receiver" BY TOKEN|CALL-ID|ANI [TO number] [<= 1500ms] [AUDIO | NAT | RESUME-AUDIO [<= 1500ms]] [WHERE RX FIELD OPERATOR ...]`)
	}
	var rule linkRule
	for i, field := range []*string{&rule.source, &rule.receiver, &rule.target} {
		text := parts[[3]int{1, 2, 4}[i]]
		if strings.HasPrefix(text, `"`) {
			value, err := strconv.Unquote(text)
			if err != nil || strings.TrimSpace(value) == "" || strings.ContainsAny(value, "\r\n\x00") {
				return nil, errors.New("LINK requires valid nonempty instance selectors and target")
			}
			text = value
		}
		*field = text
	}
	if rule.source == rule.receiver {
		return nil, errors.New("LINK requires different outbound and inbound instances")
	}
	rule.mode = linkMode(slices.Index(linkModeNames[:], strings.ToUpper(parts[3])))
	if parts[5] != "" {
		delay, err := time.ParseDuration(parts[5])
		if err != nil || delay <= 0 || delay%time.Millisecond != 0 {
			return nil, errors.New("LINK requires a positive whole-millisecond time limit such as 1500ms")
		}
		rule.limitMS = delay.Milliseconds()
	}
	rule.audio = strings.EqualFold(parts[6], "AUDIO")
	rule.nat = strings.EqualFold(parts[6], "NAT")
	rule.resume = strings.EqualFold(parts[6], "RESUME-AUDIO")
	if parts[7] != "" {
		delay, err := time.ParseDuration(parts[7])
		if !rule.resume || err != nil || delay <= 0 || delay%time.Millisecond != 0 {
			return nil, errors.New("only RESUME-AUDIO accepts a positive whole-millisecond audio recovery limit")
		}
		rule.resumeLimitMS = delay.Milliseconds()
	}
	if parts[8] != "" {
		var err error
		rule.routing, err = parseRoutingAssertions(parts[8])
		if err != nil {
			return nil, err
		}
	}
	return &rule, nil
}

func (r linkRule) String() string {
	rule := fmt.Sprintf("LINK %q -> %q BY %s", r.source, r.receiver, linkModeNames[r.mode])
	if r.target != "" {
		rule += fmt.Sprintf(" TO %q", r.target)
	}
	if r.limitMS > 0 {
		rule += fmt.Sprintf(" <= %dms", r.limitMS)
	}
	if r.audio {
		rule += " AUDIO"
	}
	if r.nat {
		rule += " NAT"
	}
	if r.resume {
		rule += " RESUME-AUDIO"
		if r.resumeLimitMS > 0 {
			rule += fmt.Sprintf(" <= %dms", r.resumeLimitMS)
		}
	}
	if len(r.routing) > 0 {
		var where strings.Builder
		where.WriteString(rule)
		where.WriteString(" WHERE ")
		for i, assertion := range r.routing {
			if i > 0 {
				where.WriteString("; ")
			}
			where.WriteString(assertion.String())
		}
		return where.String()
	}
	return rule
}

func RequiresLinkMarkers(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool {
		return (e.link != nil && e.link.mode == linkToken) || (e.ringGroup != nil && e.ringGroup.mode == linkToken)
	})
}

type linkInviteID struct {
	instance, callID, fromTag string
	inbound                   bool
}

type linkInvite struct {
	linkInviteID
	label, token, ani, target string
	at                        int64
}

func (i linkInvite) matches(selector string) bool {
	return i.label == selector || i.instance == selector
}

func (i linkInvite) displayName() string {
	if i.label != "" {
		return i.label
	}
	return i.instance
}

func (i linkInvite) key(mode linkMode) string {
	switch mode {
	case linkToken:
		return i.token
	case linkCallID:
		return i.callID
	case linkANI:
		digits := strings.TrimPrefix(i.ani, "+")
		if digits != "" && strings.IndexFunc(digits, func(r rune) bool { return r < '0' || r > '9' }) == -1 {
			return i.ani
		}
	}
	return ""
}

type legLinkTracker struct {
	rules             []*linkRule
	seen              map[linkInviteID]struct{}
	invites           []linkInvite
	audio             map[linkInviteID]connectedAudioWindows
	trackAudio        bool
	resumeAudio       resumeAudioTracker
	trackGroupInvites bool
	routing           routingAttempts
	nat               natTracker
}

func (t *legLinkTracker) observe(event, message map[string]any, method string) {
	t.resumeAudio.observe(event, message, method)
	t.routing.observe(event, message, method)
	t.nat.observe(event, message, method)
	if (len(t.rules) == 0 && !t.trackGroupInvites) || method != "INVITE" || message["messageType"] != "request" || message["inDialog"] == true {
		return
	}
	instance, _ := event["instanceId"].(string)
	id, _ := message["callId"].(string)
	if instance == "" || id == "" || (message["direction"] != "received" && message["direction"] != "sent") {
		return
	}
	fromTag, _ := message["fromTag"].(string)
	key := linkInviteID{instance: instance, callID: id, fromTag: fromTag, inbound: message["direction"] == "received"}
	if _, exists := t.seen[key]; exists {
		return
	}
	if t.seen == nil {
		t.seen = make(map[linkInviteID]struct{})
	}
	t.seen[key] = struct{}{}
	invite := linkInvite{linkInviteID: key}
	invite.label, _ = event["instanceLabel"].(string)
	invite.at, _ = event["timestamp"].(int64)
	invite.token, _ = message["correlationToken"].(string)
	invite.ani, _ = message["from"].(string)
	invite.target, _ = message["to"].(string)
	t.invites = append(t.invites, invite)
}

type linkArrivals struct{ count, index int }

type linkIndex struct {
	arrivals map[string]linkArrivals
	origins  map[string]int
}

func indexLinks(invites []linkInvite, mode linkMode) *linkIndex {
	index := &linkIndex{arrivals: make(map[string]linkArrivals), origins: make(map[string]int)}
	for i, invite := range invites {
		key := invite.key(mode)
		if key == "" {
			continue
		}
		if invite.inbound {
			arrivals := index.arrivals[key]
			arrivals.count++
			arrivals.index = i
			index.arrivals[key] = arrivals
		} else {
			index.origins[key]++
		}
	}
	return index
}

func (t *legLinkTracker) finish(result *Result, observe callFailureSink) {
	var indexes [linkModeCount]*linkIndex
	for _, rule := range t.rules {
		index := indexes[rule.mode]
		if index == nil {
			index = indexLinks(t.invites, rule.mode)
			indexes[rule.mode] = index
		}
		if rule.nat {
			check := rule.evaluateNAT(t, index, observe)
			result.Passed = result.Passed && check.Passed
			result.CallChecks = append(result.CallChecks, check)
			continue
		}
		check := rule.evaluate(t, index, observe)
		result.Passed = result.Passed && check.Passed
		result.CallChecks = append(result.CallChecks, check)
	}
}

func (r linkRule) evaluate(t *legLinkTracker, index *linkIndex, observe callFailureSink) CallCheck {
	check := CallCheck{Rule: r.String()}
	expected := fmt.Sprintf("RX %q", r.receiver)
	if r.target != "" {
		expected += fmt.Sprintf(" TO %q", r.target)
	}
	for _, origin := range t.invites {
		if origin.inbound || !origin.matches(r.source) {
			continue
		}
		check.Calls++
		key := origin.key(r.mode)
		arrivals := index.arrivals[key]
		failure := CallFailure{CallID: origin.callID, Instance: origin.displayName(), Step: expected}
		switch {
		case key == "":
			missing := linkModeNames[r.mode]
			if r.mode == linkToken {
				missing = "correlation token"
			}
			failure.Reason = "Cannot verify link: outbound " + missing + " unavailable"
		case index.origins[key] > 1:
			failure.Reason = "Cannot verify link: " + linkModeNames[r.mode] + " is not unique across outbound calls"
		case arrivals.count == 0:
			failure.Reason = "Cannot verify link: no matching inbound INVITE by " + linkModeNames[r.mode]
		case arrivals.count > 1:
			failure.Reason = "Cannot verify link: multiple inbound INVITEs share this " + linkModeNames[r.mode]
		default:
			arrival := t.invites[arrivals.index]
			link := CallLegLink{
				OutboundCallID: origin.callID, OutboundInstance: origin.displayName(),
				InboundCallID: arrival.callID, InboundInstance: arrival.displayName(), Target: arrival.target,
			}
			if origin.at > 0 && arrival.at >= origin.at {
				elapsed := arrival.at - origin.at
				link.ElapsedMS = &elapsed
			}
			var routingProblem CallFailure
			if len(r.routing) > 0 {
				routingProblem = r.verifyRouting(&link, origin, arrival, &t.routing)
			}
			var audioProblem string
			var callerAudio, receiverAudio ConnectedAudioEvidence
			if r.audio {
				callerAudio, receiverAudio, audioProblem = checkConnectedAudio(origin.displayName(), arrival.displayName(), t.audio[origin.linkInviteID], t.audio[arrival.linkInviteID])
			} else if r.resume {
				audioProblem = t.resumeAudio.check(&link, origin, arrival, r.resumeLimitMS)
			}
			switch {
			case !arrival.matches(r.receiver) || (r.target != "" && link.Target != r.target):
				failure.Reason = "Inbound INVITE arrived at the wrong destination"
			case r.limitMS > 0 && link.ElapsedMS == nil:
				failure.Reason = "Cannot verify timing: valid outbound and inbound SIP timestamps were not available"
			case r.limitMS > 0 && *link.ElapsedMS > r.limitMS:
				failure.Reason = "Time from outbound to inbound INVITE exceeded its limit"
				failure.ElapsedMS, failure.LimitMS = link.ElapsedMS, &r.limitMS
			case routingProblem.Reason != "":
				failure = routingProblem
			case audioProblem != "":
				failure.Reason = audioProblem
				if r.resume {
					failure.Step = "Audio recovery after hold on both SIP legs"
				}
			default:
				link.Passed = true
				check.PassedCalls++
			}
			if !link.Passed && failure.Step == expected && len(check.Failures) < maxCallFailureSamples {
				failure.Observed = fmt.Sprintf("RX %q TO %q (Call-ID %s)", link.InboundInstance, link.Target, link.InboundCallID)
			}
			if len(check.Links) < maxCallFailureSamples {
				if r.audio {
					link.OutboundAudio, link.InboundAudio = &callerAudio, &receiverAudio
				}
				check.Links = append(check.Links, link)
			}
		}
		if failure.Reason != "" {
			observe.record(&check, failure)
		}
	}
	if check.Calls == 0 {
		check.Reason = fmt.Sprintf("No outbound INVITEs were observed from %q", r.source)
	}
	check.Passed = check.Calls > 0 && check.PassedCalls == check.Calls
	return check
}
