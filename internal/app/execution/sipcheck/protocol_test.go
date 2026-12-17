package sipcheck

import (
	"fmt"
	"strings"
	"testing"
)

const offerPCMU = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 4000 RTP/AVP 0 101\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:101 telephone-event/8000\r\n"
const answerPCMU = "v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 5000 RTP/AVP 0 101\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:101 telephone-event/8000\r\n"

func sipRaw(start string, headers []string, body string) string {
	all := append([]string{start}, headers...)
	if body != "" {
		all = append(all, "Content-Type: application/sdp")
	}
	all = append(all, fmt.Sprintf("Content-Length: %d", len(body)))
	return strings.Join(all, "\r\n") + "\r\n\r\n" + body
}

func invite(callID, body string) string {
	return sipRaw("INVITE sip:200@127.0.0.1:5070 SIP/2.0", []string{
		"Via: SIP/2.0/UDP 127.0.0.1:5060;branch=z9hG4bK-1",
		"Max-Forwards: 70",
		"From: <sip:100@127.0.0.1>;tag=a",
		"To: <sip:200@127.0.0.1>",
		"Call-ID: " + callID,
		"CSeq: 1 INVITE",
		"Contact: <sip:100@127.0.0.1:5060>",
	}, body)
}

func inviteOK(callID, toTag, body string) string {
	to := "To: <sip:200@127.0.0.1>"
	if toTag != "" {
		to += ";tag=" + toTag
	}
	return sipRaw("SIP/2.0 200 OK", []string{
		"Via: SIP/2.0/UDP 127.0.0.1:5060;branch=z9hG4bK-1",
		"From: <sip:100@127.0.0.1>;tag=a",
		to,
		"Call-ID: " + callID,
		"CSeq: 1 INVITE",
		"Contact: <sip:200@127.0.0.1:5070>",
	}, body)
}

func ack(callID, body string) string {
	return sipRaw("ACK sip:200@127.0.0.1:5070 SIP/2.0", []string{
		"Via: SIP/2.0/UDP 127.0.0.1:5060;branch=z9hG4bK-2",
		"Max-Forwards: 70",
		"From: <sip:100@127.0.0.1>;tag=a",
		"To: <sip:200@127.0.0.1>;tag=b",
		"Call-ID: " + callID,
		"CSeq: 1 ACK",
	}, body)
}

func observeRaw(tracker *Tracker, direction, raw string) {
	tracker.Observe(map[string]any{
		"source":     "sip",
		"instanceId": "caller",
		"sipMessage": map[string]any{"direction": direction, "raw": raw},
	})
}

func protocolProblems(t *testing.T, result Result) []string {
	t.Helper()
	var problems []string
	for _, problem := range result.ProtocolChecks {
		problems = append(problems, fmt.Sprintf("%s %s: %s x%d", problem.Direction, problem.Message, problem.Problem, problem.Count))
	}
	return problems
}

func TestProtocolChecksPassCleanCallAndProblemsGate(t *testing.T) {
	gates, err := ParseGates("problems<=0")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker(nil, false)
	observeRaw(tracker, "sent", invite("clean", offerPCMU))
	observeRaw(tracker, "received", inviteOK("clean", "b", answerPCMU))
	observeRaw(tracker, "sent", ack("clean", ""))
	result := tracker.Finish("completed", "", gates)
	if got := protocolProblems(t, result); len(got) != 0 || result.Metrics.SIPMessages != 3 || !result.Passed {
		t.Fatalf("clean call must have no protocol problems over 3 messages and pass the gate: %v %+v", got, result)
	}
}

