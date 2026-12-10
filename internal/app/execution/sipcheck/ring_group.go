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

const ringGroupNumber = `([0-9A-Za-z*#+._-]+)`

var (
	ringGroupHead   = regexp.MustCompile(`(?i)^` + linkSelector + `\s+BY\s+(TOKEN|CALL-ID|ANI)\s+WINNER\s+` + linkSelector + `\s+TO\s+` + ringGroupNumber + `(?:\s+|$)`)
	ringGroupMember = regexp.MustCompile(`(?i)^WITH\s+` + linkSelector + `\s+TO\s+` + ringGroupNumber + `(?:\s+|$)`)
	ringGroupLimit  = regexp.MustCompile(`^<=\s*(\S+)$`)
)

type groupMember struct{ instance, number string }

type ringGroupRule struct {
	caller  string
	mode    linkMode
	members []groupMember
	limitMS int64
}

func parseRingGroup(raw string) (*ringGroupRule, error) {
	const syntax = `expected RINGGROUP caller BY TOKEN|CALL-ID|ANI WINNER desk-a TO 200 WITH desk-b TO 201 [WITH desk-c TO 202 ...] [<= 500ms]`
	raw = strings.TrimSpace(raw)
	head := ringGroupHead.FindStringSubmatch(raw)
	if head == nil {
		return nil, errors.New(syntax)
	}
	caller, err := groupSelector(head[1])
	if err != nil {
		return nil, err
	}
	winner, err := groupSelector(head[3])
	if err != nil {
		return nil, err
	}
	if winner == caller {
		return nil, errors.New("RINGGROUP requires different caller and branch instances")
	}
	r := &ringGroupRule{caller: caller, mode: linkMode(slices.Index(linkModeNames[:], strings.ToUpper(head[2]))), members: []groupMember{{winner, head[4]}}}
	left := raw[len(head[0]):]
	for {
		member := ringGroupMember.FindStringSubmatch(left)
		if member == nil {
			break
		}
		instance, err := groupSelector(member[1])
		if err != nil {
			return nil, err
		}
		if instance == caller || slices.ContainsFunc(r.members, func(m groupMember) bool { return m.instance == instance }) {
			return nil, errors.New("RINGGROUP member instances must be distinct from each other and from the caller")
		}
		if len(r.members) >= 32 {
			return nil, errors.New("RINGGROUP allows at most 32 branch instances")
		}
		r.members = append(r.members, groupMember{instance: instance, number: member[2]})
		left = left[len(member[0]):]
	}
	if len(r.members) < 2 {
		return nil, errors.New(syntax)
	}
	if left != "" {
		limit := ringGroupLimit.FindStringSubmatch(left)
		if limit == nil {
			return nil, errors.New(syntax)
		}
		delay, err := time.ParseDuration(limit[1])
		if err != nil || delay <= 0 || delay%time.Millisecond != 0 {
			return nil, errors.New("RINGGROUP requires a positive whole-millisecond ringing skew limit")
		}
		r.limitMS = delay.Milliseconds()
	}
	return r, nil
}

func RequiresRingGroupChecks(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool { return e.ringGroup != nil })
}

func groupSelector(value string) (string, error) {
	if strings.HasPrefix(value, `"`) {
		var err error
		value, err = strconv.Unquote(value)
		if err != nil {
			return "", errors.New("invalid quoted RINGGROUP instance selector")
		}
	}
	if strings.TrimSpace(value) == "" || strings.ContainsAny(value, "\r\n\x00") {
		return "", errors.New("invalid RINGGROUP instance selector")
	}
	return value, nil
}

func (r *ringGroupRule) String() string {
	var rule strings.Builder
	fmt.Fprintf(&rule, "RINGGROUP %q BY %s WINNER %q TO %s", r.caller, linkModeNames[r.mode], r.members[0].instance, r.members[0].number)
	for _, member := range r.members[1:] {
		fmt.Fprintf(&rule, " WITH %q TO %s", member.instance, member.number)
	}
	if r.limitMS > 0 {
		fmt.Fprintf(&rule, " <= %dms", r.limitMS)
	}
	return rule.String()
}

type groupIndex struct {
	origins  map[string]int
	arrivals map[string][]int
}

func indexRingGroup(invites []linkInvite, mode linkMode) groupIndex {
	index := groupIndex{origins: make(map[string]int), arrivals: make(map[string][]int)}
	for i, invite := range invites {
		if key := invite.key(mode); key != "" {
			if invite.inbound {
				index.arrivals[key] = append(index.arrivals[key], i)
			} else {
				index.origins[key]++
			}
		}
	}
	return index
}

