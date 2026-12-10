package diago

import (
	"reflect"
	"strings"
	"testing"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func TestRoutingHeaderTraceScope(t *testing.T) {
	const initial = "INVITE sip:4002@pbx.test SIP/2.0\r\n"
	const from = "From: <sip:1001@pbx.test>;tag=caller\r\n"
	const to = "To: <sip:4002@pbx.test>"
	const headers = "\r\nCSeq: 1 INVITE\r\nHistory-Info: <sip:4001@pbx.test>;index=1\r\nContent-Length: 0\r\n\r\n"
	for _, tc := range []struct {
		name, direction, raw string
		enabled, wire, want  bool
	}{
		{"sent INVITE", "sent", initial + from + to + headers, true, true, true},
		{"received INVITE", "received", initial + from + to + headers, true, true, true},
		{"not opted in", "received", initial + from + to + headers, false, true, false},
		{"not on wire", "sent", initial + from + to + headers, true, false, false},
		{"spaced dialog tag", "received", initial + from + to + "; TAG = callee" + headers, true, true, false},
		{"in dialog", "received", initial + from + to + ";TAG=callee" + headers, true, true, false},
		{"answer", "received", "SIP/2.0 200 OK\r\n" + from + to + ";tag=callee" + headers, true, true, false},
		{"other request", "sent", "OPTIONS sip:4002@pbx.test SIP/2.0\r\n" + from + to + headers, true, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, present := routingHeaderTraceForTest(t, tc.raw, tc.direction, tc.enabled, tc.wire)["routingHeaders"]
			if present != tc.want {
				t.Fatalf("routing evidence present = %v (%v), want %v", present, got, tc.want)
			}
			if tc.want {
				fields, ok := got.(map[string]ports.RoutingHeaderValue)
				if !ok || fields == nil {
					t.Fatalf("routing evidence unavailable: %#v", got)
				}
				if _, present := fields["PRIVACY"]; present {
					t.Fatalf("absent Privacy appeared in scoped evidence: %v", fields)
				}
			}
		})
	}
}

func TestRoutingHeaderTraceNormalizesWireValues(t *testing.T) {
	const base = "To: <sip:4002@pbx.test>\r\nCSeq: 1 INVITE\r\n"
	const from = "f: \"Surname, First\" <SIPS:User-1:secret@pbx.test;transport=tcp>;tag=abc\r\n"
	const request = "INVITE tel:+82-20000;ext=13 SIP/2.0\r\n"
	valid := map[string]ports.RoutingHeaderValue{
		"REQUEST-URI":         {Values: []string{"+82-20000"}},
		"FROM":                {Values: []string{"User-1"}},
		"P-ASSERTED-IDENTITY": {Values: []string{"+8220000", "full-8220000"}},
		"PRIVACY":             {Values: []string{"id", "user", "critical"}},
		"HISTORY-INFO":        {Values: []string{"4001", "4002", "4003"}},
		"DIVERSION":           {Values: []string{"4151", "4152"}},
	}
	malformed := ports.RoutingHeaderValue{Malformed: true}
	for _, tc := range []struct {
		name, request, headers string
		want                   map[string]ports.RoutingHeaderValue
	}{
		{
			"only allowed parsed values", request,
			from +
				"p-AsSeRtEd-IdEnTiTy: \"Smith, \\\"Pat\" <tel:+8220000;ext=9>, <sip:full-8220000@pbx.test;transport=tcp>\r\n" +
				"Privacy: ID ; User\r\nPrivacy: CRITICAL\r\n" +
				"History-Info: <sip:4001@pbx.test?Reason=SIP%3Bcause%3D302>;index=1,\r\n\t<sips:4002@pbx.test>;index=1.1\r\n" +
				"History-Info: <sip:4003@pbx.test>;index=1.1.1\r\n" +
				"Diversion: <sip:4151@pbx.test>;reason=\"first, redirect\", <sip:4152@pbx.test>;reason=busy\r\n" +
				"Hiſtory-Info: <sip:9999@pbx.test>;index=9\r\n" +
				"Proxy-Authorization: Digest username=secret\r\nX-Other: do not observe\r\n",
			valid,
		},
		{
			"malformed data cannot satisfy a predicate", "INVITE urn:service:4002 SIP/2.0\r\n",
			from + "From: <sip:1001@pbx.test>;tag=duplicate\r\n" +
				"P-Asserted-Identity: <sip:+8220000@pbx.test>, <sip:+8220000@>\r\n" +
				"Privacy: id;;user\r\n" +
				"History-Info: <sip:4001@pbx.test>;index=1, <sip:4002@pbx.test>\r\n" +
				"Diversion: <sip:4151%0a@pbx.test>;reason=busy\r\n",
			map[string]ports.RoutingHeaderValue{"REQUEST-URI": malformed, "FROM": malformed, "P-ASSERTED-IDENTITY": malformed, "PRIVACY": malformed, "HISTORY-INFO": malformed, "DIVERSION": malformed},
		},
		{
			"trailing garbage and embedded LF", "INVITE sip:4002@pbx.test SIP/2.0\r\n",
			"P-Asserted-Identity: <sip:1001@pbx.test> suffix\r\nPrivacy: id\n\r\n",
			map[string]ports.RoutingHeaderValue{"REQUEST-URI": {Values: []string{"4002"}}, "P-ASSERTED-IDENTITY": malformed, "PRIVACY": malformed},
		},
		{
			"bounds invalidate the field rather than returning a prefix", request,
			"Privacy: " + strings.Repeat("id;", 64) + "user\r\n" +
				"History-Info: <sip:4001@pbx.test>;index=1\r\nHistory-Info: \"" + strings.Repeat("x", 8192) + "\" <sip:4002@pbx.test>;index=1.1\r\n",
			map[string]ports.RoutingHeaderValue{"REQUEST-URI": {Values: []string{"+82-20000"}}, "PRIVACY": malformed, "HISTORY-INFO": malformed},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := tc.request + base + tc.headers + "Content-Length: 0\r\n\r\n"
			got := routingHeaderTraceForTest(t, raw, "received", true, true)["routingHeaders"]
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("routing evidence = %#v, want %#v", got, tc.want)
			}
		})
	}
}

func routingHeaderTraceForTest(t *testing.T, raw, direction string, enabled, wire bool) map[string]any {
	t.Helper()
	msg, err := sip.ParseMessage([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if enabled {
		ctx = ports.WithRoutingHeaderChecks(ctx)
	}
	engine, events := NewEngine(nil), &TestEventEmitter{}
	engine.SetContext(ctx)
	engine.SetEventEmitter(events)
	if wire {
		engine.emitTracedSIPMessage("endpoint", direction, msg, raw)
	} else {
		engine.emitTracedSIPMessage("endpoint", direction, msg)
	}
	return events.GetEventsByName(EventActionLog)[0].Data["sipMessage"].(map[string]any)
}