func TestProtocolChecksCountRepeatedProblemOnceAndFailGate(t *testing.T) {
	gates, err := ParseGates("problems<=0")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker(nil, false)
	for _, callID := range []string{"one", "two"} {
		observeRaw(tracker, "sent", invite(callID, offerPCMU))
		observeRaw(tracker, "received", inviteOK(callID, "", answerPCMU))
	}
	result := tracker.Finish("completed", "", gates)
	want := []string{"received 200 (INVITE): To: no tag; every response except 100 must have one x2"}
	if got := protocolProblems(t, result); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	if first := result.ProtocolChecks[0]; first.CallID != "one" || !strings.HasPrefix(first.Raw, "SIP/2.0 200 OK") {
		t.Fatalf("the first offending message must be kept as evidence: %+v", first)
	}
	if result.Passed || result.Metrics.SIPProblems != 2 || result.Gates[0].Passed {
		t.Fatalf("problems<=0 must fail with two problem messages: %+v", result)
	}
}

func TestProtocolChecksDoNotFailRunWithoutGate(t *testing.T) {
	tracker := NewTracker(nil, false)
	observeRaw(tracker, "sent", invite("warn", offerPCMU))
	observeRaw(tracker, "received", inviteOK("warn", "", answerPCMU))
	if result := tracker.Finish("completed", "", nil); !result.Passed || len(result.ProtocolChecks) != 1 {
		t.Fatalf("protocol problems are warnings unless a problems gate is set: %+v", result)
	}
}

func TestProtocolChecksFindSIPHeaderMistakes(t *testing.T) {
	for _, tc := range []struct {
		name, raw, want string
	}{
		{"missing Max-Forwards", strings.Replace(invite("h", ""), "Max-Forwards: 70\r\n", "", 1), "Max-Forwards: missing; a request must have it"},
		{"duplicated Call-ID", strings.Replace(invite("h", ""), "Call-ID: h\r\n", "Call-ID: h\r\ni: h\r\n", 1), "Call-ID: appears more than once; it must appear once"},
		{"old Via branch", strings.Replace(invite("h", ""), "branch=z9hG4bK-1", "branch=1234", 1), "Via: branch does not start with z9hG4bK"},
		{"missing From tag", strings.Replace(invite("h", ""), ";tag=a", "", 1), "From: no tag"},
		{"CSeq method", strings.Replace(invite("h", ""), "CSeq: 1 INVITE", "CSeq: 1 BYE", 1), "CSeq: method does not match the request method"},
		{"missing Contact", strings.Replace(invite("h", ""), "Contact: <sip:100@127.0.0.1:5060>\r\n", "", 1), "Contact: missing in INVITE"},
		{"wrong Content-Length", strings.Replace(invite("h", offerPCMU), fmt.Sprintf("Content-Length: %d", len(offerPCMU)), "Content-Length: 10", 1), "Content-Length: does not match the body length"},
		{"missing Content-Type", strings.Replace(invite("h", offerPCMU), "Content-Type: application/sdp\r\n", "", 1), "Content-Type: missing for a message with a body"},
		{"bare LF", strings.Replace(invite("h", ""), "Max-Forwards: 70\r\n", "Max-Forwards: 70\n", 1), "line ends: LF without CR; SIP lines end with CRLF"},
		{"bad request line", strings.Replace(invite("h", ""), " SIP/2.0\r\n", " SIP/3.0\r\n", 1), "start line: expected METHOD Request-URI SIP/2.0"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tracker := NewTracker(nil, false)
			observeRaw(tracker, "sent", tc.raw)
			want := []string{"sent INVITE: " + tc.want + " x1"}
			if got := protocolProblems(t, tracker.Finish("completed", "", nil)); fmt.Sprint(got) != fmt.Sprint(want) {
				t.Fatalf("got %v, want %v", got, want)
			}
		})
	}
}

func TestProtocolChecksSkipLengthOfRedactedSRTPKeys(t *testing.T) {
	body := strings.Replace(offerPCMU, "RTP/AVP", "RTP/SAVP", 1) + "a=crypto:[redacted]\r\n"
	raw := strings.Replace(invite("srtp", body), fmt.Sprintf("Content-Length: %d", len(body)), "Content-Length: 300", 1)
	tracker := NewTracker(nil, false)
	observeRaw(tracker, "sent", raw)
	if got := protocolProblems(t, tracker.Finish("completed", "", nil)); len(got) != 0 {
		t.Fatalf("redacted SDES keys change the captured length, not the sent one: %v", got)
	}
}

