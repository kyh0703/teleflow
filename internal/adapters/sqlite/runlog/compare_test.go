package runlog

import (
	"slices"
	"strings"
	"testing"
	"time"

	app "teleflow/internal/app/runlog"
)

func invite(callID, from, to string, code int, reason string) []wire {
	ws := []wire{{callID: callID, direction: "sent", method: "INVITE", from: from, to: to, cseq: 1}}
	if code > 0 {
		ws = append(ws, wire{callID: callID, direction: "received", method: "INVITE", code: code, reason: reason, from: from, to: to, cseq: 1})
	}
	return append(ws, wire{callID: callID, direction: "sent", method: "ACK", from: from, to: to, cseq: 1})
}

func scenarioRun(t *testing.T, s *Store, run app.Run, wires []wire) {
	t.Helper()
	run.Kind, run.Outcome = "run", "running"
	s.Start(run)
	for i, w := range wires {
		appendWire(s, run.ID, int64(i+1), run.StartedAt+int64(i)*10, w)
	}
	run.Outcome, run.FinishedAt = "completed", run.StartedAt+5000
	s.Finish(run, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func forgetCalls(t *testing.T, s *Store, runID string) {
	t.Helper()
	if _, err := s.db.Exec(`DELETE FROM calls WHERE run_id=?`, runID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`UPDATE runs SET calls_built=0 WHERE id=?`, runID); err != nil {
		t.Fatal(err)
	}
}

func hitKeys(p app.CallHitPage) []string {
	keys := make([]string, 0, len(p.Hits))
	for _, h := range p.Hits {
		keys = append(keys, h.Run.ID+"/"+h.Call.SIPCallID)
	}
	return keys
}

func seedSearch(t *testing.T) *Store {
	t.Helper()
	s := openTemp(t)
	base := time.Now().UnixMilli()
	scenarioRun(t, s, app.Run{ID: "r1", ScenarioID: "alpha", StartedAt: base}, slices.Concat(invite("abc-111", "100", "200", 200, "OK"), invite("xyz-222", "100", "300", 200, "OK")))
	scenarioRun(t, s, app.Run{ID: "r2", ScenarioID: "beta", StartedAt: base + 10000}, slices.Concat(invite("abc-333", "400", "200", 486, "Busy Here"), invite("qqq", "555", "666", 200, "OK")))
	scenarioRun(t, s, app.Run{ID: "r3", ScenarioID: "alpha", StartedAt: base + 20000}, invite("ABC-444", "100", "200", 200, "OK"))
	return s
}

func TestSearchCallsMatchesCallIDAndNumbersNewestRunFirst(t *testing.T) {
	s := seedSearch(t)
	cases := []struct {
		name   string
		search app.CallSearch
		want   []string
	}{
		{"call id ignores case", app.CallSearch{Query: " abc "}, []string{"r3/ABC-444", "r2/abc-333", "r1/abc-111"}},
		{"to number", app.CallSearch{Query: "300"}, []string{"r1/xyz-222"}},
		{"from number", app.CallSearch{Query: "55"}, []string{"r2/qqq"}},
		{"scenario", app.CallSearch{Query: "abc", ScenarioID: "alpha"}, []string{"r3/ABC-444", "r1/abc-111"}},
		{"result", app.CallSearch{Query: "abc", Result: "failed"}, []string{"r2/abc-333"}},
		{"no match", app.CallSearch{Query: "zz"}, []string{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p, err := s.SearchCalls(t.Context(), tc.search)
			if err != nil {
				t.Fatal(err)
			}
			if got := hitKeys(p); !slices.Equal(got, tc.want) || p.Hits == nil || p.Next != "" {
				t.Fatalf("hits %v next %q, want %v", got, p.Next, tc.want)
			}
		})
	}
	p, err := s.SearchCalls(t.Context(), app.CallSearch{Query: "abc"})
	if err != nil || p.Hits[0].Run.ScenarioID != "alpha" || p.Hits[0].Call.Result != "passed" || p.Hits[1].Call.FinalCode != 486 {
		t.Fatalf("hit must carry run and call: %+v %v", p, err)
	}
}

func TestSearchCallsRejectsShortQueriesAndUnknownResults(t *testing.T) {
	s := seedSearch(t)
	for _, search := range []app.CallSearch{{Query: ""}, {Query: " a "}, {Query: "abc", Result: "bogus"}, {Query: "abc", Before: "%%"}} {
		if _, err := s.SearchCalls(t.Context(), search); err == nil {
			t.Fatalf("%+v accepted", search)
		}
	}
	if _, err := s.SearchCalls(t.Context(), app.CallSearch{Query: "a"}); err == nil || !strings.Contains(err.Error(), "2 characters") {
		t.Fatalf("short query error: %v", err)
	}
}

func TestSearchCallsPagesWithKeysetCursor(t *testing.T) {
	s := seedSearch(t)
	first, err := s.SearchCalls(t.Context(), app.CallSearch{Query: "200", Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if got := hitKeys(first); !slices.Equal(got, []string{"r3/ABC-444", "r2/abc-333"}) || first.Next == "" {
		t.Fatalf("first page %v next %q", got, first.Next)
	}
	second, err := s.SearchCalls(t.Context(), app.CallSearch{Query: "200", Limit: 2, Before: first.Next})
	if err != nil {
		t.Fatal(err)
	}
	if got := hitKeys(second); !slices.Equal(got, []string{"r1/abc-111"}) || second.Next != "" {
		t.Fatalf("second page %v next %q", got, second.Next)
	}
}

func TestSearchCallsBuildsMissingSummaries(t *testing.T) {
	s := seedSearch(t)
	forgetCalls(t, s, "r2")
	p, err := s.SearchCalls(t.Context(), app.CallSearch{Query: "abc-3"})
	if err != nil || !slices.Equal(hitKeys(p), []string{"r2/abc-333"}) {
		t.Fatalf("unsummarized run not searched: %v %v", hitKeys(p), err)
	}
}

func seedCompare(t *testing.T) *Store {
	t.Helper()
	s := openTemp(t)
	base := time.Now().UnixMilli()
	ringing := func(callID string, retransmit bool) []wire {
		ws := []wire{{callID: callID, direction: "sent", method: "INVITE", from: "100", to: "200", cseq: 1}}
		if retransmit {
			ws = append(ws, ws[0])
		}
		ws = append(ws,
			wire{callID: callID, direction: "received", method: "INVITE", code: 100, from: "100", to: "200", cseq: 1},
			wire{callID: callID, direction: "received", method: "INVITE", code: 180, from: "100", to: "200", cseq: 1})
		if retransmit {
			ws = append(ws, ws[len(ws)-1])
		}
		return append(ws,
			wire{callID: callID, direction: "received", method: "INVITE", code: 200, from: "100", to: "200", cseq: 1},
			wire{callID: callID, direction: "sent", method: "ACK", from: "100", to: "200", cseq: 1})
	}
	challenged := func(callID string) []wire {
		return []wire{
			{callID: callID, direction: "sent", method: "INVITE", from: "100", to: "300", cseq: 1},
			{callID: callID, direction: "sent", method: "INVITE", from: "100", to: "300", cseq: 2},
			{callID: callID, direction: "received", method: "INVITE", code: 486, from: "100", to: "300", cseq: 2},
		}
	}
	scenarioRun(t, s, app.Run{ID: "base", StartedAt: base}, slices.Concat(ringing("b-1", false), invite("b-2", "100", "200", 200, "OK"), challenged("b-3"), invite("b-only", "500", "600", 200, "OK")))
	scenarioRun(t, s, app.Run{ID: "other", StartedAt: base + 10000}, slices.Concat(ringing("o-1", true), invite("o-2", "100", "200", 486, "Busy Here"), challenged("o-3"), invite("o-only", "700", "800", 200, "OK")))
	return s
}

func TestCompareCallsMatchesByGroupAndOrdinal(t *testing.T) {
	s := seedCompare(t)
	forgetCalls(t, s, "other")
	cmp, err := s.CompareCalls(t.Context(), "base", "other", app.CompareFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if cmp.BaseRunID != "base" || cmp.OtherRunID != "other" || cmp.Total != 5 || cmp.Changed != 3 || cmp.Truncated {
		t.Fatalf("totals: %+v", cmp)
	}
	keys := make([]string, 0, len(cmp.Pairs))
	for _, p := range cmp.Pairs {
		keys = append(keys, p.Key)
	}
	want := []string{"Phone 100|100|200#2", "Phone 500|500|600#1", "Phone 700|700|800#1", "Phone 100|100|200#1", "Phone 100|100|300#1"}
	if !slices.Equal(keys, want) {
		t.Fatalf("changed pairs first, then by key: %v", keys)
	}
	byKey := map[string]app.CallPair{}
	for _, p := range cmp.Pairs {
		byKey[p.Key] = p
	}
	same := byKey["Phone 100|100|200#1"]
	ladder := []string{"Phone 100: sent INVITE", "Phone 100: received 100", "Phone 100: received 180", "Phone 100: received 200", "Phone 100: sent ACK"}
	if same.Changed || same.FirstDifference != -1 || same.Base.SIPCallID != "b-1" || same.Other.SIPCallID != "o-1" || !slices.Equal(same.BaseSteps, ladder) || !slices.Equal(same.OtherSteps, ladder) {
		t.Fatalf("retransmissions reported as a change: %+v", same)
	}
	busy := byKey["Phone 100|100|200#2"]
	if !busy.Changed || busy.FirstDifference != 1 || busy.BaseSteps[1] != "Phone 100: received 200" || busy.OtherSteps[1] != "Phone 100: received 486" || busy.Base.Result != "passed" || busy.Other.Result != "failed" {
		t.Fatalf("changed final code: %+v", busy)
	}
	challenged := byKey["Phone 100|100|300#1"]
	if challenged.Changed || !slices.Equal(challenged.BaseSteps, []string{"Phone 100: sent INVITE", "Phone 100: sent INVITE", "Phone 100: received 486"}) {
		t.Fatalf("new CSeq must not collapse: %+v", challenged)
	}
	gone := byKey["Phone 500|500|600#1"]
	if !gone.Changed || gone.Base == nil || gone.Other != nil || gone.OtherSteps == nil || len(gone.OtherSteps) != 0 || gone.FirstDifference != 0 {
		t.Fatalf("call missing in other run: %+v", gone)
	}
	added := byKey["Phone 700|700|800#1"]
	if !added.Changed || added.Base != nil || added.Other == nil || added.BaseSteps == nil {
		t.Fatalf("call missing in base run: %+v", added)
	}
}

func TestCompareCallsIgnoresInterleavingOfInstancesOnOneCallID(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	caller := func(direction, method string, code int) wire {
		return wire{callID: "loop", direction: direction, method: method, code: code, from: "100", to: "200", cseq: 1, instanceID: "caller-1"}
	}
	answer := func(direction, method string, code int) wire {
		return wire{callID: "loop", direction: direction, method: method, code: code, from: "100", to: "200", cseq: 1, instanceID: "answer-1", label: "Answer · 200"}
	}
	ladder := func(final int, answerFirst bool) []wire {
		replies := []wire{caller("received", "INVITE", final), answer("sent", "INVITE", final)}
		if answerFirst {
			replies[0], replies[1] = replies[1], replies[0]
		}
		return slices.Concat(
			[]wire{caller("sent", "INVITE", 0), answer("received", "INVITE", 0), answer("sent", "INVITE", 100), caller("received", "INVITE", 100)},
			replies,
			[]wire{caller("sent", "ACK", 0), answer("received", "ACK", 0)})
	}
	scenarioRun(t, s, app.Run{ID: "first", StartedAt: base}, ladder(200, false))
	scenarioRun(t, s, app.Run{ID: "second", StartedAt: base + 10000}, ladder(200, true))
	scenarioRun(t, s, app.Run{ID: "busy", StartedAt: base + 20000}, ladder(486, true))

	cmp, err := s.CompareCalls(t.Context(), "first", "second", app.CompareFilter{})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"Answer · 200: received INVITE", "Answer · 200: sent 100", "Answer · 200: sent 200", "Answer · 200: received ACK",
		"caller-1: sent INVITE", "caller-1: received 100", "caller-1: received 200", "caller-1: sent ACK",
	}
	if cmp.Changed != 0 || len(cmp.Pairs) != 1 || cmp.Pairs[0].Changed || cmp.Pairs[0].FirstDifference != -1 || !slices.Equal(cmp.Pairs[0].BaseSteps, want) || !slices.Equal(cmp.Pairs[0].OtherSteps, want) {
		t.Fatalf("interleaving reported as a change: %+v", cmp)
	}
	cmp, err = s.CompareCalls(t.Context(), "first", "busy", app.CompareFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if cmp.Changed != 1 || len(cmp.Pairs) != 1 {
		t.Fatalf("changed answer code not reported: %+v", cmp)
	}
	if p := cmp.Pairs[0]; !p.Changed || p.FirstDifference != 2 || p.OtherSteps[2] != "Answer · 200: sent 486" {
		t.Fatalf("first difference must point at the answer's final code: %+v", p)
	}
}

func TestCompareCallsLimitsAndFiltersPairs(t *testing.T) {
	s := seedCompare(t)
	cmp, err := s.CompareCalls(t.Context(), "base", "other", app.CompareFilter{Limit: 2})
	if err != nil || len(cmp.Pairs) != 2 || !cmp.Truncated || cmp.Total != 5 || cmp.Changed != 3 || !cmp.Pairs[1].Changed {
		t.Fatalf("limited: %+v %v", cmp, err)
	}
	cmp, err = s.CompareCalls(t.Context(), "base", "other", app.CompareFilter{ChangedOnly: true})
	if err != nil || len(cmp.Pairs) != 3 || cmp.Truncated || cmp.Total != 5 || cmp.Changed != 3 {
		t.Fatalf("changed only: %+v %v", cmp, err)
	}
	for _, p := range cmp.Pairs {
		if !p.Changed {
			t.Fatalf("unchanged pair in changed-only comparison: %+v", p)
		}
	}
}

func TestCompareCallsRejectsRunningAndUnknownRuns(t *testing.T) {
	s := seedCompare(t)
	s.Start(app.Run{ID: "live", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	for _, ids := range [][2]string{{"base", "live"}, {"live", "other"}} {
		if _, err := s.CompareCalls(t.Context(), ids[0], ids[1], app.CompareFilter{}); err == nil || !strings.Contains(err.Error(), "running") {
			t.Fatalf("%v: running run compared: %v", ids, err)
		}
	}
	if _, err := s.CompareCalls(t.Context(), "base", "missing", app.CompareFilter{}); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Fatalf("unknown run compared: %v", err)
	}
}

func TestCompareCallsDetectsDifferencesPastTheStepPayloadLimit(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	ladder := func(changedAt int) []wire {
		steps := []wire{{callID: "long", direction: "sent", method: "INVITE", from: "100", to: "200", cseq: 1, instanceID: "phone", label: "Phone 100"}}
		for i := 1; i < 260; i++ {
			method := "INFO"
			if i == changedAt {
				method = "UPDATE"
			}
			steps = append(steps, wire{callID: "long", direction: "sent", method: method, from: "100", to: "200", cseq: uint32(i + 1), instanceID: "phone", label: "Phone 100"})
		}
		return steps
	}
	scenarioRun(t, s, app.Run{ID: "base", StartedAt: base}, ladder(-1))
	scenarioRun(t, s, app.Run{ID: "same", StartedAt: base + 10000}, ladder(-1))
	scenarioRun(t, s, app.Run{ID: "late", StartedAt: base + 20000}, ladder(200))

	cmp, err := s.CompareCalls(t.Context(), "base", "late", app.CompareFilter{})
	if err != nil {
		t.Fatal(err)
	}
	p := cmp.Pairs[0]
	if !p.Changed || p.FirstDifference != 200 || cmp.Changed != 1 {
		t.Fatalf("difference at step 201 not reported: changed=%v first=%d", p.Changed, p.FirstDifference)
	}
	if len(p.OtherSteps) != 221 || p.OtherSteps[200] != "Phone 100: sent UPDATE" || !p.StepsTruncated {
		t.Fatalf("payload must include the differing step and mark truncation: len=%d truncated=%v", len(p.OtherSteps), p.StepsTruncated)
	}
	cmp, err = s.CompareCalls(t.Context(), "base", "same", app.CompareFilter{})
	if err != nil {
		t.Fatal(err)
	}
	p = cmp.Pairs[0]
	if p.Changed || p.FirstDifference != -1 || len(p.BaseSteps) != 200 || !p.StepsTruncated {
		t.Fatalf("identical long calls: changed=%v first=%d len=%d truncated=%v", p.Changed, p.FirstDifference, len(p.BaseSteps), p.StepsTruncated)
	}
}
