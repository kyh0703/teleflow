package diago

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/emiago/diago/audio"
	"github.com/emiago/diago/media"
)

func readRecordingPCM(t *testing.T, path string) []byte {
	t.Helper()
	wav, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	le := binary.LittleEndian
	if len(wav) < 44 || string(wav[:4]) != "RIFF" || int(le.Uint32(wav[4:])) != len(wav)-8 ||
		string(wav[8:16]) != "WAVEfmt " || le.Uint16(wav[20:]) != 1 || le.Uint16(wav[22:]) != 2 ||
		le.Uint32(wav[24:]) != 8000 || le.Uint16(wav[34:]) != 16 || string(wav[36:40]) != "data" ||
		int(le.Uint32(wav[40:])) != len(wav)-44 || (len(wav)-44)%4 != 0 {
		t.Fatalf("invalid stereo 8 kHz PCM WAV: %x", wav[:min(len(wav), 44)])
	}
	return wav[44:]
}

func TestCallRecordingStereoDuringPlayAudioLoop(t *testing.T) {
	requireUDPNetworking(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	root, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "teleflow", "recordings")
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, _ := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	m := ex.sessions.dialogMedia("receiver", "primary")
	empty, err := startCallRecording(m)
	if err != nil {
		t.Fatal(err)
	}
	if path, err := empty.finish(); err != nil || path != "" {
		t.Fatalf("empty call: %q, %v", path, err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
		t.Fatalf("empty capture left files: %v, %v", files, err)
	}
	rec, err := startCallRecording(m)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if rec != nil {
			_, _ = rec.finish()
		}
	}()
	node := &GraphNode{CallID: "primary", FilePath: playbackTestFile(t, "out.pcm", bytes.Repeat([]byte{0xff, 0x7f}, 160)),
		Data: map[string]any{"playbackMode": "until_bye"}}
	play, stop := context.WithCancel(ctx)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- ex.executePlayAudio(play, "receiver", node) }()
	peer := ex.sessions.dialogMedia("caller", "primary").MediaSession()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for seq := uint16(1); ; seq++ {
		select {
		case err := <-done:
			t.Fatalf("playback stopped during capture: %v", err)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-ticker.C:
		}
		sent, received, _, _, _ := m.RTPSession().RTPActivity()
		if sent >= 5 && received >= 4 {
			break
		}
		packet := earlyMediaTestPacket(0, seq, 0)
		packet.Payload = make([]byte, 160)
		if err := peer.WriteRTP(&packet); err != nil {
			t.Fatal(err)
		}
	}
	stop()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("stopping playback: %v", err)
	}
	if err := ex.executeRelease(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	path, err := rec.finish()
	rec = nil
	if err != nil || !filepath.IsAbs(path) || filepath.Dir(path) != dir || filepath.Ext(path) != ".wav" {
		t.Fatalf("recording path %q: %v", path, err)
	}
	if runtime.GOOS != "windows" {
		for _, name := range []string{dir, path} {
			info, err := os.Stat(name)
			if err != nil || info.Mode().Perm()&0o077 != 0 {
				t.Fatalf("recording is not private: %v, %v", info, err)
			}
		}
	}
	pcm := readRecordingPCM(t, path)
	var overlap int
	for i := 0; i < len(pcm); i += 4 {
		left := int16(binary.LittleEndian.Uint16(pcm[i:]))
		right := int16(binary.LittleEndian.Uint16(pcm[i+2:]))
		if left == -32124 && right == 32124 {
			overlap++
		}
	}
	if overlap < 320 {
		t.Fatalf("only %d simultaneous RX/TX samples in %d frames", overlap, len(pcm)/4)
	}
}

func TestCallRecordingAlignsG711ClocksAndSilence(t *testing.T) {
	file, err := os.CreateTemp(t.TempDir(), "*.wav")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	start := time.Unix(1000, 0)
	track := recordingPCM{started: start, wav: audio.NewWavWriter(file)}
	for _, frame := range []media.G711Frame{
		{At: start, SSRC: 1, Timestamp: 0xffffff60, Payload: []byte{0x80}},
		{At: start.Add(10 * time.Millisecond), Sent: true, SSRC: 2, Timestamp: 9000, ALaw: true, Payload: []byte{0xaa}},
		{At: start.Add(22 * time.Millisecond), SSRC: 1, Timestamp: 0, Payload: []byte{0x00}},
		{At: start.Add(29 * time.Millisecond), Sent: true, SSRC: 2, Timestamp: 9160, ALaw: true, Payload: []byte{0x2a}},
		{At: start.Add(61 * time.Millisecond), SSRC: 1, Timestamp: 320, Payload: []byte{0x80}},
		{At: start.Add(2 * time.Second), SSRC: 1, Timestamp: 480, ALaw: true, Payload: []byte{0xaa}},
		{At: start.Add(2020 * time.Millisecond), Sent: true, SSRC: 3, Timestamp: 3000000000, Payload: []byte{0x00}},
	} {
		if err := track.write(frame); err != nil {
			t.Fatal(err)
		}
	}
	if err := track.finish(start.Add(2100 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	pcm := readRecordingPCM(t, file.Name())
	if len(pcm) != 16800*4 {
		t.Fatalf("got %d frames for 2.1 seconds", len(pcm)/4)
	}
	want := map[int][2]int16{0: {32124, 0}, 80: {0, 32256}, 160: {-32124, 0}, 240: {0, -32256},
		480: {32124, 0}, 16000: {32256, 0}, 16160: {0, -32124}}
	for i := 0; i < len(pcm); i += 4 {
		got := [2]int16{int16(binary.LittleEndian.Uint16(pcm[i:])), int16(binary.LittleEndian.Uint16(pcm[i+2:]))}
		if got != want[i/4] {
			t.Fatalf("sample %d: RX/TX = %v, want %v", i/4, got, want[i/4])
		}
	}
}