func TestProtocolChecksFindSDPMistakes(t *testing.T) {
	for _, tc := range []struct {
		name, from, to, want string
	}{
		{"version not first", "v=0\r\no=", "o=", "sdp: the first line must be v=0"},
		{"missing s=", "s=-\r\n", "", "sdp: s= missing"},
		{"missing connection", "c=IN IP4 127.0.0.1\r\n", "", "sdp: m=audio has no c= line, and the session has none"},
		{"address family", "c=IN IP4 127.0.0.1", "c=IN IP6 127.0.0.1", "sdp: c=: address does not match its address family"},
		{"payload range", "RTP/AVP 0 101", "RTP/AVP 0 101 200", "sdp: m=audio: payload type is outside 0-127"},
		{"dynamic without rtpmap", "a=rtpmap:101 telephone-event/8000\r\n", "", "sdp: m=audio: dynamic payload type has no a=rtpmap"},
		{"rtpmap not in m", "a=rtpmap:0 PCMU/8000\r\n", "a=rtpmap:0 PCMU/8000\r\na=rtpmap:8 PCMA/8000\r\n", "sdp: m=audio: a=rtpmap for a payload type which m= does not list"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tracker := NewTracker(nil, false)
			observeRaw(tracker, "sent", invite("sdp", strings.Replace(offerPCMU, tc.from, tc.to, 1)))
			want := []string{"sent INVITE: " + tc.want + " x1"}
			if got := protocolProblems(t, tracker.Finish("completed", "", nil)); fmt.Sprint(got) != fmt.Sprint(want) {
				t.Fatalf("got %v, want %v", got, want)
			}
		})
	}
}

func TestProtocolChecksCompareAnswerWithOffer(t *testing.T) {
	g722 := strings.NewReplacer("RTP/AVP 0 101", "RTP/AVP 9 101", "a=rtpmap:0 PCMU/8000", "a=rtpmap:9 G722/8000").Replace(answerPCMU)
	for _, tc := range []struct {
		name, offer, answer, want string
	}{
		{"no common media codec", offerPCMU, g722, "offer/answer: the answer has no media format in common with the offer"},
		{"other payload number is fine", offerPCMU, strings.ReplaceAll(answerPCMU, "101", "96"), ""},
		{"rejected stream", offerPCMU, strings.Replace(answerPCMU, "m=audio 5000", "m=audio 0", 1), ""},
		{"m-line count", offerPCMU + "m=video 4002 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n", answerPCMU, "offer/answer: the answer and offer have different m= line counts"},
		{"direction", offerPCMU + "a=sendonly\r\n", answerPCMU + "a=sendonly\r\n", "offer/answer: the answer direction does not fit the offer"},
		{"recvonly answer fits", offerPCMU + "a=sendonly\r\n", answerPCMU + "a=recvonly\r\n", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tracker := NewTracker(nil, false)
			observeRaw(tracker, "sent", invite("oa", tc.offer))
			observeRaw(tracker, "received", inviteOK("oa", "b", tc.answer))
			var want []string
			if tc.want != "" {
				want = []string{"received 200 (INVITE): " + tc.want + " x1"}
			}
			if got := protocolProblems(t, tracker.Finish("completed", "", nil)); fmt.Sprint(got) != fmt.Sprint(want) {
				t.Fatalf("got %v, want %v", got, want)
			}
		})
	}
}

