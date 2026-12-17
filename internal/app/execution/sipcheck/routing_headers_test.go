package sipcheck

import (
	"strings"
	"testing"

	"teleflow/internal/core/execution/ports"
)

func TestLinkRoutingHeadersNeverPassUnverifiedHeaderValues(t *testing.T) {
	for _, tc := range []struct{ name, edge, status, field string }{
		{name: "header checks succeed", status: "matched"},
		{name: "history lost despite successful connection", edge: "missing", status: "missing", field: "HISTORY-INFO"},
		{name: "initial destination not at start of history", edge: "order", status: "mismatch", field: "HISTORY-INFO"},
		{name: "invalid URI does not expose raw value", edge: "malformed", status: "malformed", field: "HISTORY-INFO"},
		{name: "no capture is not proof of absence", edge: "unavailable", status: "unavailable", field: "REQUEST-URI"},
		{name: "competing asserted identities", edge: "competing-pai", status: "mismatch", field: "P-ASSERTED-IDENTITY"},
		{name: "changed From user", edge: "changed-from", status: "mismatch", field: "FROM"},
		{name: "privacy is exact token", edge: "partial-privacy", status: "mismatch", field: "PRIVACY"},
		{name: "unexpected forwarded diversion", edge: "privacy-leak", status: "unexpected", field: "DIVERSION"},
		{name: "malformed header is not absent", edge: "bad-absent", status: "malformed", field: "DIVERSION"},
		{name: "corrected route after rejected initial attempt", edge: "retry-valid", status: "matched"},
		{name: "accepted retry changes routing", edge: "retry-invalid", status: "missing", field: "HISTORY-INFO"},
		{name: "accepted retry carries another call marker", edge: "retry-marker", status: "unavailable", field: "FROM"},
		{name: "inconsistent retransmit cannot supply evidence", edge: "changed-retransmit", status: "unavailable", field: "REQUEST-URI"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const rule = `LINK "Caller WHERE Lab" -> receiver BY TOKEN TO 4002 WHERE TX REQUEST-URI = 600; RX FROM SAME; RX HISTORY-INFO FIRST 4001; RX P-ASSERTED-IDENTITY = +8220000; RX PRIVACY HAS ID; RX DIVERSION ABSENT`
			link, err := Parse(rule)
			if err != nil {
				t.Fatal(err)
			}
			answer, err := Parse("INVITE=200")
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{link, answer}, false)
			a := map[string]ports.RoutingHeaderValue{"REQUEST-URI": {Values: []string{"600"}}, "FROM": {Values: []string{"100"}}}
			b := map[string]ports.RoutingHeaderValue{
				"REQUEST-URI": {Values: []string{"4002"}}, "FROM": {Values: []string{"100"}}, "HISTORY-INFO": {Values: []string{"4001", "4002"}},
				"P-ASSERTED-IDENTITY": {Values: []string{"+8220000", "+8220000"}}, "PRIVACY": {Values: []string{"user", "id"}},
			}
			switch tc.edge {
			case "missing", "retry-valid":
				delete(b, "HISTORY-INFO")
			case "order":
				b["HISTORY-INFO"] = ports.RoutingHeaderValue{Values: []string{"4002", "4001"}}
			case "malformed":
				b["HISTORY-INFO"] = ports.RoutingHeaderValue{Malformed: true, Values: []string{"must-not-export"}}
			case "unavailable":
				a = nil
			case "competing-pai":
				b["P-ASSERTED-IDENTITY"] = ports.RoutingHeaderValue{Values: []string{"+8220000", "+8220001"}}
			case "changed-from":
				b["FROM"] = ports.RoutingHeaderValue{Values: []string{"999"}}
			case "partial-privacy":
				b["PRIVACY"] = ports.RoutingHeaderValue{Values: []string{"userid"}}
			case "privacy-leak":
				b["DIVERSION"] = ports.RoutingHeaderValue{Values: []string{"4001"}}
			case "bad-absent":
				b["DIVERSION"] = ports.RoutingHeaderValue{Malformed: true}
			}
			f := routingFixture{tracker: tracker}
			f.packet("caller", "Caller WHERE Lab", "orig", "sent", "from-a", "orig-via", "600", 1, 0, a)
			f.packet("receiver", "Desk", "new", "received", "from-b", "rx-via", "4002", 1, 0, b)
			if tc.edge == "changed-retransmit" {
				f.packet("caller", "Caller WHERE Lab", "orig", "sent", "from-a", "orig-via", "600", 1, 0, nil)
			}
			via, cseq := "rx-via", uint32(1)
			if strings.HasPrefix(tc.edge, "retry-") {
				f.packet("receiver", "Desk", "new", "sent", "from-b", via, "4002", cseq, 401, nil)
				via, cseq = "retry-via", 2
				retry := make(map[string]ports.RoutingHeaderValue, len(b))
				for field, value := range b {
					retry[field] = value
				}
				if tc.edge == "retry-invalid" {
					delete(retry, "HISTORY-INFO")
				} else {
					retry["HISTORY-INFO"] = ports.RoutingHeaderValue{Values: []string{"4001", "4002"}}
				}
				if tc.edge == "retry-marker" {
					f.marker = "different-call-token"
				}
				f.packet("receiver", "Desk", "new", "received", "from-b", via, "4002", cseq, 0, retry)
			}
			f.packet("receiver", "Desk", "new", "sent", "from-b", via, "4002", cseq, 200, nil)
			f.packet("caller", "Caller WHERE Lab", "orig", "received", "from-a", "orig-via", "600", 1, 200, nil)
			r := tracker.Finish("completed", "", nil)
			if len(r.Checks) != 1 || !r.Checks[0].Passed || r.Passed != (tc.status == "matched") || len(r.CallChecks) != 1 {
				t.Fatalf("wrong route result with successful SIP 200: %+v", r)
			}
			check := r.CallChecks[0]
			if len(check.Links) != 1 || len(check.Links[0].RoutingChecks) != 6 {
				t.Fatalf("missing paired routing checks: %+v", check)
			}
			for _, item := range check.Links[0].RoutingChecks {
				if (tc.field == "" && !item.Passed) || (item.Field == tc.field && (item.Passed || item.Status != tc.status)) {
					t.Fatalf("wrong evidence for %s: %+v", tc.field, item)
				}
				if strings.Contains(strings.Join(item.Observed, ","), "must-not-export") {
					t.Fatal("malformed raw header was retained in the result")
				}
			}
			step := tc.field
			switch tc.edge {
			case "retry-marker":
				step = "RX initial INVITE"
			case "changed-retransmit":
				step = "TX initial INVITE"
			}
			if step != "" && (len(check.Failures) != 1 || !strings.Contains(check.Failures[0].Step, step)) {
				t.Fatalf("failure did not identify %s: %+v", step, check.Failures)
			}
		})
	}
}

