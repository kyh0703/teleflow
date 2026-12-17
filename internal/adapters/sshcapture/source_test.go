package sshcapture

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"
)

const relay = `printf '%s\000' "$@" > "$LAB/ssh.argv"
for command in "$@"; do :; done
exec /bin/sh -c "$command"`

const row = "1720000000.125000000\t192.0.2.10\t\t192.0.2.2\t\t5082\t53670\t\t\tINVITE\t\tINVITE\tcall@lab\t1\t\t\t\t416\t\tfrom\t\tbranch\t0\t192.0.2.10\taudio 12000 RTP/AVP 0\tITU-T G.711 PCMU\t\t"

func lab(t *testing.T, ssh, tshark string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("remote command fixture uses a POSIX shell")
	}
	dir := t.TempDir()
	t.Setenv("LAB", dir)
	t.Setenv("PATH", dir)
	for name, body := range map[string]string{"ssh": ssh, "tshark": tshark} {
		if body != "" {
			if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"+body+"\n"), 0700); err != nil {
				t.Fatal(err)
			}
		}
	}
	return dir
}

func arguments(t *testing.T, dir, name string) []string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, name+".argv"))
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(strings.TrimSuffix(string(data), "\x00"), "\x00")
}

func values(args []string, flag string) []string {
	var out []string
	for i, arg := range args {
		if arg == flag && i+1 < len(args) {
			out = append(out, args[i+1])
		}
	}
	return out
}

func tsharkRow(metadata, session, media, invalid, unknown string) string {
	return strings.Join([]string{strings.ReplaceAll(metadata, "\t", "\b"), session, media, invalid, unknown, "1"}, "\b")
}

func TestCaptureProjectsSDPBeforeSSH(t *testing.T) {
	lab(t, "", `printf '%s\n' "$ROW"
printf '%s\n' 'private tshark warning: ice-pwd:diagnostic-marker' >&2`)
	const sessionSecret = "ice-pwd:session-marker"
	const mediaSecret = "crypto:1 AES_CM_128_HMAC_SHA1_80 inline:media-marker"
	for _, tc := range []struct{ name, session, media, invalid, unknown, want string }{
		{"default", "", "", "", "", "sendrecv"},
		{"explicit", "sendrecv", "rtpmap:0 PCMU/8000|sendrecv|rtcp-mux", "", "", "sendrecv"},
		{"private values", sessionSecret, mediaSecret + "|x-label:inactive|sender-id:1", "", "", "sendrecv"},
		{"sendonly", sessionSecret, mediaSecret + "|sendonly|rtcp-mux", "", "", "restricted"},
		{"recvonly", "", "recvonly", "", "", "restricted"},
		{"inactive", "sendrecv", "rtcp-mux|inactive", "", "", "restricted"},
		{"session", sessionSecret + "|recvonly", "sendrecv", "", "", "restricted"},
		{"malformed direction", "", `\tsendonly `, "", "", "restricted"},
		{"invalid line", "", "", "a sendonly", "", "restricted"},
		{"unknown line", "", "", "", "A=inactive", "restricted"},
		{"extra delimiter", "", mediaSecret + "\bshifted", "", "", ""},
		{"raw control", sessionSecret, mediaSecret + "\tshifted", "", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("ROW", tsharkRow(row, tc.session, tc.media, tc.invalid, tc.unknown))
			cmd := exec.CommandContext(t.Context(), "/bin/sh", "-c", remoteCommand(captureConfig()))
			if _, err := cmd.StdinPipe(); err != nil {
				t.Fatal(err)
			}
			wire, err := cmd.CombinedOutput()
			if err != nil {
				t.Fatal(err)
			}
			want := ""
			if tc.want != "" {
				want = row + "\t" + tc.want + "\n"
			}
			if string(wire) != want {
				t.Errorf("remote output changed metadata, exposed private fields or omitted %q direction", tc.want)
			}
		})
	}
}