func TestProtocolChecksCompareLateOfferAnswerInACK(t *testing.T) {
	tracker := NewTracker(nil, false)
	observeRaw(tracker, "received", invite("late", ""))
	observeRaw(tracker, "sent", inviteOK("late", "b", offerPCMU))
	observeRaw(tracker, "received", ack("late", strings.NewReplacer("RTP/AVP 0 101", "RTP/AVP 8", "a=rtpmap:0 PCMU/8000", "a=rtpmap:8 PCMA/8000", "a=rtpmap:101 telephone-event/8000\r\n", "").Replace(answerPCMU)))
	want := []string{"received ACK: offer/answer: the answer has no media format in common with the offer x1"}
	if got := protocolProblems(t, tracker.Finish("completed", "", nil)); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestProtocolChecksKeepOneLinePerKindAcrossManyMessages(t *testing.T) {
	tracker := NewTracker(nil, false)
	for i := range 500 {
		observeRaw(tracker, "received", inviteOK(fmt.Sprint(i), "", ""))
	}
	result := tracker.Finish("completed", "", nil)
	if len(result.ProtocolChecks) != 1 || result.ProtocolChecks[0].Count != 500 || result.Metrics.SIPMessages != 500 {
		t.Fatalf("got %+v", result.ProtocolChecks)
	}
}

func TestProtocolChecksRedactCredentialsInKeptMessage(t *testing.T) {
	tracker := NewTracker(nil, false)
	raw := strings.Replace(invite("auth", ""), "Max-Forwards: 70\r\n", "Authorization: Digest username=\"100\", response=\"secret-hash\"\r\nproxy-authorization: Digest response=\"other-secret\"\r\n", 1)
	observeRaw(tracker, "sent", raw)
	result := tracker.Finish("completed", "", nil)
	if len(result.ProtocolChecks) != 1 {
		t.Fatalf("got %+v", result.ProtocolChecks)
	}
	kept := result.ProtocolChecks[0].Raw
	if strings.Contains(kept, "secret") || !strings.Contains(kept, "Authorization: [redacted]\r\n") || !strings.Contains(kept, "proxy-authorization: [redacted]\r\n") {
		t.Fatalf("credentials must not be kept: %q", kept)
	}
}

func TestProtocolChecksRedactFoldedCredentialLines(t *testing.T) {
	tracker := NewTracker(nil, false)
	raw := strings.Replace(invite("fold", ""), "Max-Forwards: 70\r\n", "Authorization: Digest username=\"100\",\r\n response=\"folded-secret\",\r\n\tnonce=\"tab-secret\"\r\n", 1)
	observeRaw(tracker, "sent", raw)
	kept := tracker.Finish("completed", "", nil).ProtocolChecks[0].Raw
	if strings.Contains(kept, "secret") || !strings.Contains(kept, "Authorization: [redacted]\r\nFrom:") {
		t.Fatalf("continuation lines of a credential header must be redacted: %q", kept)
	}
}

func TestProtocolChecksRetryAndBidirectionalOffers(t *testing.T) {
	mismatch := strings.NewReplacer("RTP/AVP 0 101", "RTP/AVP 9 101", "a=rtpmap:0 PCMU/8000", "a=rtpmap:9 G722/8000").Replace(answerPCMU)
	seq := func(raw string, n int) string {
		return strings.Replace(raw, "CSeq: 1 ", fmt.Sprintf("CSeq: %d ", n), 1)
	}
	for _, tc := range []struct {
		name     string
		messages []struct{ direction, raw string }
		want     int
	}{
		{"authentication retry", []struct{ direction, raw string }{
			{"sent", invite("retry", offerPCMU)},
			{"received", strings.Replace(inviteOK("retry", "b", ""), "200 OK", "407 Proxy Authentication Required", 1)},
			{"sent", seq(invite("retry", offerPCMU), 2)},
			{"received", seq(inviteOK("retry", "b", mismatch), 2)},
		}, 1},
		{"rejected reinvite", []struct{ direction, raw string }{
			{"sent", invite("retry", offerPCMU)}, {"received", inviteOK("retry", "b", answerPCMU)},
			{"sent", seq(invite("retry", offerPCMU), 2)},
			{"received", seq(strings.Replace(inviteOK("retry", "b", ""), "200 OK", "488 Not Acceptable Here", 1), 2)},
			{"sent", seq(invite("retry", mismatch), 3)}, {"received", seq(inviteOK("retry", "b", mismatch), 3)},
			{"sent", seq(invite("retry", offerPCMU), 4)}, {"received", seq(inviteOK("retry", "b", mismatch), 4)},
		}, 1},
		{"same cseq opposite sides", []struct{ direction, raw string }{
			{"received", seq(invite("both", offerPCMU), 2)}, {"sent", seq(inviteOK("both", "b", answerPCMU), 2)},
			{"sent", seq(invite("both", offerPCMU), 2)}, {"received", seq(inviteOK("both", "b", mismatch), 2)},
		}, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tracker := NewTracker(nil, false)
			for _, message := range tc.messages {
				observeRaw(tracker, message.direction, message.raw)
			}
			result := tracker.Finish("completed", "", nil)
			if result.Metrics.SIPProblems != tc.want {
				t.Fatalf("want %d problems, got %+v", tc.want, result.ProtocolChecks)
			}
		})
	}
}

