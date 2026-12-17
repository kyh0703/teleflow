package diago

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type sipFaultCallTrace struct {
	inviteBranch string
	inviteCSeq   uint32
	sentAt       time.Time
	answerAt     time.Time
	cancelSent   bool
	cancelOK     bool
	invite487    bool
	negativeACK  bool
	rtp          rtpquality.Sample
}

type sipFaultObserver struct {
	sipBenchEmitter
	mu    sync.Mutex
	calls map[string]*sipFaultCallTrace
}

func newSIPFaultObserver() *sipFaultObserver {
	return &sipFaultObserver{sipBenchEmitter: sipBenchEmitter{
		sipBenchCollector: newSIPBenchCollector(), terminal: make(chan sipBenchTerminal, 1),
	}, calls: make(map[string]*sipFaultCallTrace)}
}

func (e *sipFaultObserver) Emit(name string, data map[string]any) {
	switch name {
	case ports.EventActionLog:
		if data["source"] == "sip" {
			e.observeSIP(data)
		}
	case ports.EventRTPQuality:
		id, _ := data["sipCallId"].(string)
		sample, ok := data["rtpQuality"].(rtpquality.Sample)
		if ok && id != "" && data["sipLegDirection"] == "sent" {
			e.mu.Lock()
			if call := e.calls[id]; call != nil {
				call.rtp = sample
			}
			e.mu.Unlock()
		}
	}
	e.sipBenchEmitter.Emit(name, data)
}

func (e *sipFaultObserver) observeSIP(data map[string]any) {
	msg, _ := data["sipMessage"].(map[string]any)
	id, _ := msg["callId"].(string)
	branch, _ := msg["branch"].(string)
	seq, hasCSeq := msg["cseq"].(uint32)
	if id == "" || branch == "" || !hasCSeq || msg["rewritten"] == true || msg["unparsed"] == true {
		return
	}
	method, direction, kind := msg["method"], msg["direction"], msg["messageType"]
	status, _ := msg["responseCode"].(int)
	e.mu.Lock()
	defer e.mu.Unlock()
	call := e.calls[id]
	if call == nil {
		if method == "INVITE" && direction == "sent" && kind == "request" && msg["inDialog"] != true {
			e.calls[id] = &sipFaultCallTrace{inviteBranch: branch, inviteCSeq: seq, sentAt: time.Now()}
		}
		return
	}
	if branch != call.inviteBranch || seq != call.inviteCSeq {
		return
	}
	switch {
	case method == "CANCEL" && direction == "sent" && kind == "request":
		call.cancelSent = true
	case method == "CANCEL" && direction == "received" && kind == "response" && status == 200:
		call.cancelOK = true
	case method == "INVITE" && direction == "received" && kind == "response":
		if status == 487 {
			call.invite487 = true
		} else if status >= 200 && status < 300 && call.answerAt.IsZero() {
			call.answerAt = time.Now()
		}
	case method == "ACK" && direction == "sent" && kind == "request":
		call.negativeACK = true
	}
}

func (e *sipFaultObserver) trace(callID string) (sipFaultCallTrace, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if call := e.calls[callID]; call != nil {
		return *call, true
	}
	return sipFaultCallTrace{}, false
}

func (e *sipFaultObserver) completedCall(callID string) bool {
	e.sipBenchCollector.mu.Lock()
	defer e.sipBenchCollector.mu.Unlock()
	call := e.sipBenchCollector.calls[callID]
	return call != nil && call.normalBYE && call.audible
}

type sipFaultOutcome struct {
	Calls          int      `json:"calls"`
	NormalBYE      int      `json:"normalBye"`
	CanceledINVITE int      `json:"canceledInvite"`
	AnswerP95MS    *float64 `json:"answerP95Ms,omitempty"`
	InjectedDrops  int      `json:"injectedDrops"`
	ObservedLoss   int      `json:"observedLoss"`
	RTPReceived    int      `json:"rtpReceived"`
}

type sipFaultResult struct {
	Profile              string                     `json:"profile"`
	TargetCPS            int                        `json:"targetCps"`
	Traffic              sipBenchTraffic            `json:"traffic"`
	ByFault              map[string]sipFaultOutcome `json:"byFault"`
	Recovery             sipBenchTraffic            `json:"recovery"`
	SocketBaseline       int                        `json:"socketBaseline"`
	SocketsAfterLoad     int                        `json:"socketsAfterLoad"`
	SocketsAfterRecovery int                        `json:"socketsAfterRecovery"`
	LoadSocketSettleMS   int64                      `json:"loadSocketSettleMs"`
	RecoverySettleMS     int64                      `json:"recoverySocketSettleMs"`
}

