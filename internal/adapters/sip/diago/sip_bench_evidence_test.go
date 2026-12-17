package diago

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type sipBenchTraffic struct {
	Invites             int                  `json:"invites"`
	InviteCPS           *float64             `json:"inviteCps"`
	Connected           int                  `json:"connected"`
	ConnectP95MS        *float64             `json:"connectP95Ms"`
	NormalBYE           int                  `json:"normalBye"`
	ReorderedBYE        int                  `json:"reorderedBye"`
	InvalidSecureTraces int                  `json:"invalidSecureTraces,omitempty"`
	RTPCalls            int                  `json:"rtpCalls"`
	RTPReceived         int                  `json:"rtpReceived"`
	RTPLost             int                  `json:"rtpLost"`
	RTPExpected         int                  `json:"rtpExpected"`
	RTPJitterMS         *float64             `json:"rtpJitterMs"`
	Pool                ports.PoolLoadSample `json:"pool"`
}

type sipBenchCollector struct {
	mu               sync.Mutex
	requireSecure    bool
	now              func() time.Time
	calls            map[string]*sipBenchCall
	firstInvite      time.Time
	lastInvite       time.Time
	connectLatencies []time.Duration
	maxRTPJitterMS   float64
	hasRTPJitter     bool
	traffic          sipBenchTraffic
}

type sipBenchTransaction struct {
	branch string
	cseq   uint32
}

type sipBenchDialog struct {
	fromTag string
	toTag   string
}

type sipBenchAnswer struct {
	dialog sipBenchDialog
	cseq   uint32
}

type sipBenchBYE struct {
	transaction sipBenchTransaction
	outbound    bool
}

type sipBenchBYEEvidence struct {
	request bool
	final   int
}

type sipBenchCall struct {
	firstInvite time.Time
	invites     map[sipBenchTransaction]string
	answers     map[sipBenchAnswer]struct{}
	dialog      sipBenchDialog
	byes        map[sipBenchBYE]sipBenchBYEEvidence
	normalBYE   bool
	audible     bool
}

func newSIPBenchCollector() *sipBenchCollector {
	return &sipBenchCollector{now: time.Now, calls: make(map[string]*sipBenchCall)}
}

func (c *sipBenchCollector) Emit(event string, data map[string]any) {
	c.mu.Lock()
	defer c.mu.Unlock()

	switch event {
	case ports.EventActionLog:
		if data["source"] == "sip" {
			c.observeSIP(data)
		}
	case ports.EventRTPQuality:
		c.observeRTP(data)
	case ports.EventPoolLoad:
		if sample, ok := data["sample"].(ports.PoolLoadSample); ok && sample.Final && sample.PoolID == "pool" {
			c.traffic.Pool = sample
		}
	}
}

