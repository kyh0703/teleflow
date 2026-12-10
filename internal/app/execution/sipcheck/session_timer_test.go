package sipcheck

import (
	"fmt"
	"testing"
)

func TestSessionTimerRequiresActualNegotiatedRefresh(t *testing.T) {
	for _, tc := range []struct{ edge, status string }{
		{"valid UPDATE", "refreshed"},
		{"receiver performs negotiated refresh", "refreshed"},
		{"role reverses for later refreshes", "refreshed"},
		{"successful re-INVITE with ACK", "refreshed"},
		{"valid 422 retry", "refreshed"},
		{"initial 422 retry ignores Min-SE", "invalid-422"},
		{"initial 422 retry reuses CSeq", "invalid-422"},
		{"required 422 never happened", "missing-422"},
		{"valid mid-dialog 422 retry", "refreshed"},
		{"mid-dialog 422 retry does not fix proposal", "invalid-422"},
		{"initial timer not negotiated", "not-negotiated"},
		{"initial interval below RFC minimum", "invalid-negotiation"},
		{"initial ACK missing", "not-acked"},
		{"no refresh happened", "missing-refresh"},
		{"other endpoint tries to refresh", "wrong-refresher"},
		{"different method than expected", "wrong-method"},
		{"unmatched refresh response", "missing-response"},
		{"refresh rejection", "rejected"},
		{"2xx did not renew timer", "not-renewed"},
		{"confirmed refresh arrived too late", "late"},
		{"re-INVITE refresh missing ACK", "missing-ack"},
		{"refresh traffic is on another fork", "missing-refresh"},
		{"refresh timing unavailable", "unavailable-timing"},
	} {
		t.Run(tc.edge, func(t *testing.T) {
			rule := "SESSION TX INVITE ON caller REFRESH UPDATE"
			refresher := "uac"
			invInbound := false
			method := "UPDATE"
			if tc.edge == "receiver performs negotiated refresh" {
				rule, refresher, invInbound = "SESSION RX INVITE ON caller REFRESH UPDATE", "uas", true
			}
			if tc.edge == "role reverses for later refreshes" {
				rule += " CYCLES 2"
			}
			if tc.edge == "successful re-INVITE with ACK" || tc.edge == "re-INVITE refresh missing ACK" || tc.edge == "different method than expected" {
				method = "INVITE"
				if tc.edge != "different method than expected" {
					rule = "SESSION TX INVITE ON caller REFRESH INVITE"
				}
			}
			if tc.edge == "valid 422 retry" || tc.edge == "required 422 never happened" || tc.edge == "valid mid-dialog 422 retry" {
				rule += " RETRY422"
			}
			f := newSessionFixture(t, rule)
			cseq, secs, min := uint32(10), uint32(90), uint32(90)
			if tc.edge == "valid 422 retry" || tc.edge == "initial 422 retry ignores Min-SE" || tc.edge == "initial 422 retry reuses CSeq" {
				f.request(1, "INVITE", "initial-rejected", cseq, invInbound, false, secs, min, refresher)
				f.response(2, "INVITE", "initial-rejected", "reject-tag", cseq, !invInbound, false, 422, 0, 120, "")
				f.ack(3, "initial-rejected", "reject-tag", cseq, invInbound, false)
				if tc.edge != "initial 422 retry reuses CSeq" {
					cseq++
				}
				if tc.edge != "initial 422 retry ignores Min-SE" {
					secs, min = 120, 120
				}
			}
			f.request(5, "INVITE", "invite", cseq, invInbound, false, secs, min, refresher)
			initialInterval := secs
			if tc.edge == "initial timer not negotiated" {
				initialInterval = 0
			}
			if tc.edge == "initial interval below RFC minimum" {
				initialInterval = 30
			}
			f.response(10, "INVITE", "invite", "to", cseq, !invInbound, false, 200, initialInterval, 0, refresher)
			if tc.edge != "initial ACK missing" {
				f.ack(11, "ack-initial", "to", cseq, invInbound, false)
			}
			if tc.edge != "no refresh happened" {
				inbound := false
				if tc.edge == "other endpoint tries to refresh" {
					inbound = true
				}
				reversed := inbound != invInbound
				cseq++
				if tc.edge == "valid mid-dialog 422 retry" || tc.edge == "mid-dialog 422 retry does not fix proposal" {
					f.refreshRequest(20000, method, "refresh-via-422", "to", cseq, inbound, reversed, secs, min, "uac")
					f.response(20001, method, "refresh-via-422", "to", cseq, !inbound, reversed, 422, 0, 120, "")
					cseq++
					if tc.edge == "valid mid-dialog 422 retry" {
						secs, min = 120, 120
					}
				}
				role := "uac"
				if tc.edge == "role reverses for later refreshes" {
					role = ""
				}
				tag := "to"
				if tc.edge == "refresh traffic is on another fork" {
					tag = "another-to-tag"
				}
				f.refreshRequest(43000, method, "refresh-via", tag, cseq, inbound, reversed, secs, min, role)
				replyAt, replyBranch, code, responseSecs, responseRole := int64(43010), "refresh-via", 200, secs, "uac"
				switch tc.edge {
				case "role reverses for later refreshes":
					responseRole = "uas"
				case "unmatched refresh response":
					replyBranch = "unrelated"
				case "refresh rejection":
					code, responseSecs = 488, 0
				case "2xx did not renew timer":
					responseSecs = 0
				case "confirmed refresh arrived too late":
					replyAt = 91000
				case "refresh timing unavailable":
					replyAt = 0
				}
				f.response(replyAt, method, replyBranch, tag, cseq, !inbound, reversed, code, responseSecs, 0, responseRole)
				if method == "INVITE" && tc.edge != "re-INVITE refresh missing ACK" {
					f.ack(replyAt+1, "reinvite-ack", tag, cseq, inbound, reversed)
				}
				if tc.edge == "role reverses for later refreshes" {
					f.refreshRequest(113000, "UPDATE", "other-role", "to", 33, true, true, 90, 90, "uac")
					f.response(113010, "UPDATE", "other-role", "to", 33, false, true, 200, 90, 0, "uac")
				}
			}
			e := f.verdict(t, tc.status)
			if tc.edge == "valid 422 retry" || tc.edge == "valid mid-dialog 422 retry" {
				if e.Rejects422 != 1 || e.MinSE != 120 || e.Cycles != 1 || e.Refreshes[len(e.Refreshes)-1].SessionExpires != 120 {
					t.Fatalf("missing 422 recovery evidence: %+v", e)
				}
			}
			if tc.edge == "role reverses for later refreshes" && (e.Cycles != 2 || e.Refreshes[1].Direction != "received" || e.Refreshes[1].Refresher != "uac") {
				t.Fatalf("wrong ongoing refresher role: %+v", e)
			}
		})
	}
}

