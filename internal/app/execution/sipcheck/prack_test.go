package sipcheck

import (
	"testing"
)

func TestPRACKRequiresMatchingReliableProvisionalAndTransaction(t *testing.T) {
	for _, tc := range []struct{ edge, status string }{
		{edge: "receiving peer", status: "acknowledged"},
		{edge: "sending peer", status: "acknowledged"},
		{edge: "retransmitted provisional", status: "acknowledged"},
		{edge: "reply log raced sent PRACK log", status: "acknowledged"},
		{edge: "zero INVITE CSeq", status: "acknowledged"},
		{edge: "missing provisional", status: "missing-provisional"},
		{edge: "ordinary 183", status: "not-reliable"},
		{edge: "100rel not negotiated", status: "not-negotiated"},
		{edge: "malformed RSeq", status: "invalid-rseq"},
		{edge: "first RSeq exceeds RFC range", status: "invalid-rseq"},
		{edge: "missing PRACK", status: "missing-prack"},
		{edge: "wrong RAck RSeq", status: "invalid-rack"},
		{edge: "wrong RAck CSeq", status: "invalid-rack"},
		{edge: "wrong RAck method", status: "invalid-rack"},
		{edge: "PRACK reuses INVITE CSeq", status: "invalid-rack"},
		{edge: "same RSeq not enough across two forks", status: "missing-prack"},
		{edge: "second reliable response skips RSeq", status: "invalid-rseq"},
		{edge: "second reliable response precedes first PRACK", status: "out-of-order"},
		{edge: "PRACK response belongs to other transaction", status: "missing-response"},
		{edge: "correct PRACK rejected", status: "rejected"},
		{edge: "PRACK response exceeds deadline", status: "late"},
		{edge: "PRACK response timestamp missing", status: "unavailable-timing"},
		{edge: "final INVITE accepted before PRACK for reliable SDP", status: "out-of-order"},
	} {
		t.Run(tc.edge, func(t *testing.T) {
			rule := `PRACK RX INVITE=183 ON "Desk A" <= 500ms`
			inviteDirection, provisionalDirection := "sent", "received"
			if tc.edge == "sending peer" {
				rule = `PRACK TX INVITE=183 ON desk-a <= 500ms`
				inviteDirection, provisionalDirection = "received", "sent"
			}
			e, err := Parse(rule)
			if err != nil {
				t.Fatal(err)
			}
			f := prackFixture{tracker: NewTracker([]Expectation{e}, false), invite: inviteDirection, provisional: provisionalDirection}
			inviteCSeq := uint32(41)
			if tc.edge == "zero INVITE CSeq" {
				inviteCSeq = 0
			}
			f.packet(1, inviteDirection, "INVITE", "invite-via", "", inviteCSeq, 0,
				map[string]any{"supported100rel": tc.edge != "100rel not negotiated"})
			provisional := map[string]any{"require100rel": tc.edge != "ordinary 183", "rseq": uint32(50), "hasSDP": true}
			switch tc.edge {
			case "malformed RSeq", "ordinary 183":
				delete(provisional, "rseq")
			case "first RSeq exceeds RFC range":
				provisional["rseq"] = uint32(1 << 31)
			}
			if tc.edge != "missing provisional" {
				f.packet(2, provisionalDirection, "INVITE", "invite-via", "to-a", inviteCSeq, 183, provisional)
			}
			if tc.edge == "retransmitted provisional" {
				f.packet(3, provisionalDirection, "INVITE", "invite-via", "to-a", inviteCSeq, 183, provisional)
			}
			if tc.edge == "same RSeq not enough across two forks" {
				f.packet(3, provisionalDirection, "INVITE", "invite-via", "to-b", inviteCSeq, 183, provisional)
			}
			if tc.edge == "final INVITE accepted before PRACK for reliable SDP" {
				f.packet(3, provisionalDirection, "INVITE", "invite-via", "to-a", inviteCSeq, 200, nil)
			}
			if tc.edge == "second reliable response precedes first PRACK" {
				f.offer(3, "to-a", inviteCSeq, 51)
			}
			if tc.edge != "missing PRACK" && tc.edge != "missing provisional" {
				reqCSeq := inviteCSeq + 1
				rack := map[string]any{"rackRSeq": uint32(50), "rackCSeq": inviteCSeq, "rackMethod": "INVITE"}
				code := 200
				switch tc.edge {
				case "wrong RAck RSeq":
					rack["rackRSeq"], code = uint32(99), 481
				case "wrong RAck CSeq":
					rack["rackCSeq"], code = inviteCSeq+7, 481
				case "wrong RAck method":
					rack["rackMethod"], code = "UPDATE", 481
				case "PRACK reuses INVITE CSeq":
					reqCSeq, code = inviteCSeq, 500
				case "correct PRACK rejected":
					code = 481
				}
				at := int64(4)
				if tc.edge == "reply log raced sent PRACK log" {
					at = 6
					rack["prackSIPSequence"] = int64(4)
				}
				f.packet(at, inviteDirection, "PRACK", "prack-via", "to-a", reqCSeq, 0, rack)
				responseVia, responseOrder := "prack-via", int64(5)
				var response map[string]any
				switch tc.edge {
				case "PRACK response belongs to other transaction":
					responseVia = "other-via"
				case "PRACK response exceeds deadline":
					responseOrder = 60
				case "PRACK response timestamp missing":
					response = map[string]any{"wireTimestamp": int64(0)}
				}
				f.packet(responseOrder, provisionalDirection, "PRACK", responseVia, "to-a", reqCSeq, code, response)
			}
			if tc.edge == "second reliable response skips RSeq" {
				f.offer(7, "to-a", inviteCSeq, 53)
				f.acknowledge(8, "to-a", inviteCSeq, 53)
			}
			if tc.edge == "second reliable response precedes first PRACK" {
				f.acknowledge(8, "to-a", inviteCSeq, 51)
			}
			r := f.tracker.Finish("completed", "", nil)
			if r.Passed != (tc.status == "acknowledged") || len(r.CallChecks) != 1 || r.CallChecks[0].Calls != 1 || len(r.CallChecks[0].PRACKs) == 0 {
				t.Fatalf("wrong PRACK verdict: %+v", r.CallChecks)
			}
			samples := r.CallChecks[0].PRACKs
			last := samples[len(samples)-1]
			if last.Status != tc.status || last.ProvisionalCode != 183 || last.Direction != provisionalDirection {
				t.Fatalf("wrong PRACK sample %+v, want %q", last, tc.status)
			}
			if tc.edge == "retransmitted provisional" && (len(samples) != 1 || last.Retransmissions != 1) {
				t.Fatalf("retransmission became a second exchange: %+v", samples)
			}
			if tc.edge == "wrong RAck RSeq" && (last.RackRSeq != 99 || last.PRACKCode != 481) {
				t.Fatalf("wrong RAck diagnostics discarded the actual request and reply: %+v", last)
			}
			if tc.edge == "zero INVITE CSeq" && (last.RackCSeq == nil || *last.RackCSeq != 0) {
				t.Fatalf("zero RAck CSeq was discarded: %+v", last)
			}
		})
	}
}