type groupBranch struct {
	evidence RingGroupBranch
	leg      linkInvite
	tx       groupINVITE
	ack      groupPacket
	packets  []groupPacket
}

func (b *groupBranch) evaluate(winner groupPacket) {
	e := &b.evidence
	if e.Status != "" {
		return
	}
	switch {
	case !e.Ringing:
		e.Status = "not-ringing"
	case winner.seq > 0 && b.tx.ringing.seq >= winner.seq:
		e.Status = "out-of-order"
	case e.Winner:
		switch {
		case !successfulSIP(e.FinalCode):
			e.Status = "not-answered"
		case !e.InviteAck:
			e.Status = "not-acked"
		case hasCancelBefore(b.packets, b.tx, b.tx.final.seq):
			e.Status = "out-of-order"
		default:
			e.Status = "winner"
		}
	case successfulSIP(e.FinalCode):
		if winner.seq > 0 && (b.tx.final.seq <= winner.seq || hasCancelBefore(b.packets, b.tx, winner.seq)) {
			e.Status = "out-of-order"
			return
		}
		e.ByeCode = groupPeerBYE(b.packets, b.tx.final, b.ack)
		if successfulSIP(e.ByeCode) {
			e.Status = "late-closed"
		} else {
			e.Status = "late-not-closed"
		}
	default:
		cancel, code := groupCancel(b.packets, b.tx)
		e.CancelCode = code
		switch {
		case cancel.seq == 0 && e.FinalCode != 487:
			e.Status = "not-terminated"
		case cancel.seq > 0 && (cancel.seq <= b.tx.ringing.seq || (winner.seq > 0 && cancel.seq <= winner.seq)):
			e.Status = "out-of-order"
		case !successfulSIP(code) || e.FinalCode != 487 || !e.InviteAck || b.tx.final.seq <= cancel.seq:
			e.Status = "cancel-incomplete"
		default:
			e.Status = "cancelled"
		}
	}
}

func (t *ringGroupTracker) matchBranches(rule *ringGroupRule, origin linkInvite, invites []linkInvite, arrivals []int) ([]groupBranch, []RingGroupBranch) {
	branches := make([]groupBranch, len(rule.members))
	for i, member := range rule.members {
		branches[i].evidence = RingGroupBranch{Instance: member.instance, Number: member.number, Winner: i == 0, Status: "missing"}
	}
	var extras []RingGroupBranch
	for _, i := range arrivals {
		leg := invites[i]
		matched := false
		for member, selector := range rule.members {
			if leg.instance == origin.instance || !leg.matches(selector.instance) {
				continue
			}
			branch := &branches[member]
			duplicate := matched || branch.evidence.Status != "missing"
			matched = true
			if duplicate {
				branch.evidence.Status = "ambiguous"
				continue
			}
			*branch = t.observedBranch(leg)
			branch.evidence.Number, branch.evidence.Winner = selector.number, member == 0
			if leg.target != selector.number && branch.evidence.Status == "" {
				branch.evidence.ObservedNumber, branch.evidence.Status = leg.target, "wrong-target"
			}
		}
		if !matched && len(extras) < maxCallFailureSamples {
			extra := t.observedBranch(leg).evidence
			extra.Status = "unexpected"
			extras = append(extras, extra)
		}
	}
	return branches, extras
}

func (t *ringGroupTracker) observedBranch(leg linkInvite) groupBranch {
	b := groupBranch{
		evidence: RingGroupBranch{Instance: leg.displayName(), CallID: leg.callID, Number: leg.target},
		leg:      leg,
		packets:  t.packets[groupCallKey{leg.instance, leg.callID}],
	}
	tx, unique := groupMemberINVITE(b.packets, leg)
	if !unique {
		b.evidence.Status = "ambiguous"
		return b
	}
	b.tx = tx
	b.ack = groupACK(b.packets, tx.final)
	b.evidence.Ringing, b.evidence.FinalCode, b.evidence.InviteAck = tx.ringing.seq > 0, tx.final.code, b.ack.seq > 0
	return b
}