func TestMixedSIPFaultLoadOnLinux(t *testing.T) {
	profile := os.Getenv("TELEFLOW_TEST_SIP_FAULTS")
	if profile == "" {
		t.Skip("run with task bench:sip:faults")
	}
	cycles, cps := 5, 10
	switch profile {
	case "smoke":
		cycles, cps = 1, 4
	case "normal":
	default:
		t.Fatalf("invalid SIP fault profile %q", profile)
	}

	ctx, cancel := context.WithTimeout(ports.WithConnectedAudioChecks(t.Context()), 12*time.Second)
	defer cancel()
	numbers := make([]string, 0, 4*cycles)
	for range cycles {
		numbers = append(numbers, "701", "702", "703", "704")
	}
	const recoveryCalls = 2
	peer := startSIPFaultPeer(t, ctx, len(numbers)+recoveryCalls)
	engine, repo, _ := newTestEngine(t, nextAvailableUDPPort(t))
	engine.SetContext(ctx)
	t.Cleanup(func() {
		if engine.IsRunning() {
			if err := engine.StopScenario(); err != nil {
				t.Errorf("stopping fault load: %v", err)
			}
		}
	})
	load, err := repo.CreateScenarioWithFlowData(ctx, "default", "SIP mixed fault load", sipFaultFlow(t, peer.port, cps, numbers))
	if err != nil {
		t.Fatal(err)
	}
	recovery, err := repo.CreateScenarioWithFlowData(ctx, "default", "SIP recovery load", sipFaultFlow(t, peer.port, cps, []string{"701", "701"}))
	if err != nil {
		t.Fatal(err)
	}
	baseline := sipFaultSocketFDs(t)
	observed, peerLoad := runSIPFaultStage(t, ctx, engine, peer, load.ID, len(numbers))
	byFault := assertSIPFaultOutcomes(t, observed, peerLoad, cycles)
	traffic := observed.snapshot()
	assertSIPFaultPool(t, traffic, len(numbers), cycles)
	loadSockets, loadSettle := requireSIPFaultSocketBaseline(t, baseline)

	recovered, peerRecovery := runSIPFaultStage(t, ctx, engine, peer, recovery.ID, recoveryCalls)
	recoverySockets, recoverySettle := requireSIPFaultSocketBaseline(t, baseline)
	recoveryTraffic := recovered.snapshot()
	assertSIPFaultPool(t, recoveryTraffic, recoveryCalls, 0)
	for _, call := range peerRecovery {
		if _, reused := observed.trace(call.CallID); reused || !recovered.completedCall(call.CallID) || call.Dropped != 0 {
			t.Fatalf("post-fault healthy call did not start fresh and terminate normally: %+v", call)
		}
	}

	result := sipFaultResult{Profile: profile, TargetCPS: cps, Traffic: traffic, ByFault: byFault, Recovery: recoveryTraffic,
		SocketBaseline: len(baseline), SocketsAfterLoad: loadSockets, SocketsAfterRecovery: recoverySockets,
		LoadSocketSettleMS: loadSettle.Milliseconds(), RecoverySettleMS: recoverySettle.Milliseconds()}
	encoded, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	fmt.Printf("SIP_FAULT_RESULT %s\n", encoded)
}

