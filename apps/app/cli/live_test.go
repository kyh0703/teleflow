package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestLivePoolEndsBeforeFirstSample(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	if m, err := startLive(ctx, nil, nil, "load", &fakeRunner{}, cancel); err == nil {
		m.close()
		t.Fatal("accepted missing live output")
	}
	var out bytes.Buffer
	m, err := startLive(ctx, nil, &out, "load", &fakeRunner{}, cancel)
	if err != nil {
		t.Fatal(err)
	}
	cancel()
	m.close()
	if !strings.Contains(out.String(), "no pool sample") || strings.Contains(out.String(), "success") {
		t.Fatalf("misleading final summary: %q", out.String())
	}
}

func TestLivePoolFlushesFinalWhileOutputIsBusy(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		r, w := io.Pipe()
		defer r.Close()
		defer w.Close()
		m, err := startLive(ctx, nil, w, "load", &fakeRunner{}, cancel)
		if err != nil {
			t.Fatal(err)
		}
		s := ports.PoolLoadSample{PoolID: "load", LoadMeasured: true, TargetCPS: 50, CPS: 41, InviteCPS: 39, AnswerCPS: 31, TargetConcurrency: 500, Active: 420, Connected: 390}
		m.observe(s)
		time.Sleep(10 * time.Second)
		synctest.Wait()
		s.Final, s.Resolved, s.Answered, s.Invites = true, 80, 60, 90
		s.Succeeded, s.Failed, s.TimedOut = 57, 7, 3
		s.LastFailedCallID, s.StopReason = "secret", "\x1b[2Jsecret"
		s.NetworkMeasured, s.TxBps, s.RxBps = true, 1500000, 2500000
		s.RSSBytes, s.ResidentBytes = 512<<20, 128<<20
		m.observe(s)
		m.observe(ports.PoolLoadSample{PoolID: "other", Final: true})
		cancel()
		go func() {
			m.close()
			w.Close()
		}()
		data, err := io.ReadAll(r)
		if err != nil {
			t.Fatal(err)
		}
		text := string(data)
		if strings.ContainsAny(text, "\x1b\r") || strings.Contains(text, "secret") || strings.Count(text, "\n") != 2 {
			t.Fatalf("unexpected redirected output: %q", text)
		}
		for _, metric := range []string{"target 50", "INVITE 39.0", "answer 31.0", "connected 390", "slots 420/500", "ASR 75.0%", "success 57", "error 7", "timeout 3", "RSS 128.0 MiB", "TX 1.50 Mb/s", "RX 2.50 Mb/s"} {
			if !strings.Contains(text, metric) {
				t.Errorf("missing %q in %q", metric, text)
			}
		}
	})
}

func TestLiveCallSeparatesLegsAndNeverReadsRedirectedKeys(t *testing.T) {
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	defer w.Close()
	if _, err := w.WriteString("q"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var out bytes.Buffer
	m, err := startLive(ctx, r, &out, "", &fakeRunner{}, cancel)
	if err != nil {
		t.Fatal(err)
	}
	m.observeCall(ports.EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{"method": "INVITE", "messageType": "response", "responseCode": 200, "reasonPhrase": "secret"}})
	m.observeCall(ports.EventActionLog, map[string]any{"source": "sip", "sipMessage": map[string]any{"method": "BYE", "messageType": "response", "responseCode": 481}})
	for _, at := range []int64{1000, 4500} {
		m.observeCall(ports.EventRTPTraffic, map[string]any{"instanceId": "secret", "sent": uint64(100), "received": uint64(42), "timestamp": at, "rxEnabled": true, "rxActive": true})
	}
	m.observeCall(ports.EventRTPTrend, map[string]any{"instanceId": "secret", "rtpTrend": rtpquality.Sample{Lost: 3, ExpectedForLoss: 10}})
	m.observeCall(ports.EventRTPQuality, map[string]any{"instanceId": "secret", "rtpQuality": rtpquality.Sample{Lost: 3, ExpectedForLoss: 30}})
	m.observeCall(ports.EventRTPTraffic, map[string]any{"instanceId": "peer", "sent": uint64(42), "received": uint64(98), "timestamp": int64(4500), "rxEnabled": true, "rxActive": true})
	m.close()
	text := out.String()
	if ctx.Err() != nil || strings.Contains(text, "secret") || strings.Contains(text, "481") || strings.Contains(text, "CPS") || strings.Contains(text, "drain") {
		t.Fatalf("unexpected call state: %v %q", ctx.Err(), text)
	}
	for _, metric := range []string{"INVITE 200", "TX 100", "RX 42", "no RX", "loss 10.00%", "TX 42", "RX 98"} {
		if !strings.Contains(text, metric) {
			t.Errorf("missing %q in %q", metric, text)
		}
	}
}

type liveTestRunner struct {
	fakeRunner
	set     ports.PoolLoadSetter
	control ports.PoolController
}

func (r *liveTestRunner) PoolLoadSetter(id string) ports.PoolLoadSetter {
	if id == "load" {
		return r.set
	}
	return nil
}

func (r *liveTestRunner) PoolController(id string) ports.PoolController {
	if id == "load" {
		return r.control
	}
	return nil
}

func TestLiveKeysRespectPoolLimitsAndRejectedChanges(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	r := &liveTestRunner{}
	m, err := startLive(ctx, nil, io.Discard, "load", r, cancel)
	if err != nil {
		t.Fatal(err)
	}
	defer m.close()
	s := ports.PoolLoadSample{PoolID: "load", TargetCPS: 1, MaxCPS: 3, TargetConcurrency: 42}
	var updates []int
	r.set = func(cps, slots int) error {
		if slots != 42 || cps < 1 || cps > 3 {
			t.Fatalf("invalid pool update %d/%d", cps, slots)
		}
		updates = append(updates, cps)
		return nil
	}
	var actions []string
	r.control = func(action string, _ int) error {
		actions = append(actions, action)
		return nil
	}
	for _, key := range []byte("-+++ -Pp") {
		m.key(key, &s)
	}
	if len(updates) != 3 || updates[0] != 2 || updates[1] != 3 || updates[2] != 2 {
		t.Fatalf("CPS updates %v", updates)
	}
	r.set = func(int, int) error { return errors.New("secret") }
	if msg := m.key('+', &s); msg == "" || strings.Contains(msg, "secret") || s.TargetCPS != 2 {
		t.Fatalf("bad rejection: %q, CPS %d", msg, s.TargetCPS)
	}
	m.key('D', &s)
	if strings.Join(actions, ",") != "pause,resume,drain" || ctx.Err() != nil {
		t.Fatalf("actions %v, ctx %v", actions, ctx.Err())
	}
	m.key('q', &s)
	if !errors.Is(ctx.Err(), context.Canceled) {
		t.Fatal("quit did not cancel run")
	}
}