func TestCaptureUsesRestrictedSSHAndOnlyScopedMetadata(t *testing.T) {
	dir := lab(t, relay, `printf '%s\000' "$@" > "$LAB/tshark.argv"
printf "Capturing on 'lo'\n" >&2
printf '%s\n' "$ROW"`)
	t.Setenv("ROW", tsharkRow(row, "", "", "", ""))
	var events []string
	err := (Source{}).Run(t.Context(), captureConfig(), func() { events = append(events, "ready") }, func(s string) { events = append(events, s) })
	if err != nil || !slices.Equal(events, []string{"ready", row + "\tsendrecv"}) {
		t.Fatalf("events = %q, err = %v", events, err)
	}
	ssh := arguments(t, dir, "ssh")
	for _, flag := range []string{"-T", "-a", "-x"} {
		if !slices.Contains(ssh, flag) {
			t.Errorf("missing SSH restriction %s", flag)
		}
	}
	for _, option := range []string{"BatchMode=yes", "StrictHostKeyChecking=yes", "ClearAllForwardings=yes", "PreferredAuthentications=publickey"} {
		if !slices.Contains(values(ssh, "-o"), option) {
			t.Errorf("missing SSH restriction %q", option)
		}
	}
	for flag, value := range map[string]string{"-F": "none", "-p": "2243", "-l": "capture", "--": "pbx-lab.example.invalid"} {
		if !slices.Equal(values(ssh, flag), []string{value}) {
			t.Errorf("unexpected SSH %s: %v", flag, values(ssh, flag))
		}
	}
	args := arguments(t, dir, "tshark")
	for _, flag := range []string{"-n", "-l", "-p"} {
		if !slices.Contains(args, flag) {
			t.Errorf("missing tshark %s", flag)
		}
	}
	for flag, want := range map[string][]string{
		"-i": {"lo"}, "-a": {"duration:17"}, "-T": {"fields"},
		"-f": {"host 192.0.2.10 and (udp port 5082 or tcp port 5082 or udp portrange 12000-12099)"},
		"-d": {"udp.port==5082,sip", "tcp.port==5082,sip", "udp.port==12000-12099,rtp"},
		"-E": {"separator=\b", "quote=n", "occurrence=a", "aggregator=|"},
		"-e": strings.Fields("frame.time_epoch ip.src ipv6.src ip.dst ipv6.dst udp.srcport udp.dstport tcp.srcport tcp.dstport sip.Method sip.Status-Code sip.CSeq.method sip.Call-ID sip.CSeq.seq rtp.ssrc rtp.p_type rtp.seq frame.len rtp.timestamp sip.from.tag sip.to.tag sip.Via.branch sdp.version sdp.connection_info.address sdp.media sdp.media.format sdp.mime.type sdp.sample_rate sdp.session_attr sdp.media_attr sdp.invalid sdp.unknown frame.number"),
	} {
		if got := values(args, flag); !slices.Equal(got, want) {
			t.Errorf("tshark %s = %q, want %q", flag, got, want)
		}
	}
}

func TestCaptureStartsFromFirstPacketWithoutBanner(t *testing.T) {
	dir := lab(t, relay, `printf '%s\000' "$@" > "$LAB/tshark.argv"
printf '%s\n' "$ROW"`)
	const packet = "1720000000.125000000\t\t2001:db8::1\t\t2001:db8::2\t12000\t37000\t\t\t\t\t\t\t\t0x12345678\t0\t27\t200\t1300\t\t\t\t\t\t\t\t\t"
	t.Setenv("ROW", tsharkRow(packet, "", "", "", ""))
	cfg := captureConfig()
	cfg.Host, cfg.Address, cfg.Interface = "2001:db8::9", "2001:db8::1", "vlan.120"
	cfg.Duration, cfg.RTPEnd = 10, 12000
	var events []string
	err := (Source{}).Run(t.Context(), cfg, func() { events = append(events, "ready") }, func(s string) { events = append(events, s) })
	if err != nil || !slices.Equal(events, []string{"ready", packet + "\t"}) {
		t.Fatalf("events = %q, err = %v", events, err)
	}
	args := arguments(t, dir, "tshark")
	if !slices.Contains(values(args, "-d"), "udp.port==12000,rtp") ||
		!slices.Contains(values(args, "-f"), "host 2001:db8::1 and (udp port 5082 or tcp port 5082 or udp portrange 12000-12000)") {
		t.Fatalf("incorrect single-port IPv6 scope: %q", args)
	}
}

func TestCaptureDoesNotStartFromLoginOutput(t *testing.T) {
	lab(t, `printf "Capturing on 'other'\n" >&2
printf '%s\n' "$LOGIN"`, "")
	t.Setenv("LOGIN", "2026-12-01: private banner"+strings.Repeat("\t", 28))
	cfg := captureConfig()
	cfg.Host, cfg.Duration = "lab_alias", 600
	var started, recorded bool
	err := (Source{}).Run(t.Context(), cfg, func() { started = true }, func(string) { recorded = true })
	if err == nil || started || recorded {
		t.Fatalf("login output was accepted as a packet: ready=%v, recorded=%v, err=%v", started, recorded, err)
	}
}