func (t *ringGroupTracker) evaluate(rule *ringGroupRule, origin linkInvite, invites []linkInvite, index groupIndex) (RingGroupEvidence, string) {
	e := RingGroupEvidence{Caller: origin.displayName(), OutboundCallID: origin.callID}
	if rule.limitMS > 0 {
		e.LimitMS = &rule.limitMS
	}
	key := origin.key(rule.mode)
	if key == "" {
		return e, "Cannot correlate ring group: outbound " + linkModeNames[rule.mode] + " is unavailable"
	}
	if index.origins[key] != 1 {
		return e, "Cannot correlate ring group: outbound " + linkModeNames[rule.mode] + " is not unique"
	}
	branches, extras := t.matchBranches(rule, origin, invites, index.arrivals[key])
	winner := &branches[0]
	winningResponse := winner.tx.final
	if !successfulSIP(winningResponse.code) {
		winningResponse = groupPacket{}
	}
	e.CallerConfirmed = groupCallerConfirmed(t.packets[groupCallKey{origin.instance, origin.callID}], origin, winner.leg, winningResponse)
	var earliest, latest int64
	var reason string
	allTimed := true
	e.Branches = make([]RingGroupBranch, 0, len(branches)+len(extras))
	for i := range branches {
		branch := &branches[i]
		branch.evaluate(winningResponse)
		e.Branches = append(e.Branches, branch.evidence)
		if at := branch.tx.ringing.at; at > 0 {
			if earliest == 0 || at < earliest {
				earliest = at
			}
			latest = max(at, latest)
		} else {
			allTimed = false
		}
		if reason == "" {
			reason = groupBranchProblem(branch.evidence)
		}
	}
	if allTimed {
		skew := latest - earliest
		e.RingSkewMS = &skew
	}
	e.Branches = append(e.Branches, extras...)
	switch {
	case reason != "":
		return e, reason
	case len(extras) > 0:
		return e, fmt.Sprintf("Unexpected ringing branch: %q TO %q", extras[0].Instance, extras[0].Number)
	case !e.CallerConfirmed:
		return e, "Caller did not send an ACK for the successful ring-group INVITE on a verifiable dialog"
	case rule.limitMS > 0 && e.RingSkewMS == nil:
		return e, "Ringing skew is unavailable: a branch has no valid 180 timestamp"
	case rule.limitMS > 0 && *e.RingSkewMS > rule.limitMS:
		return e, fmt.Sprintf("Ringing skew exceeded %d ms (%d ms measured)", rule.limitMS, *e.RingSkewMS)
	default:
		e.Passed = true
		return e, ""
	}
}

func groupBranchProblem(branch RingGroupBranch) string {
	var problem string
	switch branch.Status {
	case "winner", "cancelled", "late-closed":
		return ""
	case "missing":
		problem = "no matching inbound INVITE"
	case "ambiguous":
		problem = "multiple inbound INVITEs or final dialogs match this member"
	case "wrong-target":
		problem = fmt.Sprintf("INVITE targeted %q instead of %q", branch.ObservedNumber, branch.Number)
	case "not-ringing":
		problem = "no SIP 180 Ringing on the inbound INVITE"
	case "not-answered":
		problem = "expected winner did not answer with SIP 2xx"
	case "not-acked":
		problem = "the winner's SIP 2xx did not receive its ACK"
	case "cancel-incomplete":
		problem = "matching CANCEL / 2xx and INVITE 487 / ACK did not complete"
	case "late-not-closed":
		problem = "late INVITE 2xx did not complete ACK followed by peer BYE / 2xx"
	case "out-of-order":
		problem = "ringing, winner answer, and branch termination did not occur in the required order"
	default:
		problem = "ringing branch did not terminate"
	}
	return fmt.Sprintf("Branch %q: %s", branch.Instance, problem)
}

func (t *ringGroupTracker) finish(result *Result, invites []linkInvite) {
	var indexes [linkModeCount]*groupIndex
	for _, rule := range t.rules {
		index := indexes[rule.mode]
		if index == nil {
			built := indexRingGroup(invites, rule.mode)
			index = &built
			indexes[rule.mode] = index
		}
		check := CallCheck{Rule: rule.String()}
		for _, origin := range invites {
			if origin.inbound || !origin.matches(rule.caller) {
				continue
			}
			check.Calls++
			evidence, problem := t.evaluate(rule, origin, invites, *index)
			if len(check.RingGroups) < maxCallFailureSamples {
				check.RingGroups = append(check.RingGroups, evidence)
			}
			if evidence.Passed {
				check.PassedCalls++
			} else if len(check.Failures) < maxCallFailureSamples {
				check.Failures = append(check.Failures, CallFailure{CallID: origin.callID, Instance: origin.displayName(), Step: "Ring group and branch teardown", Reason: problem})
			}
		}
		if check.Calls == 0 {
			check.Reason = fmt.Sprintf("No outbound INVITE was observed from %q", rule.caller)
		}
		check.Passed = check.Calls > 0 && check.Calls == check.PassedCalls
		result.Passed = result.Passed && check.Passed
		result.CallChecks = append(result.CallChecks, check)
	}
}
