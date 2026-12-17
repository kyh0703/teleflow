package diago

import (
	"context"
	"encoding/binary"
	"fmt"
	"math"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/pion/rtp"
)

func TestPCMUAudioEchoRejectsCorruptOrIncompleteAudio(t *testing.T) {
	a, b, c, d := []byte{0xfe, 0x7e}, []byte{0xfc, 0x7c}, []byte{0xfa, 0x7a}, []byte{0x9c, 0x1c}
	quiet := []byte{0xff, 0xff}
	want := [][]byte{
		{0x08, 0x00, 0xf8, 0xff},
		{0x18, 0x00, 0xe8, 0xff},
		{0x2b, 0x00, 0xd5, 0xff},
		{0x10, 0x27, 0xf0, 0xd8},
	}
	for _, tc := range []struct {
		name string
		got  [][]byte
		pass bool
	}{
		{"all frames", [][]byte{a, b, c, d}, true},
		{"single missing frame", [][]byte{a, c, d}, true},
		{"excess loss", [][]byte{a, d}, false},
		{"no packets", nil, false},
		{"silence", [][]byte{quiet, quiet, quiet, quiet}, false},
		{"substituted audio", [][]byte{a, quiet, c, d}, false},
		{"opposite polarity", [][]byte{a, b, c, {0x1c, 0x9c}}, false},
		{"outside quantization interval", [][]byte{a, b, {0xfb, 0x7a}, d}, false},
		{"repeated packet", [][]byte{a, b, b, d}, false},
		{"out of order", [][]byte{a, c, b, d}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := checkPCMUEcho(want, tc.got, 1); (err == nil) != tc.pass {
				t.Fatalf("echo pass=%t, want %t: %v", err == nil, tc.pass, err)
			}
		})
	}
}

func TestAsteriskEchoReturnsPlayedPCMUAudio(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_ASTERISK_ECHO") != "1" {
		t.Skip("run with task test:asterisk-echo")
	}
	t.Run("udp-rtp", func(t *testing.T) {
		runAsteriskAudioEcho(t, false)
	})
	t.Run("tls-srtp", func(t *testing.T) {
		runAsteriskAudioEcho(t, true)
	})
}

func runAsteriskAudioEcho(t *testing.T, secure bool) {
	t.Helper()
	path, want := writeAsteriskEchoSignal(t, 310)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	ex, events := connectAsteriskEcho(t, ctx, secure)
	m := ex.sessions.dialogMedia("caller", callIDOrDefault(&GraphNode{}))
	if m == nil {
		t.Fatal("no negotiated media after ACK")
	}
	measureAsteriskEcho(t, ctx, m, path, want, secure)
	releaseAsteriskEcho(t, ctx, ex, events, secure)
}

func writeAsteriskEchoSignal(t *testing.T, startHz float64) (string, [][]byte) {
	t.Helper()
	return writeAsteriskEchoSignalFrames(t, startHz, 40)
}

func writeAsteriskEchoSignalFrames(t *testing.T, startHz float64, frameCount int) (string, [][]byte) {
	t.Helper()
	const frameSamples = 160
	pcm := make([]byte, frameSamples*frameCount*2)
	phase := 0.0
	for i := range frameSamples * frameCount {
		phase += 2 * math.Pi * (startHz + float64(i)/16) / 8000
		binary.LittleEndian.PutUint16(pcm[2*i:], uint16(int16(11000*math.Sin(phase))))
	}
	path := filepath.Join(t.TempDir(), "chirp.pcm")
	if err := os.WriteFile(path, pcm, 0600); err != nil {
		t.Fatal(err)
	}
	want := make([][]byte, frameCount)
	for i := range want {
		want[i] = pcm[i*frameSamples*2 : (i+1)*frameSamples*2]
	}
	return path, want
}

func connectAsteriskEcho(t *testing.T, ctx context.Context, secure bool) (*Executor, *TestEventEmitter) {
	t.Helper()
	const caller = "caller"
	dn := "1000"
	if secure {
		dn = "9900"
	}
	ex, events := newAsteriskEchoCaller(t, ctx, dn, secure, "localhost")
	if _, err := ex.im.StartRegistration(ctx, caller, false); err != nil {
		t.Fatalf("REGISTER: %v", err)
	}
	if err := ex.executeMakeCall(ctx, caller, &GraphNode{Number: "600"}); err != nil {
		t.Fatalf("calling Asterisk Echo: %v", err)
	}
	if err := ex.executeConnected(ctx, caller, &GraphNode{}, time.Second); err != nil {
		t.Fatalf("waiting for INVITE/ACK: %v", err)
	}
	return ex, events
}