func TestSessionTimerExpiryRequiresPeerBYEWithEvidence(t *testing.T) {
	for _, tc := range []struct{ edge, status string }{
		{"real timer expiry", "expired"},
		{"nonrefresher BYE before expiry per RFC", "expired"},
		{"successful refresh happened", "unexpected-refresh"},
		{"other endpoint sends a successful session-modifying UPDATE", "unexpected-refresh"},
		{"scenario cleanup even with expiry marker", "missing-expiry"},
		{"normal BYE without expiry reason", "missing-expiry"},
		{"early BYE", "missing-expiry"},
		{"expiry BYE has no matching response", "missing-expiry"},
		{"refresher sent BYE", "missing-expiry"},
	} {
		t.Run(tc.edge, func(t *testing.T) {
			f := newSessionFixture(t, "SESSION TX INVITE ON caller EXPIRES")
			f.request(1, "INVITE", "invite", 10, false, false, 90, 90, "uac")
			f.response(10, "INVITE", "invite", "to", 10, true, false, 200, 90, 0, "uac")
			f.ack(11, "ack", "to", 10, false, false)
			if tc.edge == "successful refresh happened" {
				f.refreshRequest(45000, "UPDATE", "refreshed", "to", 11, false, false, 90, 90, "uac")
				f.response(45010, "UPDATE", "refreshed", "to", 11, true, false, 200, 90, 0, "uac")
			}
			if tc.edge == "other endpoint sends a successful session-modifying UPDATE" {
				f.refreshRequest(45000, "UPDATE", "other-party", "to", 29, true, true, 90, 90, "uas")
				f.response(45010, "UPDATE", "other-party", "to", 29, false, true, 200, 90, 0, "uas")
			}
			at := int64(90010)
			if tc.edge == "early BYE" {
				at = 40010
			} else if tc.edge == "nonrefresher BYE before expiry per RFC" {
				at = 60010
			}
			inbound := tc.edge != "refresher sent BYE"
			f.packet(at, "BYE", "bye", "to", 12, inbound, inbound, 0, 0, 0, "", tc.edge != "normal BYE without expiry reason", tc.edge == "scenario cleanup even with expiry marker")
			if tc.edge != "expiry BYE has no matching response" {
				f.response(at+1, "BYE", "bye", "to", 12, !inbound, inbound, 200, 0, 0, "")
			}
			e := f.verdict(t, tc.status)
			if tc.status == "expired" && (!e.Expired || e.ByeCode != 200 || e.ByeElapsedMS == nil || *e.ByeElapsedMS != at-10) {
				t.Fatalf("missing measured expiry evidence: %+v", e)
			}
		})
	}
}

