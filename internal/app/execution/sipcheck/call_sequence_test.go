package sipcheck

import "testing"

func TestCallSequenceChecksEveryLeg(t *testing.T) {
	want, err := Parse("CALL TX INVITE -> RX INVITE=180 -> RX INVITE=200 <= 150ms -> TX ACK")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker([]Expectation{want}, true)
	for _, call := range []string{"passed", "late", "out-of-order", "missing", "forked"} {
		observeSequenceMessage(tracker, "trunk", call, "sent", "INVITE", "i", "", 1, 0, 1000)
	}
	observeSequenceMessage(tracker, "trunk", "passed", "received", "INVITE", "i", "r", 1, 180, 1010)
	observeSequenceMessage(tracker, "trunk", "passed", "received", "INVITE", "i", "r", 1, 180, 1030)
	observeSequenceMessage(tracker, "trunk", "passed", "received", "INVITE", "i", "r", 1, 200, 1160)
	observeSequenceMessage(tracker, "trunk", "passed", "sent", "ACK", "a", "r", 1, 0, 1161)

	observeSequenceMessage(tracker, "trunk", "late", "received", "INVITE", "i", "r", 1, 180, 1010)
	observeSequenceMessage(tracker, "trunk", "late", "received", "INVITE", "i", "r", 1, 200, 1161)
	observeSequenceMessage(tracker, "trunk", "out-of-order", "received", "INVITE", "i", "r", 1, 200, 1005)
	observeSequenceMessage(tracker, "trunk", "out-of-order", "received", "INVITE", "i", "r", 1, 180, 1010)
	observeSequenceMessage(tracker, "different-instance", "missing", "received", "INVITE", "i", "r", 1, 180, 1010)
	observeSequenceMessage(tracker, "trunk", "missing", "received", "INVITE", "wrong-branch", "r", 1, 180, 1010)
	observeSequenceMessage(tracker, "trunk", "forked", "received", "INVITE", "i", "first", 1, 180, 1010)
	observeSequenceMessage(tracker, "trunk", "forked", "received", "INVITE", "i", "other", 1, 200, 1020)

	result := tracker.Finish("completed", "", nil)
	if result.Passed || len(result.CallChecks) != 1 {
		t.Fatalf("expected overall failure and one call check, got %+v", result.CallChecks)
	}
	check := result.CallChecks[0]
	if check.Passed || check.Calls != 5 || check.PassedCalls != 1 || len(check.Failures) != 4 {
		t.Fatalf("expected 1/5 successful legs, got %+v", check)
	}
	got := make(map[string]CallFailure)
	for _, failure := range check.Failures {
		got[failure.CallID] = failure
	}
	if got["late"].ElapsedMS == nil || *got["late"].ElapsedMS != 151 || got["late"].Step != "RX INVITE=200" {
		t.Errorf("unexpected timing evidence: %+v", got["late"])
	}
	if got["out-of-order"].Step != "RX INVITE=180" || got["out-of-order"].Observed != "RX INVITE=200" {
		t.Errorf("unexpected out-of-order evidence: %+v", got["out-of-order"])
	}
	if got["missing"].Step != "RX INVITE=180" || got["forked"].Step != "RX INVITE=200" {
		t.Errorf("different leg or branch satisfied the rule: %+v", got)
	}
}

func TestCallSequenceAcceptsCompleteForkInsteadOfFirstRingingBranch(t *testing.T) {
	for _, first := range []struct {
		name string
		code int
	}{
		{"first branch rings", 180},
		{"first branch fails sequence", 200},
	} {
		t.Run(first.name, func(t *testing.T) {
			want, err := Parse("CALL TX INVITE -> RX INVITE=180 -> RX INVITE=200 <= 150ms -> TX ACK")
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{want}, false)
			observeSequenceMessage(tracker, "trunk", "forked", "sent", "INVITE", "i", "", 1, 0, 1000)
			observeSequenceMessage(tracker, "trunk", "forked", "received", "INVITE", "i", "first", 1, first.code, 1010)
			observeSequenceMessage(tracker, "trunk", "forked", "received", "INVITE", "i", "second", 1, 180, 1200)
			observeSequenceMessage(tracker, "trunk", "forked", "received", "INVITE", "i", "second", 1, 200, 1350)
			observeSequenceMessage(tracker, "trunk", "forked", "sent", "ACK", "a", "second", 1, 0, 1351)
			result := tracker.Finish("completed", "", nil)
			if !result.Passed || len(result.CallChecks) != 1 || result.CallChecks[0].Calls != 1 ||
				result.CallChecks[0].PassedCalls != 1 || len(result.CallChecks[0].Failures) != 0 {
				t.Fatalf("the complete second branch should pass the single call: %+v", result.CallChecks)
			}
		})
	}
}

