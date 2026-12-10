package sipcheck

import (
	"strings"
	"testing"
)

func TestRingGroupParallelRingingAndTeardown(t *testing.T) {
	for _, tc := range []struct{ edge, want string }{
		{edge: "cancelled", want: "cancelled"},
		{edge: "late", want: "late-closed"},
		{edge: "missing", want: "missing"},
		{edge: "wrong-number", want: "wrong-target"},
		{edge: "no-ringing", want: "not-ringing"},
		{edge: "sequential", want: "out-of-order"},
		{edge: "pre-winner-cancel", want: "out-of-order"},
		{edge: "cancel-tx", want: "cancel-incomplete"},
		{edge: "cancel-no-ack", want: "cancel-incomplete"},
		{edge: "too-late-no-bye", want: "late-not-closed"},
		{edge: "too-late-cleanup", want: "late-not-closed"},
		{edge: "too-late-wrong-bye-tag", want: "late-not-closed"},
		{edge: "too-late-no-ack", want: "late-not-closed"},
		{edge: "too-late-local-bye", want: "late-not-closed"},
		{edge: "too-late-before-winner", want: "out-of-order"},
		{edge: "too-late-cancel-before-winner", want: "out-of-order"},
		{edge: "duplicate-member", want: "ambiguous"},
		{edge: "unexpected-member", want: "unexpected"},
		{edge: "skew", want: "cancelled"},
		{edge: "caller-not-acked", want: "cancelled"},
		{edge: "caller-wrong-proxy-dialog", want: "cancelled"},
	} {
		t.Run(tc.edge, func(t *testing.T) {
			rule := `RINGGROUP caller BY TOKEN WINNER "Desk A" TO 200 WITH desk-b TO 201 WITH desk-c TO 202`
			if tc.edge == "skew" {
				rule += ` <= 5ms`
			} else {
				rule += ` <= 500ms`
			}
			expect, err := Parse(rule)
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{expect}, false)
			origin := ringGroupFixture{tracker: tracker, instance: "caller", id: "call-a", number: "600", inbound: false}
			a := ringGroupFixture{tracker: tracker, instance: "a", label: "Desk A", id: "call-b", number: "200", inbound: true}
			b := ringGroupFixture{tracker: tracker, instance: "desk-b", id: "call-c", number: "201", inbound: true}
			c := ringGroupFixture{tracker: tracker, instance: "desk-c", id: "call-d", number: "202", inbound: true}
			if tc.edge == "caller-wrong-proxy-dialog" {
				origin.id = a.id
			}
			origin.invite(1)
			a.invite(2)
			b.invite(3)
			if tc.edge == "wrong-number" {
				c.number = "999"
			}
			if tc.edge != "missing" {
				c.invite(4)
			}
			if tc.edge == "duplicate-member" || tc.edge == "unexpected-member" {
				extra := c
				extra.id = "unexpected-call"
				if tc.edge == "unexpected-member" {
					extra.instance = "desk-x"
				}
				extra.invite(5)
			}
			a.response(10, 180)
			b.response(11, 180)
			if tc.edge != "no-ringing" {
				ringAt := int64(12)
				if tc.edge == "sequential" {
					ringAt = 23
				}
				c.response(ringAt, 180)
			}
			a.response(20, 200)
			a.ack(21, "new-ack", "to")
			if tc.edge == "caller-wrong-proxy-dialog" {
				origin.packet(22, "INVITE", "i", "unrelated-dialog", 1, 200, true, false)
				origin.ack(23, "new-ack", "unrelated-dialog")
			} else {
				origin.response(22, 200)
				if tc.edge != "caller-not-acked" {
					origin.ack(23, "new-ack", "to")
				}
			}
			b.cancel(25, true, "i")
			switch {
			case tc.edge == "late" || strings.HasPrefix(tc.edge, "too-late-"):
				answerAt := int64(28)
				if tc.edge == "too-late-before-winner" {
					answerAt = 19
				}
				if tc.edge == "too-late-cancel-before-winner" {
					c.packet(14, "CANCEL", "i", "", 1, 0, true, false)
					c.packet(15, "CANCEL", "i", "", 1, 200, false, false)
				}
				c.response(answerAt, 200)
				if tc.edge != "too-late-no-ack" {
					c.ack(30, "i-ack", "to")
				}
				if tc.edge != "too-late-no-bye" {
					byeTag := "to"
					if tc.edge == "too-late-wrong-bye-tag" {
						byeTag = "wrong-fork"
					}
					c.bye(35, byeTag, tc.edge == "too-late-cleanup", tc.edge == "too-late-local-bye")
				}
			case tc.edge == "pre-winner-cancel":
				c.cancel(15, true, "i")
			case tc.edge == "cancel-tx":
				c.cancel(30, true, "wrong-cancel-tx")
			default:
				c.cancel(30, tc.edge != "cancel-no-ack", "i")
			}
			result := tracker.Finish("completed", "", nil)
			passed := tc.edge == "late" || tc.edge == "cancelled"
			if len(result.CallChecks) != 1 || result.Passed != passed {
				t.Fatalf("wrong call verdict: %+v", result.CallChecks)
			}
			check := result.CallChecks[0]
			if len(check.RingGroups) != 1 || check.RingGroups[0].Passed != passed {
				t.Fatalf("missing or incorrect group evidence: %+v", check)
			}
			group := check.RingGroups[0]
			if got := group.Branches[len(group.Branches)-1].Status; got != tc.want {
				t.Fatalf("last branch status %q, want %q: %+v", got, tc.want, group.Branches)
			}
			if tc.edge == "wrong-number" {
				branch := group.Branches[2]
				if branch.ObservedNumber != "999" || !branch.Ringing || branch.FinalCode != 487 || !branch.InviteAck {
					t.Fatalf("wrong destination must not hide the branch's observed SIP traffic: %+v", branch)
				}
			}
			if tc.edge == "skew" && (group.RingSkewMS == nil || *group.RingSkewMS != 20 || !strings.Contains(check.Failures[0].Reason, "skew")) {
				t.Fatalf("missing staggered ringing failure: %+v", check)
			}
		})
	}
}