func (c *sipBenchCollector) observeSIP(data map[string]any) {
	msg, _ := data["sipMessage"].(map[string]any)
	if msg["unparsed"] == true {
		return
	}
	method, direction, kind := msg["method"], msg["direction"], msg["messageType"]
	switch method {
	case "INVITE", "ACK", "BYE":
	default:
		return
	}
	status, _ := msg["responseCode"].(int)
	rewritten := msg["rewritten"] == true
	if c.requireSecure || rewritten {
		raw, _ := msg["raw"].(string)
		headers, sdp, _ := strings.Cut(raw, "\r\n\r\n")
		tls := strings.Contains(headers, "\nVia: SIP/2.0/TLS ")
		if c.requireSecure {
			requiresSDES := method == "INVITE" && (kind == "request" || status >= 200 && status < 300)
			if !tls || inlineSDESKey.MatchString(raw) || requiresSDES && !sipBenchHasSDESAudio(sdp) {
				c.traffic.InvalidSecureTraces++
				return
			}
		}
		if rewritten && (!tls || direction != "received") {
			return
		}
	}
	callID, _ := msg["callId"].(string)
	branch, _ := msg["branch"].(string)
	cseq, hasCSeq := msg["cseq"].(uint32)
	if callID == "" || branch == "" || !hasCSeq {
		return
	}
	tx := sipBenchTransaction{branch: branch, cseq: cseq}
	fromTag, _ := msg["fromTag"].(string)
	toTag, _ := msg["toTag"].(string)
	dialog := sipBenchDialog{fromTag: fromTag, toTag: toTag}
	call := c.calls[callID]
	ack := sipBenchAnswer{dialog: dialog, cseq: cseq}

	switch method {
	case "INVITE":
		switch {
		case kind == "request" && direction == "sent" && msg["inDialog"] != true && fromTag != "" && toTag == "":
			c.observeInitialInvite(callID, tx, fromTag)
		case kind == "response" && direction == "received" && call != nil && status >= 200:
			if originalTag, ok := call.invites[tx]; ok && originalTag == fromTag {
				switch {
				case status >= 300:
					delete(call.invites, tx)
				case toTag != "":
					if call.answers == nil {
						call.answers = make(map[sipBenchAnswer]struct{})
					}
					call.answers[ack] = struct{}{}
				}
			}
		}
	case "ACK":
		if call == nil || kind != "request" || direction != "sent" {
			return
		}
		if _, ok := call.answers[ack]; ok {
			c.connectLatencies = append(c.connectLatencies, c.now().Sub(call.firstInvite))
			c.traffic.Connected++
			call.dialog = dialog
			call.invites, call.answers = nil, nil
		}
	case "BYE":
		if call == nil || call.dialog.toTag == "" || call.normalBYE || (direction != "sent" && direction != "received") {
			return
		}
		outbound := direction == "sent"
		var matched, reordered bool
		switch kind {
		case "request":
			if data["scenarioCleanup"] != true {
				matched, reordered = call.observeBYE(tx, dialog, outbound, 0)
			}
		case "response":
			if status >= 200 {
				matched, reordered = call.observeBYE(tx, dialog, !outbound, status)
			}
		}
		if matched {
			c.traffic.NormalBYE++
			if reordered {
				c.traffic.ReorderedBYE++
			}
		}
	}
}

func sipBenchHasSDESAudio(sdp string) bool {
	audio := false
	for line := range strings.SplitSeq(sdp, "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "m="):
			if audio {
				return false
			}
			if portAndTransport, ok := strings.CutPrefix(line, "m=audio "); ok {
				_, transportAndFormat, _ := strings.Cut(strings.TrimSpace(portAndTransport), " ")
				audio = strings.HasPrefix(strings.TrimSpace(transportAndFormat), "RTP/SAVP ")
				if !audio {
					return false
				}
			}
		case audio && line == "a=crypto:[redacted]":
			return true
		}
	}
	return false
}

func (c *sipBenchCollector) observeInitialInvite(callID string, tx sipBenchTransaction, fromTag string) {
	call := c.calls[callID]
	if call == nil {
		now := c.now()
		if c.traffic.Invites == 0 {
			c.firstInvite = now
		}
		c.lastInvite = now
		c.traffic.Invites++
		call = &sipBenchCall{firstInvite: now, invites: make(map[sipBenchTransaction]string)}
		c.calls[callID] = call
	}
	if call.invites != nil {
		call.invites[tx] = fromTag
	}
}

func (c *sipBenchCall) observeBYE(tx sipBenchTransaction, dialog sipBenchDialog, outbound bool, status int) (matched, reordered bool) {
	if !outbound {
		dialog.fromTag, dialog.toTag = dialog.toTag, dialog.fromTag
	}
	if dialog != c.dialog {
		return false, false
	}
	bye := sipBenchBYE{transaction: tx, outbound: outbound}
	evidence := c.byes[bye]
	reordered = status == 0 && evidence.final != 0
	if status == 0 {
		evidence.request = true
	} else if evidence.final == 0 {
		evidence.final = status
	}
	if evidence.request && evidence.final >= 200 && evidence.final < 300 {
		c.normalBYE = true
		c.byes = nil
		return true, reordered
	}
	if c.byes == nil {
		c.byes = make(map[sipBenchBYE]sipBenchBYEEvidence)
	}
	c.byes[bye] = evidence
	return false, false
}