func TestCallSequenceFollowsInviteAuthenticationRetry(t *testing.T) {
	for _, direction := range []struct{ invite, response, requestWire, responseWire string }{
		{"RX", "TX", "received", "sent"},
		{"TX", "RX", "sent", "received"},
	} {
		t.Run(direction.invite, func(t *testing.T) {
			want, err := Parse("CALL " + direction.invite + " INVITE -> " + direction.response + " INVITE=200 <= 500ms -> " + direction.invite + " ACK")
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{want}, false)
			observeSequenceMessage(tracker, "local", "call", direction.requestWire, "INVITE", "initial", "", 10, 0, 1000)
			observeSequenceMessage(tracker, "local", "call", direction.responseWire, "INVITE", "initial", "r1", 10, 401, 1010)
			observeSequenceMessage(tracker, "local", "call", direction.requestWire, "ACK", "initial", "r1", 10, 0, 1011)
			observeSequenceMessage(tracker, "local", "call", direction.requestWire, "INVITE", "retry", "", 11, 0, 1050)
			observeSequenceMessage(tracker, "local", "call", direction.responseWire, "INVITE", "retry", "r2", 11, 200, 1200)
			observeSequenceMessage(tracker, "local", "call", direction.requestWire, "ACK", "ack", "r2", 11, 0, 1201)
			result := tracker.Finish("completed", "", nil)
			if !result.Passed || len(result.CallChecks) != 1 || result.CallChecks[0].Calls != 1 || result.CallChecks[0].PassedCalls != 1 {
				t.Fatalf("the auth retry should form one successful leg: %+v", result.CallChecks)
			}
		})
	}
}

func TestCallSequenceReportsWrongFinalResponseBeforeACK(t *testing.T) {
	want, err := Parse("CALL TX INVITE -> RX INVITE=603 -> TX ACK")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker([]Expectation{want}, false)
	observeSequenceMessage(tracker, "trunk", "busy", "sent", "INVITE", "i", "", 1, 0, 1000)
	observeSequenceMessage(tracker, "trunk", "busy", "received", "INVITE", "i", "branch", 1, 486, 1020)
	observeSequenceMessage(tracker, "trunk", "busy", "sent", "ACK", "i", "branch", 1, 0, 1021)
	check := tracker.Finish("completed", "", nil).CallChecks[0]
	if check.Passed || len(check.Failures) != 1 || check.Failures[0].CallID != "busy" ||
		check.Failures[0].Step != "RX INVITE=603" || check.Failures[0].Observed != "RX INVITE=486" {
		t.Fatalf("the rejection, not the subsequent ACK, should explain the failure: %+v", check)
	}
}

func TestCallSequenceRejectsNoCallsAndInvalidRules(t *testing.T) {
	for _, input := range []string{
		"CALL TX BYE -> RX BYE=200", "CALL TX INVITE", "CALL TX INVITE <= 3s -> RX INVITE=200",
		"CALL TX INVITE -> RX INVITE=700", "CALL TX INVITE -> RX INVITE=200 <= 0ms", "CALL TX INVITE -> RX INVITE=200 <= 0.5ms",
	} {
		if _, err := Parse(input); err == nil {
			t.Errorf("accepted invalid rule %q", input)
		}
	}
	want, err := Parse("CALL TX INVITE -> RX INVITE=200")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker([]Expectation{want}, false)
	observeSequenceMessage(tracker, "trunk", "inbound", "received", "INVITE", "i", "", 1, 0, 1000)
	result := tracker.Finish("completed", "", nil)
	if result.Passed || len(result.CallChecks) != 1 || result.CallChecks[0].Calls != 0 || result.CallChecks[0].Reason == "" {
		t.Fatalf("missing outbound calls must not pass: %+v", result.CallChecks)
	}
}

func observeSequenceMessage(t *Tracker, instance, call, direction, method, branch, toTag string, seq uint32, code int, at int64) {
	kind := "request"
	if code != 0 {
		kind = "response"
	}
	t.Observe(map[string]any{
		"source": "sip", "instanceId": instance, "instanceLabel": instance, "timestamp": at,
		"sipMessage": map[string]any{
			"method": method, "messageType": kind, "direction": direction, "callId": call,
			"branch": branch, "cseq": seq, "responseCode": code, "fromTag": "origin", "toTag": toTag,
			"inDialog": toTag != "" && code == 0,
		},
	})
}