func TestCaptureRejectsUnsafeInputBeforeLaunchingSSH(t *testing.T) {
	dir := lab(t, `: > "$LAB/launched"`, "")
	cfg := captureConfig()
	cfg.Interface = "lo;exit"
	err := (Source{}).Run(t.Context(), cfg, func() { t.Error("started") }, func(string) { t.Error("recorded") })
	if _, statErr := os.Stat(filepath.Join(dir, "launched")); err == nil || !os.IsNotExist(statErr) {
		t.Fatalf("unsafe command reached SSH: %v, %v", err, statErr)
	}
}

func TestCaptureSanitizesFailures(t *testing.T) {
	lab(t, `printf '%s\n' "$REPORT" >&2; exit 1`, "")
	for _, tc := range []struct{ report, want string }{
		{"Host key verification failed.", "host key"},
		{"Unable to negotiate: no matching host key type found.", "host key"},
		{"private@lab: Permission denied (publickey).", "authentication"},
		{"sh: 1: tshark: not found", "unavailable"},
		{"tshark: Couldn't run dumpcap: Operation not permitted", "permission"},
		{"unexpected remote output", "failed"},
	} {
		t.Run(tc.want, func(t *testing.T) {
			t.Setenv("REPORT", "private diagnostic: "+tc.report)
			err := (Source{}).Run(t.Context(), captureConfig(), func() { t.Error("premature readiness") }, func(string) { t.Error("leaked a diagnostic") })
			if err == nil || !strings.Contains(strings.ToLower(err.Error()), tc.want) || strings.Contains(err.Error(), "private") {
				t.Fatalf("error = %v, want safe %q diagnosis", err, tc.want)
			}
		})
	}
}

func TestCaptureReportsRemoteFailureAfterReadiness(t *testing.T) {
	lab(t, relay, `printf "Capturing on 'lo'\n" >&2
printf '%s' "$REPORT" >&2
exit 7`)
	for _, tc := range []struct{ report, want string }{
		{"private tshark warning", "failed"},
		{"private dumpcap: Operation not permitted", "permission"},
	} {
		t.Run(tc.want, func(t *testing.T) {
			t.Setenv("REPORT", tc.report)
			var started bool
			err := (Source{}).Run(t.Context(), captureConfig(), func() { started = true }, func(string) { t.Error("unexpected packet") })
			if !started || err == nil || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), "private") {
				t.Fatalf("ready=%v, error=%v", started, err)
			}
		})
	}
}

func TestCaptureStopsIdleRemoteProcess(t *testing.T) {
	for _, mode := range []string{"banner", "packet"} {
		t.Run(mode, func(t *testing.T) {
			dir := lab(t, relay, `exec "$TELEFLOW_TEST_IDLE_TSHARK" -test.run='^TestIdleCaptureProcess$'`)
			t.Setenv("TELEFLOW_TEST_IDLE_TSHARK", os.Args[0])
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			if mode == "packet" {
				t.Setenv("TELEFLOW_TEST_FIRST_PACKET", tsharkRow(row, "", "sendonly", "", ""))
			}
			err := (Source{}).Run(ctx, captureConfig(), func() {
				if mode == "banner" {
					cancel()
				}
			}, func(packet string) {
				if mode != "packet" || packet != row+"\trestricted" {
					t.Error("unexpected packet")
				}
				cancel()
			})
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("stop returned %v", err)
			}
			if _, err := os.Stat(filepath.Join(dir, "terminated")); err != nil {
				t.Fatal("idle remote capture never received a termination signal")
			}
		})
	}
}

func TestIdleCaptureProcess(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_IDLE_TSHARK") != os.Args[0] {
		return
	}
	ctx, stop := signal.NotifyContext(t.Context(), syscall.SIGTERM)
	defer stop()
	if packet := os.Getenv("TELEFLOW_TEST_FIRST_PACKET"); packet != "" {
		fmt.Fprintln(os.Stdout, packet)
	} else {
		fmt.Fprintln(os.Stderr, "Capturing on 'Loopback: lo'")
	}
	select {
	case <-ctx.Done():
		if err := os.WriteFile(filepath.Join(os.Getenv("LAB"), "terminated"), nil, 0600); err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("capture survived loss of SSH input")
	}
}