func TestRingGroupRejectsIncompleteOrDuplicateMembers(t *testing.T) {
	for _, raw := range []string{
		`RINGGROUP caller BY TOKEN WINNER a TO 200`,
		`RINGGROUP caller BY TOKEN WINNER a TO 200 WITH a TO 201`,
		`RINGGROUP caller BY TOKEN WINNER caller TO 200 WITH b TO 201`,
		`RINGGROUP caller BY TOKEN WINNER a TO 200 WITH b TO 201 <= 0ms`,
		`RINGGROUP caller BY TOKEN WINNER a TO 200 WITH b TO 201 <= 250us`,
	} {
		if _, err := Parse(raw); err == nil {
			t.Fatalf("invalid group was accepted: %q", raw)
		}
	}
}

type ringGroupFixture struct {
	tracker                     *Tracker
	instance, label, id, number string
	inbound                     bool
}

func (f ringGroupFixture) invite(at int64) {
	f.packet(at, "INVITE", "i", "", 1, 0, f.inbound, false)
}

func (f ringGroupFixture) response(at int64, code int) {
	f.packet(at, "INVITE", "i", "to", 1, code, !f.inbound, false)
}

func (f ringGroupFixture) ack(at int64, branch, tag string) {
	f.packet(at, "ACK", branch, tag, 1, 0, f.inbound, false)
}

func (f ringGroupFixture) cancel(at int64, ack bool, branch string) {
	f.packet(at, "CANCEL", branch, "", 1, 0, true, false)
	f.packet(at+1, "CANCEL", branch, "", 1, 200, false, false)
	f.packet(at+2, "INVITE", "i", "cancel-final-tag", 1, 487, false, false)
	if ack {
		f.ack(at+3, "i", "cancel-final-tag")
	}
}

func (f ringGroupFixture) bye(at int64, tag string, auto, local bool) {
	f.packet(at, "BYE", "bye", tag, 2, 0, !local, auto)
	f.packet(at+1, "BYE", "bye", tag, 2, 200, local, auto)
}

func (f ringGroupFixture) packet(at int64, method, branch, tag string, cseq uint32, code int, inbound, auto bool) {
	direction, kind := "sent", "request"
	if inbound {
		direction = "received"
	}
	if code > 0 {
		kind = "response"
	}
	f.tracker.Observe(map[string]any{
		"source": "sip", "instanceId": f.instance, "instanceLabel": f.label, "sequence": at, "timestamp": 1000 + 10*at, "scenarioCleanup": auto,
		"sipMessage": map[string]any{
			"callId": f.id, "cseq": cseq, "branch": branch, "method": method, "direction": direction, "messageType": kind,
			"fromTag": "from", "toTag": tag, "from": "100", "to": f.number, "inDialog": tag != "", "responseCode": code, "correlationToken": "marked-call",
		},
	})
}