func runSIPFaultStage(t *testing.T, ctx context.Context, engine *Engine, peer *sipFaultPeer, scenarioID string, planned int) (*sipFaultObserver, []sipFaultPeerResult) {
	t.Helper()
	observation := newSIPFaultObserver()
	engine.SetEventEmitter(observation)
	if err := engine.StartScenario(scenarioID); err != nil {
		t.Fatal(err)
	}
	select {
	case terminal := <-observation.terminal:
		if terminal.name != EventCompleted {
			t.Fatalf("SIP fault stage ended %s: %s", terminal.name, terminal.reason)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	calls := make([]sipFaultPeerResult, 0, planned)
	for range planned {
		select {
		case call, ok := <-peer.results:
			if !ok {
				t.Fatal("fault peer stopped before settling every call")
			}
			if call.Err != nil {
				t.Fatalf("test peer %s: %v", call.Destination, call.Err)
			}
			calls = append(calls, call)
		case <-ctx.Done():
			t.Fatalf("only %d of %d peer calls settled: %v", len(calls), planned, ctx.Err())
		}
	}
	return observation, calls
}

func assertSIPFaultPool(t *testing.T, traffic sipBenchTraffic, planned, timedOut int) {
	t.Helper()
	p := traffic.Pool
	if !p.Final || p.Planned != planned || p.Started != planned || p.Succeeded != planned-timedOut || p.TimedOut != timedOut ||
		p.Failed != 0 || p.NotStarted != 0 || p.Canceled != 0 || p.Active != 0 || traffic.Invites != planned ||
		traffic.Connected != planned-timedOut || traffic.NormalBYE != planned-timedOut || traffic.RTPCalls != planned-timedOut {
		t.Fatalf("unexpected pool or wire outcomes: %+v", traffic)
	}
}

func assertSIPFaultOutcomes(t *testing.T, observer *sipFaultObserver, calls []sipFaultPeerResult, cycles int) map[string]sipFaultOutcome {
	t.Helper()
	types := map[string]string{"701": "healthy", "702": "delayedAnswer", "703": "noFinalAnswer", "704": "rtpLoss"}
	outcomes := make(map[string]sipFaultOutcome, len(types))
	latencies := make(map[string][]time.Duration, len(types))
	seen := make(map[string]bool, len(calls))
	for _, call := range calls {
		fault, known := types[call.Destination]
		wire, found := observer.trace(call.CallID)
		if !known || !found || seen[call.CallID] {
			t.Fatalf("unexpected or missing exactly-once call evidence: %+v", call)
		}
		seen[call.CallID] = true
		result := outcomes[fault]
		result.Calls++
		if fault == "noFinalAnswer" {
			if !wire.answerAt.IsZero() || !wire.cancelSent || !wire.cancelOK || !wire.invite487 || !wire.negativeACK || call.Received != 0 {
				t.Fatalf("unanswered call did not complete CANCEL/200 and INVITE/487/ACK: call=%+v wire=%+v", call, wire)
			}
			result.CanceledINVITE++
		} else {
			if !observer.completedCall(call.CallID) || wire.answerAt.IsZero() || wire.cancelSent || call.Received < 39 || call.Echoed != call.Received-call.Dropped {
				t.Fatalf("connected call lacked expected echo or BYE: call=%+v wire=%+v", call, wire)
			}
			latency := wire.answerAt.Sub(wire.sentAt)
			if fault == "delayedAnswer" && latency < 225*time.Millisecond {
				t.Fatalf("peer delay was not observed: %v", latency)
			}
			if fault == "rtpLoss" {
				if call.Dropped != 8 || wire.rtp.Lost < 7 || wire.rtp.Lost > call.Dropped {
					t.Fatalf("unexpected RTP loss for the fixed packet schedule: injected=%d measured=%d", call.Dropped, wire.rtp.Lost)
				}
			} else if call.Dropped != 0 || wire.rtp.Lost != 0 {
				t.Fatalf("unexpected loss on %s: injected=%d measured=%d", fault, call.Dropped, wire.rtp.Lost)
			}
			result.NormalBYE++
			result.InjectedDrops += call.Dropped
			result.ObservedLoss += wire.rtp.Lost
			result.RTPReceived += wire.rtp.Received
			latencies[fault] = append(latencies[fault], latency)
		}
		outcomes[fault] = result
	}
	for _, fault := range types {
		result := outcomes[fault]
		if result.Calls != cycles {
			t.Fatalf("fault %s: got %d calls, want %d", fault, result.Calls, cycles)
		}
		if values := latencies[fault]; len(values) > 0 {
			slices.Sort(values)
			p95 := float64(values[(95*len(values)+99)/100-1]) / float64(time.Millisecond)
			result.AnswerP95MS = &p95
			outcomes[fault] = result
		}
	}
	return outcomes
}

func sipFaultSocketFDs(t *testing.T) map[string]struct{} {
	t.Helper()
	entries, err := os.ReadDir("/proc/self/fd")
	if err != nil {
		t.Fatal(err)
	}
	sockets := make(map[string]struct{})
	for _, entry := range entries {
		target, err := os.Readlink("/proc/self/fd/" + entry.Name())
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(target, "socket:[") {
			sockets[target] = struct{}{}
		}
	}
	return sockets
}

func requireSIPFaultSocketBaseline(t *testing.T, baseline map[string]struct{}) (int, time.Duration) {
	t.Helper()
	started := time.Now()
	deadline := time.NewTimer(time.Second)
	defer deadline.Stop()
	probe := time.NewTicker(10 * time.Millisecond)
	defer probe.Stop()
	for {
		after := sipFaultSocketFDs(t)
		if maps.Equal(baseline, after) {
			return len(after), time.Since(started)
		}
		select {
		case <-probe.C:
		case <-deadline.C:
			t.Fatalf("socket descriptors did not settle within 1 s after call cleanup: before=%v after=%v", baseline, after)
		}
	}
}

func sipFaultFlow(t *testing.T, port, cps int, destinations []string) string {
	t.Helper()
	path, _ := writeAsteriskEchoSignal(t, 310)
	values := "destination\n" + strings.Join(destinations, "\n")
	return buildTestFlowData(t, []FlowNode{
		{ID: "pool", Type: "trunkPool", Data: map[string]any{
			"pbxHost": "127.0.0.1", "pbxPort": fmt.Sprint(port), "pbxTransport": "udp", "ani": "1000",
			"cps": cps, "maxCall": len(destinations), "concurrencyCall": 2 * cps, "continueOnCallFailure": true,
			"valuesCsv": values, "valuesEachRowOnce": true, "codecs": []string{"PCMU"},
			"useCustomLocalEndpoint": true, "localIp": "127.0.0.1",
		}},
		{ID: "invite", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "{{destination}}", "timeout": 2000}},
		{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 600}},
		{ID: "audio", Type: "command", Data: map[string]any{"command": "PlayAudio", "filePath": path, "measureRtp": true}},
		{ID: "bye", Type: "command", Data: map[string]any{"command": "Release"}},
	}, []FlowEdge{
		{ID: "e1", Source: "pool", Target: "invite", SourceHandle: "success"},
		{ID: "e2", Source: "invite", Target: "connected", SourceHandle: "success"},
		{ID: "e3", Source: "connected", Target: "audio", SourceHandle: "success"},
		{ID: "e4", Source: "audio", Target: "bye", SourceHandle: "success"},
	})
}
