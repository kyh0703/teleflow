package diago

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
)

type sipBenchRunResult struct {
	Mode           string                 `json:"mode"`
	TargetCPS      int                    `json:"targetCps"`
	StageSeconds   int                    `json:"stageSeconds"`
	Concurrency    int                    `json:"concurrency"`
	ElapsedSeconds float64                `json:"elapsedSeconds"`
	Traffic        sipBenchTraffic        `json:"traffic"`
	Resources      sipBenchResourceResult `json:"resources"`
}

type sipBenchTerminal struct {
	name   string
	reason string
}

type sipBenchEmitter struct {
	*sipBenchCollector
	terminal chan sipBenchTerminal
}

func (e sipBenchEmitter) Emit(name string, data map[string]any) {
	e.sipBenchCollector.Emit(name, data)
	switch name {
	case EventCompleted, EventFailed, EventStopped:
		reason, _ := data["error"].(string)
		e.terminal <- sipBenchTerminal{name: name, reason: reason}
	}
}

func TestAsteriskSIPBenchmark(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_SIP_BENCH") != "1" {
		t.Skip("run with task bench:sip or task bench:sip:secure")
	}
	cps, _ := strconv.Atoi(os.Getenv("TELEFLOW_BENCH_CPS"))
	seconds, _ := strconv.Atoi(os.Getenv("TELEFLOW_BENCH_SECONDS"))
	mode := os.Getenv("TELEFLOW_BENCH_MODE")
	if (cps != 2 && cps != 5 && cps != 10) || (seconds != 1 && seconds != 4) || (mode != "sip" && mode != "rtp" && mode != "srtp") {
		t.Fatalf("invalid SIP benchmark stage: cps=%d seconds=%d mode=%q", cps, seconds, mode)
	}

	planned, concurrency := cps*seconds, 2*cps
	stage, stop := context.WithTimeout(ports.WithConnectedAudioChecks(t.Context()), time.Duration(seconds+10)*time.Second)
	defer stop()
	eng, repo, _ := newTestEngine(t, nextAvailableUDPPort(t))
	eng.SetContext(stage)
	emitter := sipBenchEmitter{sipBenchCollector: newSIPBenchCollector(), terminal: make(chan sipBenchTerminal, 1)}
	emitter.requireSecure = mode == "srtp"
	eng.SetEventEmitter(emitter)
	scenario, err := repo.CreateScenarioWithFlowData(stage, "default", "Asterisk SIP benchmark", asteriskSIPBenchFlow(t, mode, cps, planned, concurrency))
	if err != nil {
		t.Fatal(err)
	}
	resources, err := startSIPBenchResources()
	if err != nil {
		t.Fatalf("starting resource measurement: %v", err)
	}
	startedAt := time.Now()
	if err := eng.StartScenario(scenario.ID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if eng.IsRunning() {
			if err := eng.StopScenario(); err != nil {
				t.Errorf("stopping benchmark scenario: %v", err)
			}
		}
	})
	select {
	case terminal := <-emitter.terminal:
		if terminal.name != EventCompleted {
			t.Fatalf("benchmark stage ended with %s: %s", terminal.name, terminal.reason)
		}
	case <-stage.Done():
		t.Fatal(stage.Err())
	}
	elapsed := time.Since(startedAt)
	usage, err := resources.finish()
	if err != nil {
		t.Fatalf("finishing resource measurement: %v", err)
	}
	traffic := emitter.snapshot()
	result := sipBenchRunResult{Mode: mode, TargetCPS: cps, StageSeconds: seconds, Concurrency: concurrency,
		ElapsedSeconds: elapsed.Seconds(), Traffic: traffic, Resources: usage}
	line, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	fmt.Printf("SIP_BENCH_RESULT %s\n", line)
	if !traffic.Pool.Final || traffic.Pool.Planned != planned || traffic.Pool.Started != planned || traffic.Invites == 0 {
		t.Fatalf("missing benchmark workload evidence: pool=%+v, INVITEs=%d", traffic.Pool, traffic.Invites)
	}
	if mode == "rtp" && traffic.NormalBYE > 0 && traffic.RTPCalls == 0 {
		t.Fatal("no verified echoed RTP for any normally terminated call")
	}
	if mode == "srtp" && (traffic.InvalidSecureTraces != 0 || traffic.Invites != planned ||
		traffic.Connected != planned || traffic.NormalBYE != planned || traffic.RTPCalls != planned || traffic.Pool.Succeeded != planned) {
		t.Fatalf("missing verified TLS/SDES-SRTP lifecycle or audible RTP: %+v", traffic)
	}
}

func asteriskSIPBenchFlow(t *testing.T, mode string, cps, planned, concurrency int) string {
	t.Helper()
	mediaStep := FlowNode{ID: "hold", Type: "event", Data: map[string]any{"event": "Timeout", "timeout": 800}}
	if mode != "sip" {
		path, _ := writeAsteriskEchoSignal(t, 310)
		mediaStep = FlowNode{ID: "hold", Type: "command", Data: map[string]any{
			"command": "PlayAudio", "filePath": path, "measureRtp": true,
		}}
	}
	pool := map[string]any{
		"pbxHost": "127.0.0.1", "pbxPort": "5060", "pbxTransport": "udp", "ani": "1000",
		"cps": cps, "maxCall": planned, "concurrencyCall": concurrency, "continueOnCallFailure": true,
		"codecs": []string{"PCMU"}, "useCustomLocalEndpoint": true, "localIp": "127.0.0.1",
	}
	if mode == "srtp" {
		cert, key := newSIPTLSFixture(t)
		pool["pbxPort"], pool["pbxTransport"], pool["ani"] = "5061", "tls", "9900"
		pool["tlsCertFile"], pool["tlsKeyFile"], pool["tlsCaFile"] = cert, key, "/tmp/echo-tls/cert.pem"
		pool["tlsServerName"], pool["srtp"] = "localhost", true
	}
	return buildTestFlowData(t, []FlowNode{
		{ID: "pool", Type: "trunkPool", Data: pool},
		{ID: "invite", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "600", "timeout": 2000}},
		{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 2000}},
		mediaStep,
		{ID: "bye", Type: "command", Data: map[string]any{"command": "Release"}},
	}, []FlowEdge{
		{ID: "e1", Source: "pool", Target: "invite", SourceHandle: "success"},
		{ID: "e2", Source: "invite", Target: "connected", SourceHandle: "success"},
		{ID: "e3", Source: "connected", Target: "hold", SourceHandle: "success"},
		{ID: "e4", Source: "hold", Target: "bye", SourceHandle: "success"},
	})
}