func playAudioFile(ctx context.Context, m *diago.DialogMedia, path string) (int64, error) {
	source, err := openNodeAudio(ctx, &GraphNode{FilePath: path})
	if err != nil {
		return 0, err
	}
	defer source.Close()
	return source.play(ctx, m)
}

func measureAsteriskEcho(t *testing.T, ctx context.Context, m *diago.DialogMedia, path string, want [][]byte, secure bool) int {
	t.Helper()
	const maxMissing = 2
	frameCount, frameSamples := len(want), len(want[0])/2
	session := m.RTPSession()
	if _, err := playAudioFile(ctx, m, path); err != nil {
		t.Fatal(err)
	}
	if err := session.Sess.StopRTP(1, 350*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	if secure {
		requireEncryptedAsteriskEcho(t, session.Sess, want, frameSamples)
	}
	got := make([][]byte, 0, frameCount)
	for len(got) <= frameCount {
		var buf [1500]byte
		var packet rtp.Packet
		n, err := session.ReadRTP(buf[:], &packet)
		if timeout, ok := err.(net.Error); ok && timeout.Timeout() {
			break
		}
		if err != nil {
			t.Fatalf("reading returned RTP: %v", err)
		}
		if n == 0 {
			continue
		}
		if packet.PayloadType != 0 || len(packet.Payload) != frameSamples {
			t.Fatalf("expected %d PCMU samples, got %d bytes with payload type %d", frameSamples, len(packet.Payload), packet.PayloadType)
		}
		got = append(got, packet.Payload)
	}
	if err := checkPCMUEcho(want, got, maxMissing); err != nil {
		t.Fatal(err)
	}
	t.Logf("%d/%d echoed PCMU frames match the played signal", len(got), len(want))
	return len(got)
}

func releaseAsteriskEcho(t *testing.T, ctx context.Context, ex *Executor, events *TestEventEmitter, secure bool) {
	t.Helper()
	const caller = "caller"
	if err := ex.executeRelease(ctx, caller, &GraphNode{}); err != nil {
		t.Fatalf("BYE: %v", err)
	}
	for _, want := range []struct {
		method, direction string
		code              int
	}{{"REGISTER", "received", 200}, {"INVITE", "sent", 0}, {"INVITE", "received", 200}, {"ACK", "sent", 0}, {"BYE", "received", 200}} {
		found := false
		for _, event := range events.GetEventsByName(EventActionLog) {
			if event.Data["source"] != "sip" {
				continue
			}
			msg, _ := event.Data["sipMessage"].(map[string]any)
			if msg["method"] == want.method && msg["direction"] == want.direction &&
				(want.code == 0 && msg["messageType"] == "request" || msg["responseCode"] == want.code) {
				if secure {
					requireAsteriskTLSTrace(t, msg, want.method == "INVITE")
				}
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("missing wire %s %s %d", want.direction, want.method, want.code)
		}
	}
	t.Log("REGISTER 200, INVITE 200/ACK, BYE 200")
}

func checkPCMUEcho(originalPCM, echoed [][]byte, maxMissing int) error {
	if len(echoed) < len(originalPCM)-maxMissing || len(echoed) > len(originalPCM) {
		return fmt.Errorf("echo received %d/%d frames (maximum missing: %d)", len(echoed), len(originalPCM), maxMissing)
	}
	next := 0
	remainingLoss := len(originalPCM) - len(echoed)
	for i, frame := range echoed {
		skipped := 0
		for skipped <= remainingLoss && !pcmuFrameMatchesPCM(frame, originalPCM[next+skipped]) {
			skipped++
		}
		if skipped > remainingLoss {
			return fmt.Errorf("echo frame %d does not match the played PCMU audio (expected frame %d)", i+1, next+1)
		}
		next += skipped + 1
		remainingLoss -= skipped
	}
	return nil
}

func pcmuFrameMatchesPCM(frame, pcm []byte) bool {
	if len(pcm) != 2*len(frame) {
		return false
	}
	for i, code := range frame {
		bits := ^code
		segment := (bits >> 4) & 7
		sample := ((int(bits&15)*8 + 132) << segment) - 132
		if bits&0x80 != 0 {
			sample = -sample
		}
		delta := int(int16(binary.LittleEndian.Uint16(pcm[2*i:]))) - sample
		halfStep := 4 << segment
		if delta < -halfStep || delta > halfStep {
			return false
		}
	}
	return true
}