func (c *sipBenchCollector) observeRTP(data map[string]any) {
	audio, ok := data["connectedAudio"].(ports.ConnectedAudioSample)
	if !ok || !audio.G711 || audio.NonSilentPackets <= 0 || data["sipLegDirection"] != "sent" {
		return
	}
	sample, ok := data["rtpQuality"].(rtpquality.Sample)
	if !ok || sample.Received <= 0 {
		return
	}
	callID, _ := data["sipCallId"].(string)
	call := c.calls[callID]
	if call == nil || call.dialog.toTag == "" || data["sipFromTag"] != call.dialog.fromTag || data["sipToTag"] != call.dialog.toTag {
		return
	}
	if !call.audible {
		call.audible = true
		c.traffic.RTPCalls++
	}
	c.traffic.RTPReceived += sample.Received
	c.traffic.RTPLost += sample.Lost
	c.traffic.RTPExpected += sample.ExpectedForLoss
	if sample.JitterMS != nil && (!c.hasRTPJitter || *sample.JitterMS > c.maxRTPJitterMS) {
		c.maxRTPJitterMS = *sample.JitterMS
		c.hasRTPJitter = true
	}
}

func (c *sipBenchCollector) snapshot() sipBenchTraffic {
	c.mu.Lock()
	defer c.mu.Unlock()

	out := c.traffic
	if elapsed := c.lastInvite.Sub(c.firstInvite); out.Invites > 1 && elapsed > 0 {
		rate := float64(out.Invites-1) / elapsed.Seconds()
		out.InviteCPS = &rate
	}
	if n := len(c.connectLatencies); n > 0 {
		slices.Sort(c.connectLatencies)
		rank := (95*n + 99) / 100
		p95 := float64(c.connectLatencies[rank-1]) / float64(time.Millisecond)
		out.ConnectP95MS = &p95
	}
	if c.hasRTPJitter {
		jitter := c.maxRTPJitterMS
		out.RTPJitterMS = &jitter
	}
	return out
}

func TestSIPBenchCollectorDeduplicatesInvitesAndJoinsAnswers(t *testing.T) {
	collector := newSIPBenchCollector()
	start := time.Unix(0, 0)
	now := start
	collector.now = func() time.Time { return now }
	invite := sipBenchRequest("Call-A", "z9hG4bK-first", 1, "INVITE")
	collector.Emit(EventActionLog, invite)
	now = start.Add(20 * time.Millisecond)
	collector.Emit(EventActionLog, invite)
	collector.Emit(EventActionLog, sipBenchRequest("Call-A", "z9hG4bK-retry", 2, "INVITE"))
	reinvite := sipBenchRequest("unseen-dialog", "z9hG4bK-reinvite", 3, "INVITE")
	reinvite["sipMessage"].(map[string]any)["inDialog"] = true
	collector.Emit(EventActionLog, reinvite)
	synthetic := sipBenchRequest("synthetic", "z9hG4bK-not-wire", 1, "INVITE")
	synthetic["source"] = "executor"
	collector.Emit(EventActionLog, synthetic)
	collector.Emit(EventActionLog, sipBenchResponse("call-A", "z9hG4bK-retry", 2, "INVITE", 200))
	collector.Emit(EventActionLog, sipBenchResponse("Call-A", "z9hG4bK-wrong", 2, "INVITE", 200))
	collector.Emit(EventActionLog, sipBenchResponse("Call-A", "z9hG4bK-retry", 1, "INVITE", 200))
	collector.Emit(EventActionLog, sipBenchRequest("Call-A", "z9hG4bK-ack", 2, "ACK"))
	if got := collector.snapshot(); got.Connected != 0 || got.ConnectP95MS != nil {
		t.Fatalf("wrong INVITE transaction produced connection evidence: %+v", got)
	}
	collector.Emit(EventActionLog, sipBenchResponse("Call-A", "z9hG4bK-retry", 2, "INVITE", 200))
	collector.Emit(EventActionLog, sipBenchRequest("Call-A", "z9hG4bK-ack", 1, "ACK"))
	wrongACK := sipBenchRequest("Call-A", "z9hG4bK-ack", 2, "ACK")
	wrongACK["sipMessage"].(map[string]any)["toTag"] = "other-dialog"
	collector.Emit(EventActionLog, wrongACK)
	if got := collector.snapshot(); got.Connected != 0 {
		t.Fatalf("wrong ACK produced connection evidence: %+v", got)
	}
	now = start.Add(30*time.Millisecond + 250*time.Microsecond)
	collector.Emit(EventActionLog, sipBenchRequest("Call-A", "z9hG4bK-ack", 2, "ACK"))
	collector.Emit(EventActionLog, sipBenchRequest("Call-A", "z9hG4bK-ack", 2, "ACK"))
	now = start.Add(500 * time.Millisecond)
	collector.Emit(EventActionLog, sipBenchRequest("Call-B", "z9hG4bK-new", 1, "INVITE"))
	now = start.Add(900 * time.Millisecond)
	collector.Emit(EventActionLog, invite)

	got := collector.snapshot()
	if got.Invites != 2 || got.InviteCPS == nil || *got.InviteCPS != 2 {
		t.Fatalf("INVITEs = %d, CPS = %v; want 2 unique INVITEs at 2 CPS", got.Invites, got.InviteCPS)
	}
	if got.Connected != 1 || got.ConnectP95MS == nil || *got.ConnectP95MS != 30.25 {
		t.Fatalf("connected = %d, p95 = %v; want 1 connection at 30.25 ms from the first attempt", got.Connected, got.ConnectP95MS)
	}
}

