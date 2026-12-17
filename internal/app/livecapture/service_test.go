package livecapture

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

var testConfig = Config{Host: "test-pbx", User: "capture", Port: 22, Address: "10.0.0.2", Interface: "eth0", SIPPort: 5060, RTPStart: 12000, RTPEnd: 12099, Duration: 10}

type sourceFunc func(context.Context, func(), func(string)) error

func (f sourceFunc) Validate(Config) error { return nil }
func (f sourceFunc) Run(ctx context.Context, _ Config, ready func(), record func(string)) error {
	return f(ctx, ready, record)
}

func packet(fields ...string) string {
	ticks := ""
	if fields[14] != "" {
		ticks = "1234"
	}
	return strings.Join(fields, "\t") + "\t" + ticks + strings.Repeat("\t", 10)
}

func sipRequest(id string) string {
	return packet("1700000000.123999000", "10.0.0.2", "", "10.0.0.3", "", "5060", "5020", "", "", "INVITE", "", "INVITE", id, "3", "", "", "", "720")
}

func rtpFrame(from, to, ssrc, pt, seq string) string {
	return packet("1700000000.6", from, "", to, "", "12000", "12002", "", "", "", "", "", "", "", ssrc, pt, seq, "214")
}

func TestLiveCaptureSeparatesDirectionsAndProtectsSnapshots(t *testing.T) {
	gotRows := make(chan struct{})
	service := New(sourceFunc(func(ctx context.Context, ready func(), record func(string)) error {
		ready()
		record(sipRequest("abc@pbx"))
		record(packet("1700000000.456", "10.0.0.3", "", "10.0.0.2", "", "5020", "5060", "", "", "", "200", "INVITE", "abc@pbx", "3", "", "", "", "680"))
		record(rtpFrame("10.0.0.2", "10.0.0.3", "0x1234abcd", "0", "65535"))
		record(rtpFrame("10.0.0.2", "10.0.0.3", "0x1234abcd", "0", "0"))
		record(rtpFrame("10.0.0.3", "10.0.0.2", "0x1234abcd", "0", "30"))
		record(rtpFrame("10.0.0.3", "10.0.0.2", "0x1234abcd", "8", "31"))
		record(rtpFrame("10.0.0.3", "10.0.0.2", "0x1234abce", "8", "31"))
		close(gotRows)
		<-ctx.Done()
		return ctx.Err()
	}))
	t.Cleanup(service.Close)
	initial, err := service.Start(t.Context(), testConfig)
	if err != nil || initial.ID == "" {
		t.Fatalf("could not start capture: %+v, %v", initial, err)
	}
	<-gotRows
	if _, err := service.Start(t.Context(), testConfig); err == nil {
		t.Fatal("overlapping SSH session accepted")
	}
	if _, err := service.Stop("stale-id"); err == nil {
		t.Fatal("an old viewer was able to stop a different capture")
	}
	live := service.Snapshot()
	if live.State != "running" || live.Packets != 7 || len(live.SIP) != 2 || len(live.RTP) != 4 {
		t.Fatalf("wrong live data: %+v", live)
	}
	if live.SIP[0].Timestamp != 1700000000123 || live.SIP[1].Source != "10.0.0.3:5020" || live.SIP[1].Destination != live.SIP[0].Source ||
		live.SIP[1].Code != 200 || live.SIP[1].Method != "INVITE" || live.SIP[1].CSeq != 3 || live.SIP[1].CallID != "abc@pbx" {
		t.Fatalf("wrong SIP ladder: %+v", live.SIP)
	}
	if s := live.RTP[0]; s.Packets != 2 || s.Bytes != 428 || s.LastAt != 1700000000600 || s.LastSequence != 0 || s.SSRC != "0x1234abcd" {
		t.Fatalf("wrong directional stats across sequence wrap: %+v", s)
	}
	live.SIP[0].Method, live.RTP[0].Packets = "changed", -1
	stopped, err := service.Stop(initial.ID)
	if err != nil || stopped.State != "stopped" || stopped.SIP[0].Method != "INVITE" || stopped.RTP[0].Packets != 2 {
		t.Fatalf("snapshot changed or stop failed: %+v, %v", stopped, err)
	}
}