func TestPRACKRejectsInvalidRuleSyntax(t *testing.T) {
	for _, text := range []string{`PRACK INVITE=183`, `PRACK RX INVITE=100`, `PRACK RX INVITE=200`, `PRACK RS INVITE=183`, `PRACK TX INVITE=180 <= 0ms`, `PRACK TX INVITE=180 <= 250us`} {
		if _, err := Parse(text); err == nil {
			t.Fatalf("accepted invalid PRACK rule: %q", text)
		}
	}
}

type prackFixture struct {
	tracker             *Tracker
	invite, provisional string
}

func (f prackFixture) offer(seq int64, tag string, cseq, rseq uint32) {
	f.packet(seq, f.provisional, "INVITE", "invite-via", tag, cseq, 183, map[string]any{"require100rel": true, "rseq": rseq})
}

func (f prackFixture) acknowledge(seq int64, tag string, cseq, rseq uint32) {
	f.packet(seq, f.invite, "PRACK", "second-prack", tag, cseq+2, 0, map[string]any{"rackRSeq": rseq, "rackCSeq": cseq, "rackMethod": "INVITE"})
	f.packet(seq+1, f.provisional, "PRACK", "second-prack", tag, cseq+2, 200, nil)
}

func (f prackFixture) packet(seq int64, direction, method, via, toTag string, cseq uint32, code int, extra map[string]any) {
	kind := "request"
	if code != 0 {
		kind = "response"
	}
	msg := map[string]any{
		"callId": "wire-call", "fromTag": "remote-from", "toTag": toTag, "inDialog": toTag != "", "branch": via, "cseq": cseq,
		"method": method, "direction": direction, "messageType": kind, "responseCode": code,
	}
	event := map[string]any{"source": "sip", "sequence": seq, "timestamp": 1000 + seq*10, "instanceId": "desk-a", "instanceLabel": "Desk A", "sipMessage": msg}
	for k, v := range extra {
		switch k {
		case "wireTimestamp":
			event["timestamp"] = v
		case "prackSIPSequence":
			event[k] = v
		default:
			msg[k] = v
		}
	}
	f.tracker.Observe(event)
}
