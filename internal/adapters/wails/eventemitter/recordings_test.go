package eventemitter

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

func recordingFile(t *testing.T, pcm []byte) (string, []byte) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	root, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "teleflow", "recordings")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "call-12345.wav")
	wav := binary.LittleEndian.AppendUint32([]byte("RIFF"), uint32(len(pcm)+36))
	wav = append(wav, "WAVEfmt \x10\x00\x00\x00\x01\x00\x02\x00\x40\x1f\x00\x00\x00\x7d\x00\x00\x04\x00\x10\x00data"...)
	wav = binary.LittleEndian.AppendUint32(wav, uint32(len(pcm)))
	wav = append(wav, pcm...)
	if err := os.WriteFile(path, wav, 0o600); err != nil {
		t.Fatal(err)
	}
	return path, wav
}

func requestRecording(t *testing.T, r *Recordings, method, target, byteRange string, status int) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	if byteRange != "" {
		req.Header.Set("Range", byteRange)
	}
	w := httptest.NewRecorder()
	r.Assets(http.NotFoundHandler()).ServeHTTP(w, req)
	if w.Code != status {
		t.Fatalf("%s %s %s: got %d, want %d", method, target, byteRange, w.Code, status)
	}
	if h := w.Result().Header; h.Get("Cache-Control") != "no-store" || h.Get("Cross-Origin-Resource-Policy") != "same-origin" {
		t.Fatalf("missing privacy headers: %v", h)
	}
	return w
}

func TestRecordingChannelsAndRanges(t *testing.T) {
	path, wav := recordingFile(t, []byte{0, 128, 0, 64, 1, 2, 3, 4, 255, 127, 0, 224})
	var r Recordings
	url := r.Publish(path)
	if !strings.HasPrefix(url, "/call-audio/") || !strings.HasSuffix(url, ".wav") || strings.Contains(url, filepath.Base(path)) {
		t.Fatalf("not an opaque recording URL: %q", url)
	}
	stereo := requestRecording(t, &r, "GET", url, "", 200)
	if !bytes.Equal(stereo.Body.Bytes(), wav) || stereo.Header().Get("Content-Disposition") != "" {
		t.Fatalf("stereo playback changed: %x %v", stereo.Body.Bytes(), stereo.Header())
	}
	if w := requestRecording(t, &r, "GET", url, "bytes=8-11", 206); w.Body.String() != "WAVE" {
		t.Fatalf("stereo range: %x", w.Body.Bytes())
	}
	for _, tc := range []struct {
		channel string
		pcm     []byte
	}{
		{"rx", []byte{0, 128, 1, 2, 255, 127}},
		{"tx", []byte{0, 64, 3, 4, 0, 224}},
	} {
		t.Run(tc.channel, func(t *testing.T) {
			target := url + "?channel=" + tc.channel
			want := append([]byte("RIFF\x2a\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00\x80\x3e\x00\x00\x02\x00\x10\x00data\x06\x00\x00\x00"), tc.pcm...)
			full := requestRecording(t, &r, "GET", target+"&download=1", "", 200)
			if !bytes.Equal(full.Body.Bytes(), want) || full.Header().Get("Content-Type") != "audio/wav" {
				t.Fatalf("mono WAV: %x %v", full.Body.Bytes(), full.Header())
			}
			if disp := full.Header().Get("Content-Disposition"); !strings.HasPrefix(disp, "attachment;") || !strings.Contains(disp, ".wav") || strings.Contains(disp, "12345") {
				t.Fatalf("unsafe download filename: %q", disp)
			}
			head := requestRecording(t, &r, "HEAD", target, "", 200)
			if head.Body.Len() != 0 || head.Header().Get("Content-Length") != "50" {
				t.Fatalf("mono HEAD: %v, %x", head.Header(), head.Body.Bytes())
			}
			for span, part := range map[string][]byte{"42-46": want[42:47], "45-48": want[45:49], "-1": want[49:]} {
				w := requestRecording(t, &r, "GET", target, "bytes="+span, 206)
				if !bytes.Equal(w.Body.Bytes(), part) || !strings.HasSuffix(w.Header().Get("Content-Range"), "/50") {
					t.Fatalf("range %s: %v %x, want %x", span, w.Header(), w.Body.Bytes(), part)
				}
			}
			requestRecording(t, &r, "GET", target, "bytes=50-", 416)
		})
	}
}