func TestProtocolChecksAnswerResponseOfferInPRACKOrUPDATE(t *testing.T) {
	for _, method := range []string{"PRACK", "UPDATE"} {
		t.Run(method, func(t *testing.T) {
			tracker := NewTracker(nil, false)
			observeRaw(tracker, "sent", invite("early", ""))
			observeRaw(tracker, "received", strings.Replace(inviteOK("early", "b", offerPCMU), "200 OK", "183 Session Progress", 1))
			body := strings.NewReplacer("RTP/AVP 0 101", "RTP/AVP 9 101", "a=rtpmap:0 PCMU/8000", "a=rtpmap:9 G722/8000").Replace(answerPCMU)
			raw := strings.NewReplacer("ACK sip:", method+" sip:", "CSeq: 1 ACK", "CSeq: 2 "+method).Replace(ack("early", body))
			observeRaw(tracker, "sent", raw)
			if result := tracker.Finish("completed", "", nil); result.Metrics.SIPProblems != 1 {
				t.Fatalf("response offer answer must be compared: %+v", result)
			}
		})
	}
}

func TestProtocolChecksPermitExtraAnswerFormatsAndRejectedMedia(t *testing.T) {
	for _, body := range []string{
		strings.Replace(answerPCMU, "RTP/AVP 0 101", "RTP/AVP 0 8 101", 1),
		strings.Replace(answerPCMU, "m=audio 5000", "m=audio 0", 1),
	} {
		tracker := NewTracker(nil, false)
		observeRaw(tracker, "sent", invite("valid", offerPCMU))
		observeRaw(tracker, "received", inviteOK("valid", "b", body))
		if result := tracker.Finish("completed", "", nil); result.Metrics.SIPProblems != 0 {
			t.Fatalf("valid RFC3264 answer: %+v", result.ProtocolChecks)
		}
	}
}

func TestProtocolChecksDeduplicateRetransmissions(t *testing.T) {
	tracker := NewTracker(nil, false)
	raw := strings.Replace(invite("duplicate", ""), ";branch=z9hG4bK-1", ";branch=bad", 1)
	for range 3 {
		observeRaw(tracker, "sent", raw)
	}
	result := tracker.Finish("completed", "", nil)
	if result.Metrics.SIPMessages != 1 || result.Metrics.SIPProblems != 1 {
		t.Fatalf("retransmissions counted: %+v", result)
	}
	observeRaw(tracker, "received", raw)
	if got := tracker.Finish("completed", "", nil).Metrics.SIPMessages; got != 2 {
		t.Fatalf("other direction must count, got %d", got)
	}
}