type sessionFixture struct {
	tracker *Tracker
	order   int64
}

func newSessionFixture(t *testing.T, rule string) *sessionFixture {
	t.Helper()
	e, err := Parse(rule)
	if err != nil {
		t.Fatal(err)
	}
	return &sessionFixture{tracker: NewTracker([]Expectation{e}, false)}
}

func (f *sessionFixture) verdict(t *testing.T, status string) SessionTimerEvidence {
	t.Helper()
	result := f.tracker.Finish("completed", "", nil)
	if len(result.CallChecks) != 1 || result.Passed != (status == "refreshed" || status == "expired") || len(result.CallChecks[0].Sessions) != 1 {
		t.Fatalf("unexpected result: %+v", result.CallChecks)
	}
	e := result.CallChecks[0].Sessions[0]
	if e.Status != status {
		t.Fatalf("session status %q, want %q: %+v %+v", e.Status, status, e, result.CallChecks[0].Failures)
	}
	return e
}

func (f *sessionFixture) request(at int64, method, branch string, cseq uint32, inbound, reversed bool, secs, min uint32, role string) {
	f.packet(at, method, branch, "", cseq, inbound, reversed, 0, secs, min, role, false, false)
}

func (f *sessionFixture) refreshRequest(at int64, method, branch, tag string, cseq uint32, inbound, reversed bool, secs, min uint32, role string) {
	f.packet(at, method, branch, tag, cseq, inbound, reversed, 0, secs, min, role, false, false)
}

func (f *sessionFixture) response(at int64, method, branch, tag string, cseq uint32, inbound, reversed bool, code int, secs, min uint32, role string) {
	f.packet(at, method, branch, tag, cseq, inbound, reversed, code, secs, min, role, false, false)
}

func (f *sessionFixture) ack(at int64, branch, tag string, cseq uint32, inbound, reversed bool) {
	f.packet(at, "ACK", branch, tag, cseq, inbound, reversed, 0, 0, 0, "", false, false)
}

func (f *sessionFixture) packet(at int64, method, branch, tag string, cseq uint32, inbound, reversed bool, code int, secs, min uint32, role string, expired, cleanup bool) {
	f.order++
	kind, direction, from := "request", "sent", "from"
	if code > 0 {
		kind = "response"
	}
	if inbound {
		direction = "received"
	}
	if reversed {
		from, tag = tag, from
	}
	f.tracker.Observe(map[string]any{
		"source": "sip", "instanceId": "caller", "instanceLabel": "Caller", "sequence": f.order, "timestamp": at, "scenarioCleanup": cleanup,
		"sipMessage": map[string]any{
			"method": method, "messageType": kind, "direction": direction, "fromTag": from, "toTag": tag, "inDialog": tag != "", "callId": "session-call",
			"branch": fmt.Sprintf("z9hG4bK-%s", branch), "cseq": cseq, "responseCode": code,
			"sessionExpires": secs, "sessionExpiresPresent": secs != 0, "minSE": min, "minSEPresent": min != 0,
			"sessionRefresher": role, "supportsTimer": true, "requiresTimer": code >= 200 && code < 300 && secs != 0, "sessionExpired": expired,
		},
	})
}