func TestRecordingPeaks(t *testing.T) {
	path, _ := recordingFile(t, []byte{0, 128, 0, 64, 0, 0, 0, 224, 0, 16, 0, 0})
	var r Recordings
	w := requestRecording(t, &r, "GET", r.Publish(path)+"?peaks=1", "", 200)
	var got struct {
		RX, TX   []float64
		Duration float64
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") || got.Duration != 3.0/8000 ||
		!slices.Equal(got.RX, []float64{1, 0, 0.125}) || !slices.Equal(got.TX, []float64{0.5, 0.25, 0}) {
		t.Fatalf("peaks: %s", w.Body.String())
	}
}

func TestRecordingLongChannelAndPeaks(t *testing.T) {
	pcm := bytes.Repeat([]byte{2, 1, 0, 0}, 32769)
	pcm[len(pcm)-1] = 128
	path, _ := recordingFile(t, pcm)
	var r Recordings
	url := r.Publish(path)
	w := requestRecording(t, &r, "GET", url+"?channel=rx", "bytes=45-", 206)
	if !bytes.Equal(w.Body.Bytes(), bytes.Repeat([]byte{2, 1}, 32769)[1:]) {
		t.Fatalf("corrupt unaligned channel stream (%d bytes)", w.Body.Len())
	}
	w = requestRecording(t, &r, "GET", url+"?peaks=1", "", 200)
	var peaks struct{ RX, TX []float64 }
	if err := json.Unmarshal(w.Body.Bytes(), &peaks); err != nil {
		t.Fatal(err)
	}
	if len(peaks.TX) == 0 || len(peaks.TX) > 2048 || len(peaks.RX) != len(peaks.TX) || peaks.TX[len(peaks.TX)-1] != 1 || peaks.TX[0] != 0 {
		t.Fatalf("lost last sample or unbounded peaks: %d RX, %d TX", len(peaks.RX), len(peaks.TX))
	}
}

func TestRecordingRestrictedAccess(t *testing.T) {
	path, wav := recordingFile(t, []byte{1, 2, 3, 4})
	var r Recordings
	url := r.Publish(path)
	if again := r.Publish(path); again != url {
		t.Errorf("changed URL for same file: %q vs %q", url, again)
	}
	requestRecording(t, &r, "POST", url, "", 404)
	for _, target := range []string{"/call-audio/call-12345.wav", "/call-audio/../call-12345.wav", url + "/%2e%2e/private.wav", "/call-audio/%2Fetc%2Fpasswd"} {
		requestRecording(t, &r, "GET", target, "", 404)
	}
	for _, q := range []string{"?channel=../../x", "?channel=rx&channel=tx", "?download=1&filename=private.wav"} {
		requestRecording(t, &r, "GET", url+q, "", 400)
	}
	for _, name := range []string{filepath.Join(t.TempDir(), "call-12345.wav"), filepath.Join(filepath.Dir(path), "call-secret.wav")} {
		if err := os.WriteFile(name, wav, 0o600); err != nil {
			t.Fatal(err)
		}
		if got := r.Publish(name); got != "" {
			t.Errorf("published forbidden path %s: %q", name, got)
		}
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	requestRecording(t, &r, "GET", url, "", 404)
	if got := r.Publish(path); got != "" {
		t.Errorf("published missing file: %q", got)
	}
	if err := os.WriteFile(path, wav[:45], 0o600); err != nil {
		t.Fatal(err)
	}
	requestRecording(t, &r, "GET", url+"?peaks=1", "", 404)
}

func TestRecordingExportAndRevocation(t *testing.T) {
	path, wav := recordingFile(t, []byte{1, 2, 3, 4})
	var r Recordings
	url := r.Publish(path)
	var out bytes.Buffer
	if err := r.WriteWAV(url, "stereo", &out); err != nil || !bytes.Equal(out.Bytes(), wav) {
		t.Fatalf("stereo export: %x, %v", out.Bytes(), err)
	}
	out.Reset()
	if err := r.WriteWAV(url, "tx", &out); err != nil || out.Len() != 46 || !bytes.Equal(out.Bytes()[44:], []byte{3, 4}) {
		t.Fatalf("TX export: %x, %v", out.Bytes(), err)
	}
	if err := r.WriteWAV(path, "rx", io.Discard); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("raw path export: %v", err)
	}
	if err := r.WriteWAV(url, "unknown", io.Discard); !errors.Is(err, os.ErrInvalid) {
		t.Fatalf("invalid channel: %v", err)
	}
	r.Revoke(path)
	requestRecording(t, &r, "GET", url, "", 404)
	if err := r.WriteWAV(url, "tx", io.Discard); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("revoked URL export: %v", err)
	}
	fresh := r.Publish(path)
	if fresh == url {
		t.Fatal("revoked URL was reused")
	}
	requestRecording(t, &r, "GET", fresh, "", 200)
	r.Reset()
	requestRecording(t, &r, "GET", fresh, "", 404)
	requestRecording(t, &r, "GET", r.Publish(path), "", 200)
}

