package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"path/filepath"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
)

func TestRunTCPGateObservesFramedResponses(t *testing.T) {
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	go func() {
		conn, err := listener.AcceptTCP()
		if err != nil {
			done <- err
			return
		}
		defer conn.Close()
		if err := conn.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
			done <- err
			return
		}
		stream := sip.NewParser().NewSIPStream()
		defer stream.Close()
		var buf [4096]byte
		for {
			n, err := conn.Read(buf[:])
			if err != nil {
				done <- err
				return
			}
			var invite *sip.Request
			_ = stream.ParseSIPStream(buf[:n], func(msg sip.Message) {
				if req, ok := msg.(*sip.Request); ok && req.Method == sip.INVITE {
					req.SetSource(conn.RemoteAddr().String())
					req.SetTransport("TCP")
					invite = req
				}
			})
			if invite != nil {
				response := func(code int, reason string) string {
					res := sip.NewResponseFromRequest(invite, code, reason, nil)
					res.To().Params.Add("tag", "loopback-pbx")
					return res.String()
				}
				early := response(180, "Ringing")
				final := response(486, "Busy Here")
				if _, err := conn.Write([]byte(early[:8])); err != nil {
					done <- err
					return
				}
				if _, err := conn.Write([]byte(early[8:] + final)); err != nil {
					done <- err
					return
				}
				done <- nil
				<-release
				return
			}
		}
	}()
	t.Cleanup(func() { listener.Close() })

	db := filepath.Join(t.TempDir(), "scenarios.db")
	repo, err := scenariosqlite.NewRepository(db)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { repo.Close() })
	scenario, err := repo.CreateScenario(t.Context(), "default", "TCP response framing")
	if err != nil {
		t.Fatal(err)
	}
	flow := fmt.Sprintf(`{"nodes":[{"id":"ua","type":"sipInstance","data":{"dn":"1000","register":false,"pbxHost":"127.0.0.1","pbxPort":"%d","pbxTransport":"tcp"}},{"id":"out","type":"command","data":{"command":"MakeCall","number":"600"}},{"id":"await","type":"event","data":{"event":"Timeout","timeout":150}}],"edges":[{"id":"edge","source":"ua","target":"out","sourceHandle":"success"},{"id":"next","source":"out","target":"await","sourceHandle":"success"}]}`, listener.Addr().(*net.TCPAddr).Port)
	if err := repo.SaveScenario(t.Context(), scenario.ID, flow); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "report.json")
	var out, stderr bytes.Buffer
	code := newCLI(&out, &stderr).execute([]string{
		"run", scenario.ID, "--db", db, "--timeout", "2s", "--expect-response", "INVITE=486",
		"--expect-call", "TX INVITE -> RX INVITE=486",
		"--expect-call=TX INVITE -> RX INVITE=180 -> RX INVITE=486",
		"--expect-response", "CALL TX INVITE -> RX INVITE=180",
		"--gate", "p95<=2000", "--report-json", path,
	})
	if code != exitSuccess {
		t.Fatalf("expected the busy-response test to pass, got %d: %s %s", code, &out, &stderr)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("fixture did not see the INVITE transaction: %s %s", &out, &stderr)
	}
	var report runReport
	data := readReportFixture(t, path)
	if !bytes.Contains(data, []byte(`"callChecks":`)) {
		t.Fatalf("missing callChecks in JSON report: %s", data)
	}
	if err := json.Unmarshal(data, &report); err != nil {
		t.Fatal(err)
	}
	if len(report.Checks) != 1 || fmt.Sprint(report.Checks[0].ObservedCodes) != "[180 486]" || report.Metrics.ResponseSamples != 1 || len(report.Gates) != 1 || !report.Gates[0].Passed {
		t.Fatalf("response verification lost TCP frames: %+v, output: %s", report, &out)
	}
	if len(report.CallChecks) != 3 {
		t.Fatalf("expected three call sequence results, got %+v", report.CallChecks)
	}
	for _, check := range report.CallChecks {
		if !check.Passed || check.Calls != 1 || check.PassedCalls != 1 {
			t.Errorf("call sequence did not match the framed responses: %+v", check)
		}
	}
}