func TestLiveCaptureBoundsAndFiltersRemoteRows(t *testing.T) {
	done := make(chan struct{})
	service := New(sourceFunc(func(ctx context.Context, ready func(), record func(string)) error {
		ready()
		for i := range 504 {
			record(sipRequest(fmt.Sprintf("call-%d", i)))
		}
		for i := range 260 {
			record(rtpFrame("10.0.0.2", "10.0.0.3", fmt.Sprintf("0x%08x", i), "0", "23"))
		}
		record("Authorization: Digest private")
		record(sipRequest("bad\nprivate"))
		record(sipRequest("private") + "\tunexpected")
		record(strings.Replace(sipRequest("private"), "5060", "5061", 1))
		record(strings.Replace(sipRequest("private"), "10.0.0.2", "10.0.0.4", 1))
		record(rtpFrame("10.0.0.2", "10.0.0.3", "0xAA", "140", "1"))
		record(rtpFrame("10.0.0.2", "10.0.0.3", "0xAA", "0", "65536"))
		close(done)
		<-ctx.Done()
		return ctx.Err()
	}))
	t.Cleanup(service.Close)
	if _, err := service.Start(t.Context(), testConfig); err != nil {
		t.Fatal(err)
	}
	<-done
	snapshot := service.Snapshot()
	if len(snapshot.SIP) != 500 || snapshot.SIP[0].CallID != "call-4" || snapshot.SIP[499].CallID != "call-503" || len(snapshot.RTP) != 256 || snapshot.Dropped != 15 {
		t.Fatalf("wrong limits or invalid row count: %d messages, %d streams, %d dropped", len(snapshot.SIP), len(snapshot.RTP), snapshot.Dropped)
	}
	raw, err := json.Marshal(snapshot)
	if err != nil || strings.Contains(string(raw), "private") {
		t.Fatal("invalid row exposed in the viewer")
	}
}

func TestLiveCaptureIPv6TCPAndCompletedSession(t *testing.T) {
	cfg := testConfig
	cfg.Address = "2001:db8::1"
	service := New(sourceFunc(func(ctx context.Context, ready func(), record func(string)) error {
		ready()
		record(packet("1740000000.005", "", "2001:db8::1", "", "2001:db8::2", "", "", "5060", "5032", "OPTIONS", "", "OPTIONS", "options-test", "38", "", "", "", "312"))
		return nil
	}))
	defer service.Close()
	if _, err := service.Start(t.Context(), cfg); err != nil {
		t.Fatal(err)
	}
	<-service.current.done
	done := service.Snapshot()
	if done.State != "completed" || done.Packets != 1 || len(done.SIP) != 1 || done.SIP[0].Transport != "TCP" ||
		done.SIP[0].Timestamp != 1740000000005 || done.SIP[0].Source != "[2001:db8::1]:5060" || done.SIP[0].Destination != "[2001:db8::2]:5032" {
		t.Fatalf("incorrect IPv6/TCP metadata: %+v", done)
	}
}

func TestLiveCaptureShutdownCancelsPendingSSH(t *testing.T) {
	started := make(chan struct{})
	closed := make(chan struct{})
	service := New(sourceFunc(func(ctx context.Context, ready func(), record func(string)) error {
		close(started)
		<-ctx.Done()
		close(closed)
		return ctx.Err()
	}))
	if _, err := service.Start(t.Context(), testConfig); err != nil {
		t.Fatal(err)
	}
	<-started
	if !service.Active() {
		t.Error("pending connection did not block workspace changes")
	}
	service.Close()
	if service.Active() {
		t.Fatal("closed capture still blocks workspace changes")
	}
	select {
	case <-closed:
	default:
		t.Fatal("desktop shutdown left the pending SSH connection alive")
	}
	if view := service.Snapshot(); view.State != "idle" || view.ID != "" {
		t.Fatalf("shutdown retained capture state: %+v", view)
	}
}

func TestLiveCaptureFailureAndShutdown(t *testing.T) {
	service := New(sourceFunc(func(ctx context.Context, ready func(), record func(string)) error {
		return errors.New("SSH host key verification failed")
	}))
	if _, err := service.Start(t.Context(), testConfig); err != nil {
		t.Fatal(err)
	}
	<-service.current.done
	if service.Active() {
		t.Fatal("failed capture still blocks workspace changes")
	}
	if status := service.Snapshot(); status.State != "failed" || status.Error != "SSH host key verification failed" {
		t.Fatalf("failed connection looked like a quiet successful capture: %+v", status)
	}
	service.Close()
	if _, err := service.Start(t.Context(), testConfig); err == nil {
		t.Fatal("shutdown allowed a new SSH process")
	}
}