func TestRecordingConcurrentPublish(t *testing.T) {
	path, wav := recordingFile(t, []byte{1, 2, 3, 4})
	var r Recordings
	urls := make([]string, 8)
	var wg sync.WaitGroup
	for i := range urls {
		wg.Go(func() {
			urls[i] = r.Publish(path)
			var out bytes.Buffer
			if err := r.WriteWAV(urls[i], "stereo", &out); err != nil || !bytes.Equal(out.Bytes(), wav) {
				t.Errorf("concurrent playback: %x, %v", out.Bytes(), err)
			}
		})
	}
	wg.Wait()
	for _, url := range urls {
		if url != urls[0] {
			t.Fatalf("multiple active URLs for one file: %q", urls)
		}
	}
	r.Revoke(path)
	for _, url := range urls {
		requestRecording(t, &r, "GET", url, "", 404)
	}
}

func TestRecordingStreamErrors(t *testing.T) {
	path, wav := recordingFile(t, []byte{1, 2, 3, 4})
	var r Recordings
	url := r.Publish(path)
	out, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	if err := r.WriteWAV(url, "rx", out); err == nil {
		t.Fatal("export to read-only file reported success")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := readPeaks(ctx, out, int64(len(wav))); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled waveform request: %v", err)
	}
}

func TestRecordingRejectsMalformedWAV(t *testing.T) {
	path, wav := recordingFile(t, []byte{1, 2, 3, 4})
	var r Recordings
	for _, offset := range []int{0, 4, 20, 22, 24, 28, 32, 34, 36, 40} {
		bad := bytes.Clone(wav)
		bad[offset]++
		if err := os.WriteFile(path, bad, 0o600); err != nil {
			t.Fatal(err)
		}
		if url := r.Publish(path); url != "" {
			t.Errorf("published malformed header at offset %d: %s", offset, url)
		}
	}
}

func TestRecordingRejectsSymlinkReplacement(t *testing.T) {
	path, wav := recordingFile(t, []byte{1, 2, 3, 4})
	var r Recordings
	url := r.Publish(path)
	other := filepath.Join(t.TempDir(), "call-12345.wav")
	if err := os.WriteFile(other, wav, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, path); err != nil {
		t.Skipf("symlinks not available: %v", err)
	}
	requestRecording(t, &r, "GET", url, "", 404)
	if got := r.Publish(path); got != "" {
		t.Errorf("published symlink: %q", got)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Dir(path)); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Dir(other), filepath.Dir(path)); err != nil {
		t.Fatal(err)
	}
	if got := r.Publish(path); got != "" {
		t.Errorf("published symlinked directory: %q", got)
	}
}
