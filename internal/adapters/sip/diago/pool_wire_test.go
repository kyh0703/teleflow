package diago

import (
	"context"
	"errors"
	"maps"
	"strconv"
	"sync"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestPoolWireRetryProgressAndPeerRelease(t *testing.T) {
	start := time.Unix(100, 0)
	m := newPoolLoadMeter(ports.PoolLoadSample{Planned: 1}, start)
	m.begin()
	wire := func(afterUS int64, data map[string]any) {
		data["sipMessage"].(map[string]any)["timestampMicros"] = start.UnixMicro() + afterUS
		m.observe(EventActionLog, data)
	}
	const id = "outbound"
	first := sipBenchRequest(id, "first", 1, "INVITE")
	wire(0, first)
	wire(3000, first)
	wire(4000, sipBenchResponse(id, "first", 1, "INVITE", 407))
	if s := m.snapshot(); s.Resolved != 0 || s.Invites != 1 || s.LastFailedCallID != "" {
		t.Fatalf("challenge resolved an in-progress call: %+v", s)
	}
	wire(5000, sipBenchRequest(id, "retry", 2, "INVITE"))
	wire(6000, sipBenchResponse(id, "first", 1, "INVITE", 407))
	wire(7000, sipBenchResponse(id, "other", 2, "INVITE", 503))
	wire(8000, sipBenchResponse(id, "retry", 2, "INVITE", 100))
	wire(10250, sipBenchResponse(id, "retry", 2, "INVITE", 183))
	wire(20000, sipBenchResponse(id, "retry", 2, "INVITE", 180))
	wire(30000, sipBenchResponse(id, "retry", 2, "INVITE", 200))
	wire(31000, sipBenchRequest(id, "ack", 2, "ACK"))
	wire(32000, sipBenchResponse(id, "retry", 2, "INVITE", 200))
	reinvite := sipBenchRequest(id, "hold", 3, "INVITE")
	reinvite["sipMessage"].(map[string]any)["inDialog"] = true
	wire(33000, reinvite)
	wire(36000, sipBenchResponse(id, "hold", 3, "INVITE", 488))
	if s := m.sample(start.Add(500*time.Millisecond), false); s.InviteCPS != 2 || s.AnswerCPS != 2 ||
		s.Answered != 1 || s.Connected != 1 || s.NER != 1 || s.Resolved != 1 || s.PDDSamples != 1 || s.PDDMS != 10.25 ||
		!maps.Equal(s.Codes, map[int]int{200: 1}) {
		t.Fatalf("in-dialog traffic or retries inflated metrics: %+v", s)
	}
	bye := sipBenchRequest(id, "peer", 1, "BYE")
	msg := bye["sipMessage"].(map[string]any)
	msg["direction"], msg["fromTag"], msg["toTag"] = "received", "other", "local"
	wire(600000, bye)
	msg["fromTag"] = "remote"
	wire(1030500, bye)
	wire(1040000, bye)
	m.endCall(id, nil)
	s := m.sample(start.Add(1500*time.Millisecond), true)
	if s.Connected != 0 || s.Ended != 1 || s.MeanTalkMS != 1000.5 || s.InviteCPS != 0 || s.AnswerCPS != 0 {
		t.Fatalf("expected one peer-terminated call: %+v", s)
	}
}

func TestPoolWireTerminalFailuresAndPendingASR(t *testing.T) {
	m := newPoolLoadMeter(ports.PoolLoadSample{Planned: 5}, time.Now())
	for _, id := range []string{"busy", "auth", "silent", "pending", "ok"} {
		m.begin()
		m.observe(EventActionLog, sipBenchRequest(id, "a", 1, "INVITE"))
	}
	m.observe(EventActionLog, sipBenchResponse("busy", "a", 1, "INVITE", 486))
	m.endCall("busy", errors.New("busy"))
	before := m.snapshot()
	m.observe(EventActionLog, sipBenchResponse("auth", "a", 1, "INVITE", 401))
	m.endCall("auth", errors.New("authentication failed"))
	m.endCall("silent", context.DeadlineExceeded)
	m.observe(EventActionLog, sipBenchResponse("silent", "a", 1, "INVITE", 200))
	if !maps.Equal(before.Codes, map[int]int{486: 1}) {
		t.Fatalf("earlier snapshot changed: %v", before.Codes)
	}
	before.Codes[486] = 42
	if s := m.snapshot(); s.Resolved != 3 || s.Answered != 0 || s.NER != 1 || s.ConsecutiveFailures != 3 ||
		s.LastFailedCallID != "silent" || !maps.Equal(s.Codes, map[int]int{401: 1, 486: 1}) {
		t.Fatalf("timeout, challenge or pending attempt counted incorrectly: %+v", s)
	}
	m.observe(EventActionLog, sipBenchResponse("ok", "a", 1, "INVITE", 200))
	m.endCall("ok", nil)
	m.endCall("pending", context.Canceled)
	if s := m.snapshot(); s.Resolved != 4 || s.Answered != 1 || s.NER != 2 || s.ConsecutiveFailures != 0 || s.LastFailedCallID != "silent" {
		t.Fatalf("cancellation changed ASR or failure link: %+v", s)
	}
}

func TestPoolWireRTPWindowsAndOneWay(t *testing.T) {
	m := newPoolLoadMeter(ports.PoolLoadSample{Planned: 2}, time.Now())
	for _, id := range []string{"good", "silent"} {
		m.begin()
		m.observe(EventActionLog, sipBenchRequest(id, "a", 1, "INVITE"))
		m.observe(EventActionLog, sipBenchResponse(id, "a", 1, "INVITE", 200))
	}
	quality := func(tag string, expected, lost int, jitter float64) {
		sample := rtpquality.Sample{Received: expected - lost, Lost: lost, ExpectedForLoss: expected, JitterMS: &jitter}
		m.observe(ports.EventRTPQuality, sipBenchRTP("good", tag, "sent", sample, ports.ConnectedAudioSample{}))
	}
	quality("remote", 10, 1, 4.5)
	quality("remote", 90, 0, 1)
	quality("other", 10, 8, 12)
	m.observe(ports.EventRTPQuality, sipBenchRTP("silent", "remote", "sent", rtpquality.Sample{}, ports.ConnectedAudioSample{}))
	traffic := map[string]any{"sipCallId": "silent", "sent": uint64(90), "received": uint64(0), "rxEnabled": true, "final": true}
	m.observe(ports.EventRTPTraffic, traffic)
	m.observe(ports.EventRTPTraffic, traffic)
	traffic["sipCallId"], traffic["received"] = "good", uint64(99)
	m.observe(ports.EventRTPTraffic, traffic)
	if s := m.snapshot(); s.RTPSamples != 2 || s.LossPercent != 1 || s.JitterMS != 4.5 || s.OneWay != 1 {
		t.Fatalf("expected packet-weighted loss, worst jitter and a single one-way call: %+v", s)
	}
}

func TestPoolWireConcurrentSnapshots(t *testing.T) {
	m := newPoolLoadMeter(ports.PoolLoadSample{Planned: 32}, time.Now())
	var wg sync.WaitGroup
	for i := range 32 {
		wg.Go(func() {
			id := strconv.Itoa(i)
			m.begin()
			m.observe(EventActionLog, sipBenchRequest(id, "a", 1, "INVITE"))
			m.observe(EventActionLog, sipBenchResponse(id, "a", 1, "INVITE", 503))
			s := m.snapshot()
			if s.Codes[503] != s.Resolved {
				t.Errorf("inconsistent snapshot: %+v", s)
			}
			m.endCall(id, errors.New("unavailable"))
		})
	}
	wg.Wait()
	if s := m.snapshot(); s.Resolved != 32 || s.Failed != 32 || s.NER != 0 || s.Active != 0 {
		t.Fatalf("lost concurrent completions: %+v", s)
	}
}