func TestLinkRoutingOneSidedPredicatesStillRequireBothINVITEIdentities(t *testing.T) {
	for _, tc := range []struct{ name, assertion, uncheckedLeg string }{
		{"RX predicate", "RX HISTORY-INFO FIRST 4001", "caller"},
		{"TX predicate", "TX REQUEST-URI = 600", "receiver"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, changed := range []bool{false, true} {
				name := "both INVITEs correlate"
				if changed {
					name = "unchecked accepted retry changed marker"
				}
				t.Run(name, func(t *testing.T) {
					rule, err := Parse("LINK caller -> receiver BY TOKEN TO 4002 WHERE " + tc.assertion)
					if err != nil {
						t.Fatal(err)
					}
					tracker := NewTracker([]Expectation{rule}, false)
					f := routingFixture{tracker: tracker}
					for _, leg := range []struct{ id, target, direction, reply, field, value string }{
						{"caller", "600", "sent", "received", "REQUEST-URI", "600"},
						{"receiver", "4002", "received", "sent", "HISTORY-INFO", "4001"},
					} {
						headers := map[string]ports.RoutingHeaderValue{leg.field: {Values: []string{leg.value}}}
						f.packet(leg.id, leg.id, leg.id+"-call", leg.direction, "from", "initial", leg.target, 1, 0, headers)
						branch, cseq := "initial", uint32(1)
						if changed && leg.id == tc.uncheckedLeg {
							f.packet(leg.id, leg.id, leg.id+"-call", leg.reply, "from", branch, leg.target, cseq, 401, nil)
							retry := routingFixture{tracker: tracker, marker: "another-call"}
							branch, cseq = "retry", 2
							retry.packet(leg.id, leg.id, leg.id+"-call", leg.direction, "from", branch, leg.target, cseq, 0, headers)
						}
						f.packet(leg.id, leg.id, leg.id+"-call", leg.reply, "from", branch, leg.target, cseq, 200, nil)
					}
					result := tracker.Finish("completed", "", nil)
					if len(result.CallChecks) != 1 || result.Passed == changed {
						t.Fatalf("WHERE verdict ignored selected INVITE identity: %+v", result.CallChecks)
					}
					check := result.CallChecks[0]
					if len(check.Links) != 1 || len(check.Links[0].RoutingChecks) != 1 {
						t.Fatalf("expected the result to retain the paired call and its assertion: %+v", check)
					}
					if changed && (len(check.Failures) != 1 || check.Failures[0].Instance != tc.uncheckedLeg ||
						check.Links[0].RoutingChecks[0].Status != "unavailable" || check.Links[0].RoutingChecks[0].Passed) {
						t.Fatalf("expected unverified route evidence naming %s: %+v", tc.uncheckedLeg, check)
					}
				})
			}
		})
	}
}

func TestLinkRoutingHeaderSyntaxRejectsUnsupportedOrIncompleteAssertions(t *testing.T) {
	for _, suffix := range []string{
		"WHERE", "WHERE RX AUTHORIZATION PRESENT", "WHERE RX HISTORY-INFO FIRST", "WHERE TX FROM SAME",
		"WHERE RX FROM FIRST 123", "WHERE RX PRIVACY ABSENT id", "WHERE TX FROM = alice;", "WHERE RX PRIVACY HAS id\x00",
	} {
		if _, err := Parse("LINK caller -> receiver BY TOKEN " + suffix); err == nil {
			t.Fatalf("unsupported or malformed predicate accepted: %s", suffix)
		}
	}
}

type routingFixture struct {
	tracker *Tracker
	marker  string
}

func (f routingFixture) packet(instance, label, callID, direction, fromTag, branch, target string, cseq uint32, code int, headers map[string]ports.RoutingHeaderValue) {
	kind := "request"
	if code != 0 {
		kind = "response"
	}
	marker := f.marker
	if marker == "" {
		marker = "shared-token"
	}
	p := map[string]any{
		"method": "INVITE", "messageType": kind, "direction": direction, "fromTag": fromTag, "branch": branch, "cseq": cseq,
		"to": target, "from": "100", "callId": callID, "correlationToken": marker, "responseCode": code,
	}
	if headers != nil {
		p["routingHeaders"] = headers
	}
	f.tracker.Observe(map[string]any{"instanceId": instance, "instanceLabel": label, "source": "sip", "sipMessage": p})
}