func TestSIPBenchCollectorUsesNearestRankConnectP95(t *testing.T) {
	collector := newSIPBenchCollector()
	now := time.Unix(0, 0)
	collector.now = func() time.Time { return now }
	for i := 20; i >= 1; i-- {
		call := fmt.Sprintf("call-%d", i)
		collector.Emit(EventActionLog, sipBenchRequest(call, "z9hG4bK-invite", 1, "INVITE"))
		collector.Emit(EventActionLog, sipBenchResponse(call, "z9hG4bK-invite", 1, "INVITE", 200))
		now = now.Add(time.Duration(i) * time.Millisecond)
		collector.Emit(EventActionLog, sipBenchRequest(call, "z9hG4bK-ack", 1, "ACK"))
	}
	got := collector.snapshot()
	if got.Connected != 20 || got.ConnectP95MS == nil || *got.ConnectP95MS != 19 {
		t.Fatalf("connected = %d, p95 = %v; want 20 connections at nearest-rank p95 of 19 ms", got.Connected, got.ConnectP95MS)
	}
}

func TestSIPBenchCollectorRequiresMatchedNonCleanupBYE(t *testing.T) {
	collector := newSIPBenchCollector()
	sipBenchConnect(collector, "normal")
	sipBenchConnect(collector, "cleanup")
	collector.Emit(EventActionLog, sipBenchResponse("normal", "z9hG4bK-unmatched", 2, "BYE", 200))
	collector.Emit(EventActionLog, sipBenchRequest("normal", "z9hG4bK-bye", 2, "BYE"))
	collector.Emit(EventActionLog, sipBenchResponse("normal", "z9hG4bK-bye", 2, "INVITE", 200))
	collector.Emit(EventActionLog, sipBenchResponse("normal", "z9hG4bK-bye", 3, "BYE", 200))
	collector.Emit(EventActionLog, sipBenchResponse("normal", "z9hG4bK-other", 2, "BYE", 200))
	collector.Emit(EventActionLog, sipBenchRequest("normal", "z9hG4bK-failed-bye", 3, "BYE"))
	collector.Emit(EventActionLog, sipBenchResponse("normal", "z9hG4bK-failed-bye", 3, "BYE", 481))
	cleanup := sipBenchRequest("cleanup", "z9hG4bK-bye", 2, "BYE")
	cleanup["scenarioCleanup"] = true
	collector.Emit(EventActionLog, cleanup)
	collector.Emit(EventActionLog, sipBenchResponse("cleanup", "z9hG4bK-bye", 2, "BYE", 200))
	if got := collector.snapshot().NormalBYE; got != 0 {
		t.Fatalf("normal BYE = %d before a 2xx for the real BYE request", got)
	}
	delayed := sipBenchResponse("normal", "z9hG4bK-bye", 2, "BYE", 200)
	delayed["scenarioCleanup"] = true
	collector.Emit(EventActionLog, delayed)
	collector.Emit(EventActionLog, delayed)
	if got := collector.snapshot().NormalBYE; got != 1 {
		t.Fatalf("normal BYE = %d after delayed and repeated 2xx; want 1", got)
	}
}

