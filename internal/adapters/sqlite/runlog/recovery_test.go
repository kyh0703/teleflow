package runlog

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"teleflow/internal/app/runlog"
)

func TestReopenRecoversOnlyTheExitedWriter(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	live, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = live.Close() })
	started := time.Now().Add(-time.Hour).UnixMilli()
	liveRun := runlog.Run{ID: "live", Kind: "cli", StartedAt: started, Outcome: "running"}
	live.Start(liveRun)
	if err := live.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := live.db.Exec(`INSERT INTO runs(id,kind,started_at,outcome) VALUES('legacy','cli',?,'running')`, started); err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestCrashRecoveryWriter$")
	cmd.Env = append(os.Environ(), "TELEFLOW_TEST_RECOVERY_DB="+path)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = stdin.Close()
		if cmd.ProcessState == nil {
			_ = cmd.Process.Kill()
			_ = cmd.Wait()
		}
	})
	reply, err := bufio.NewReader(stdout).ReadString('\n')
	if err != nil || reply != "ready\n" {
		t.Fatalf("writer failed before flushing: %q, %v", reply, err)
	}
	observer, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	before, err := observer.GetRun(t.Context(), "crashed")
	if closeErr := observer.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err != nil || before.Outcome != "running" {
		t.Fatalf("other process was still running: %+v, %v", before, err)
	}
	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Wait(); err == nil {
		t.Fatal("writer did not exit abnormally")
	}

	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reopened.Close() })
	stopped, err := reopened.GetRun(t.Context(), "crashed")
	if err != nil || stopped.Outcome != "stopped" || stopped.Error == "" || stopped.FinishedAt != before.StartedAt+20 || stopped.EventCount != 1 {
		t.Fatalf("crashed run not recovered from its last recorded activity: %+v, %v", stopped, err)
	}
	calls, err := reopened.ListCalls(t.Context(), stopped.ID, runlog.CallFilter{})
	if err != nil || calls.Pending || len(calls.Calls) != 1 || calls.Calls[0].SIPCallID != "preserved-call" {
		t.Fatalf("recovered run did not expose its call: %+v, %v", calls, err)
	}
	raw, err := reopened.RawMessage(t.Context(), stopped.ID, 1)
	if err != nil || raw != "INVITE raw" {
		t.Fatalf("recovery lost the raw SIP message: %q, %v", raw, err)
	}
	series, err := reopened.Series(t.Context(), stopped.ID)
	if err != nil || len(series.Pool) != 1 || series.Pool[0].CPS != 1 {
		t.Fatalf("recovery lost pool load metrics: %+v, %v", series, err)
	}
	for _, id := range []string{"live", "legacy"} {
		run, err := reopened.GetRun(t.Context(), id)
		if err != nil || run.Outcome != "running" {
			t.Errorf("recovery changed %s: %+v, %v", id, run, err)
		}
	}
	liveRun.Outcome, liveRun.FinishedAt = "completed", time.Now().UnixMilli()
	live.Finish(liveRun, nil)
	if err := live.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if run, err := reopened.GetRun(t.Context(), liveRun.ID); err != nil || run.Outcome != "completed" {
		t.Fatalf("live writer could not finish: %+v, %v", run, err)
	}
}

func TestCrashRecoveryWriter(t *testing.T) {
	path := os.Getenv("TELEFLOW_TEST_RECOVERY_DB")
	if path == "" {
		return
	}
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	started := time.Now().Add(-time.Hour).UnixMilli()
	store.Start(runlog.Run{ID: "crashed", Kind: "cli", StartedAt: started, Outcome: "running"})
	appendWire(store, "crashed", 1, started+10, wire{callID: "preserved-call", direction: "sent", method: "INVITE", from: "100", to: "200"})
	store.Append(runlog.Entry{RunID: "crashed", Event: runlog.Event{Timestamp: started + 20}, Pool: &runlog.PoolPoint{PoolID: "pool", CPS: 1}})
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	fmt.Println("ready")
	if _, err := io.Copy(io.Discard, os.Stdin); err != nil {
		t.Fatal(err)
	}
}