func TestProtocolChecksGroupVariableValues(t *testing.T) {
	tracker := NewTracker(nil, false)
	for i := range 150 {
		raw := strings.Replace(invite(fmt.Sprint(i), ""), "branch=z9hG4bK-1", fmt.Sprintf("branch=bad-%d", i), 1)
		observeRaw(tracker, "sent", raw)
	}
	result := tracker.Finish("completed", "", nil)
	if len(result.ProtocolChecks) != 1 || result.ProtocolChecks[0].Count != 150 {
		t.Fatalf("variable values split kinds: %+v", result.ProtocolChecks)
	}
}

func TestProtocolChecksSkipRewrittenWireChecks(t *testing.T) {
	tracker := NewTracker(nil, false)
	raw := strings.ReplaceAll(strings.Replace(invite("rewritten", offerPCMU), "Content-Length: 170", "Content-Length: 1", 1), "\r\n", "\n")
	raw = strings.Replace(raw, "Content-Length: ", "Content-Length: 999", 1)
	tracker.Observe(map[string]any{"source": "sip", "instanceId": "caller", "sipMessage": map[string]any{"direction": "received", "raw": raw, "rewritten": true}})
	if result := tracker.Finish("completed", "", nil); result.Metrics.SIPProblems != 0 {
		t.Fatalf("rewritten bytes are not wire evidence: %+v", result.ProtocolChecks)
	}
}

func BenchmarkProtocolObserve(b *testing.B) {
	raw := invite("benchmark", offerPCMU)
	event := map[string]any{"instanceId": "caller"}
	msg := map[string]any{"direction": "sent", "raw": raw}
	b.ReportAllocs()
	for b.Loop() {
		var tracker protocolTracker
		tracker.observe(event, msg)
	}
}

func TestProtocolChecksExposeDroppedKinds(t *testing.T) {
	tracker := NewTracker(nil, false)
	for code := 180; code < 290; code++ {
		raw := strings.Replace(inviteOK(fmt.Sprint(code), "", ""), "200 OK", fmt.Sprintf("%d Response", code), 1)
		observeRaw(tracker, "received", raw)
	}
	result := tracker.Finish("completed", "", nil)
	if len(result.ProtocolChecks) != 100 || result.Metrics.ProtocolKindsDropped != 10 || result.Metrics.SIPProblems != 110 {
		t.Fatalf("problem kinds were silently omitted: %+v", result.Metrics)
	}
}

func TestProtocolChecksUnparsedMessage(t *testing.T) {
	tracker := NewTracker(nil, false)
	tracker.Observe(map[string]any{"source": "sip", "instanceId": "caller", "sipMessage": map[string]any{"direction": "received", "raw": "not a SIP message", "unparsed": true}})
	result := tracker.Finish("completed", "", nil)
	if len(result.ProtocolChecks) != 1 || result.ProtocolChecks[0].Problem != "message could not be parsed" {
		t.Fatalf("malformed datagram not reported: %+v", result.ProtocolChecks)
	}
}

func TestProtocolChecksClearEndedCallState(t *testing.T) {
	for _, terminal := range []string{
		strings.NewReplacer("ACK sip:", "CANCEL sip:", "1 ACK", "1 CANCEL").Replace(ack("ended", "")),
		strings.Replace(inviteOK("ended", "b", ""), "200 OK", "487 Request Terminated", 1),
		strings.Replace(inviteOK("ended", "b", ""), "1 INVITE", "2 BYE", 1),
	} {
		tracker := NewTracker(nil, false)
		observeRaw(tracker, "sent", invite("ended", offerPCMU))
		direction := "received"
		if strings.HasPrefix(terminal, "CANCEL") {
			direction = "sent"
		}
		observeRaw(tracker, direction, terminal)
		if len(tracker.protocol.offers) != 0 {
			t.Fatalf("ended call retains SDP state: %+v", tracker.protocol.offers)
		}
	}
}