func TestSIPBenchCollectorMatchesBYEResponseDeliveredBeforeRequestTrace(t *testing.T) {
	collector := newSIPBenchCollector()
	sipBenchConnect(collector, "reordered")
	collector.Emit(EventActionLog, sipBenchResponse("reordered", "z9hG4bK-bye", 3, "BYE", 200))
	if got := collector.snapshot().NormalBYE; got != 0 {
		t.Fatalf("response without a matching request counted as a normal BYE: %d", got)
	}
	collector.Emit(EventActionLog, sipBenchRequest("reordered", "z9hG4bK-other", 3, "BYE"))
	if got := collector.snapshot().NormalBYE; got != 0 {
		t.Fatalf("response matched a request from the wrong transaction: %d", got)
	}
	collector.Emit(EventActionLog, sipBenchRequest("reordered", "z9hG4bK-bye", 3, "BYE"))
	if got := collector.snapshot(); got.NormalBYE != 1 || got.ReorderedBYE != 1 {
		t.Fatalf("reordered traces lost the normal BYE: normal=%d reordered=%d", got.NormalBYE, got.ReorderedBYE)
	}
}

func TestSIPBenchCollectorCorrelatesReconstructedTLSResponses(t *testing.T) {
	collector := newSIPBenchCollector()
	const callID = "tls-call"
	withTLS := func(event map[string]any, reconstructed bool) map[string]any {
		msg := event["sipMessage"].(map[string]any)
		msg["raw"] = "SIP fixture\r\nVia: SIP/2.0/TLS 127.0.0.1:5061\r\n"
		msg["rewritten"] = reconstructed
		return event
	}
	collector.Emit(EventActionLog, withTLS(sipBenchRequest(callID, "z9hG4bK-invite", 1, "INVITE"), false))
	collector.Emit(EventActionLog, withTLS(sipBenchResponse(callID, "z9hG4bK-invite", 1, "INVITE", 200), true))
	collector.Emit(EventActionLog, withTLS(sipBenchRequest(callID, "z9hG4bK-ack", 1, "ACK"), false))
	collector.Emit(EventActionLog, withTLS(sipBenchRequest(callID, "z9hG4bK-bye", 2, "BYE"), false))
	collector.Emit(EventActionLog, withTLS(sipBenchResponse(callID, "z9hG4bK-bye", 2, "BYE", 200), true))
	if got := collector.snapshot(); got.Invites != 1 || got.Connected != 1 || got.NormalBYE != 1 {
		t.Fatalf("TLS trace lost connection or termination evidence: %+v", got)
	}
}

func TestSIPBenchCollectorRejectsUnprotectedSecureStages(t *testing.T) {
	const callID = "secure-trace"
	const offer = "m=audio 10000 RTP/SAVP 0\r\na=crypto:[redacted]\r\n"
	const tls = "SIP/2.0/TLS"
	for _, tc := range []struct {
		name, via, answer string
		invalid           int
	}{
		{"secure", tls, offer, 0},
		{"plaintext signaling", "SIP/2.0/UDP", offer, 1},
		{"plaintext media", tls, "m=audio 10000 RTP/AVP 0\r\n", 1},
		{"unencrypted audio with unrelated secure media", tls, "m=audio 10000 RTP/AVP 0\r\nm=video 10002 RTP/SAVP 96\r\na=crypto:[redacted]\r\n", 1},
		{"SDES outside audio", tls, "m=audio 10000 RTP/SAVP 0\r\nm=video 10002 RTP/SAVP 96\r\na=crypto:[redacted]\r\n", 1},
		{"missing SDES", tls, "m=audio 10000 RTP/SAVP 0\r\n", 1},
		{"unredacted key", tls, offer + "a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:fixture\r\n", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			collector := newSIPBenchCollector()
			collector.requireSecure = true
			wire := func(event map[string]any, via, sdp string) map[string]any {
				event["sipMessage"].(map[string]any)["raw"] = "SIP fixture\r\nVia: " + via + " 127.0.0.1:5061\r\n\r\n" + sdp
				return event
			}
			collector.Emit(EventActionLog, wire(sipBenchRequest(callID, "z9hG4bK-invite", 1, "INVITE"), tls, offer))
			collector.Emit(EventActionLog, wire(sipBenchResponse(callID, "z9hG4bK-invite", 1, "INVITE", 200), tc.via, tc.answer))
			collector.Emit(EventActionLog, wire(sipBenchRequest(callID, "z9hG4bK-ack", 1, "ACK"), tls, ""))
			got := collector.snapshot()
			if got.InvalidSecureTraces != tc.invalid || got.Connected != 1-tc.invalid {
				t.Fatalf("secure stage counted invalid wire evidence: %+v", got)
			}
		})
	}
}

func TestSIPBenchCollectorAggregatesLinkedAudibleRTPAndFinalPool(t *testing.T) {
	collector := newSIPBenchCollector()
	sipBenchConnect(collector, "audible")
	sipBenchConnect(collector, "also-audible")
	sipBenchConnect(collector, "silent")
	collector.Emit(EventActionLog, sipBenchRequest("unanswered", "z9hG4bK-invite", 1, "INVITE"))
	quiet := ports.ConnectedAudioSample{G711: true, AudioPackets: 4}
	tone := ports.ConnectedAudioSample{G711: true, AudioPackets: 4, NonSilentPackets: 3}
	low, high, unrelated := 1.25, 3.75, 99.0
	first := rtpquality.Sample{Received: 4, Lost: 1, ExpectedForLoss: 5, JitterMS: &high}
	second := rtpquality.Sample{Received: 4, ExpectedForLoss: 4, JitterMS: &low}
	bad := rtpquality.Sample{Received: 100, Lost: 100, ExpectedForLoss: 200, JitterMS: &unrelated}
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("audible", "remote", "sent", first, tone))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("audible", "remote", "sent", second, tone))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("also-audible", "remote", "sent", second, tone))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("silent", "remote", "sent", bad, quiet))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("audible", "remote", "sent", rtpquality.Sample{}, tone))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("audible", "other", "sent", bad, tone))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("audible", "remote", "received", bad, tone))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("unanswered", "remote", "sent", bad, tone))
	collector.Emit(ports.EventRTPQuality, sipBenchRTP("unrelated", "remote", "sent", bad, tone))

	final := ports.PoolLoadSample{PoolID: "pool", Started: 3, Succeeded: 2, Failed: 1, Final: true}
	collector.Emit(ports.EventPoolLoad, map[string]any{"sample": final})
	collector.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", Started: 200}})
	collector.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "other", Started: 100, Final: true}})

	got := collector.snapshot()
	if got.RTPCalls != 2 || got.RTPReceived != 12 || got.RTPLost != 1 || got.RTPExpected != 13 || got.RTPJitterMS == nil || *got.RTPJitterMS != 3.75 {
		t.Fatalf("RTP metrics = %+v; want 2 calls, 12 received, 1 lost, 13 expected, max jitter 3.75 ms", got)
	}
	if !reflect.DeepEqual(got.Pool, final) {
		t.Fatalf("Pool metrics = %+v; want final benchmark pool sample %+v", got.Pool, final)
	}
}

func sipBenchRequest(callID, branch string, cseq uint32, method string) map[string]any {
	msg := SIPMessageDetail{
		Direction: "sent", MessageType: "request", Method: method, CallID: callID, CSeq: &cseq, Branch: branch, FromTag: "local",
	}
	if method != "INVITE" {
		msg.InDialog, msg.ToTag = true, "remote"
	}
	return (ActionLogEvent{Source: "sip", SIPMessage: &msg}).Map()
}

func sipBenchResponse(callID, branch string, cseq uint32, method string, status int) map[string]any {
	msg := SIPMessageDetail{
		Direction: "received", MessageType: "response", Method: method, CallID: callID, CSeq: &cseq, Branch: branch,
		ResponseCode: status, FromTag: "local", ToTag: "remote",
	}
	return (ActionLogEvent{Source: "sip", SIPMessage: &msg}).Map()
}

func sipBenchConnect(collector *sipBenchCollector, callID string) {
	collector.Emit(EventActionLog, sipBenchRequest(callID, "z9hG4bK-invite", 1, "INVITE"))
	collector.Emit(EventActionLog, sipBenchResponse(callID, "z9hG4bK-invite", 1, "INVITE", 200))
	collector.Emit(EventActionLog, sipBenchRequest(callID, "z9hG4bK-ack", 1, "ACK"))
}

func sipBenchRTP(callID, toTag, direction string, sample rtpquality.Sample, audio ports.ConnectedAudioSample) map[string]any {
	return map[string]any{
		"instanceId": "caller", "nodeId": "audio", "callId": "primary", "rtpQuality": sample, "connectedAudio": audio,
		"sipCallId": callID, "sipFromTag": "local", "sipToTag": toTag, "sipLegDirection": direction,
	}
}
