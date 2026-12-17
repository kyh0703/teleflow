package binding

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	goaudio "github.com/go-audio/audio"
	"github.com/go-audio/wav"
)

// createTestWAV creates a minimal WAV file for testing
func createTestWAV(t *testing.T, dir string, name string, sampleRate int, numChans int, bitDepth int) string {
	t.Helper()
	path := filepath.Join(dir, name)
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("failed to create test WAV: %v", err)
	}
	defer f.Close()

	enc := wav.NewEncoder(f, sampleRate, bitDepth, numChans, 1) // audioFormat=1 (PCM)
	// Write a few samples
	buf := &goaudio.IntBuffer{
		Data:           make([]int, sampleRate*numChans), // 1 second of silence
		Format:         &goaudio.Format{SampleRate: sampleRate, NumChannels: numChans},
		SourceBitDepth: bitDepth,
	}
	if err := enc.Write(buf); err != nil {
		t.Fatalf("failed to write WAV data: %v", err)
	}
	if err := enc.Close(); err != nil {
		t.Fatalf("failed to close WAV encoder: %v", err)
	}
	return path
}

func TestValidateWAVFormat_Valid8kHzMono(t *testing.T) {
	dir := t.TempDir()
	path := createTestWAV(t, dir, "valid.wav", 8000, 1, 16)

	result := validateWAVFormat(path)
	if !result.Valid {
		t.Errorf("expected Valid=true, got error: %s", result.Error)
	}
	if result.Details == "" {
		t.Error("expected non-empty Details for valid WAV")
	}
}

func TestValidateWAVFormat_FileNotFound(t *testing.T) {
	result := validateWAVFormat("/nonexistent/path/test.wav")
	if result.Valid {
		t.Error("expected Valid=false for non-existent file")
	}
	if result.Error == "" {
		t.Error("expected non-empty Error")
	}
}

func TestValidateWAVFormat_NotWAV(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "not-wav.wav")
	if err := os.WriteFile(path, []byte("this is not a wav file"), 0644); err != nil {
		t.Fatalf("failed to create non-WAV test file: %v", err)
	}

	result := validateWAVFormat(path)
	if result.Valid {
		t.Error("expected Valid=false for non-WAV file")
	}
}

func TestValidateWAVFormat_RawPCMFileRejected(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "raw.pcm")
	rawPCM := make([]byte, 320) // 20 ms of 8kHz mono 16-bit silence, without a WAV header.
	if err := os.WriteFile(path, rawPCM, 0644); err != nil {
		t.Fatalf("failed to create raw PCM test file: %v", err)
	}

	result := validateWAVFormat(path)
	if result.Valid {
		t.Error("expected Valid=false for raw PCM file")
	}
	if result.Error == "" || !strings.Contains(result.Error, "Not a valid WAV file") {
		t.Errorf("expected error mentioning invalid WAV, got: %s", result.Error)
	}
}

func TestValidateAudioFormat_RawPCMFileAccepted(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "raw.pcm")
	rawPCM := make([]byte, 640) // 40 ms of 8kHz mono 16-bit silence, without a WAV header.
	if err := os.WriteFile(path, rawPCM, 0644); err != nil {
		t.Fatalf("failed to create raw PCM test file: %v", err)
	}

	result := validateAudioFormat(path)
	if !result.Valid {
		t.Fatalf("expected Valid=true for raw PCM file, got error: %s", result.Error)
	}
	if result.Details == "" || !strings.Contains(result.Details, "raw PCM") {
		t.Errorf("expected details mentioning raw PCM, got: %s", result.Details)
	}
}

func TestValidateAudioFormat_RawPCMFileMustAlignToFrameSize(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "raw.pcm")
	rawPCM := make([]byte, 319)
	if err := os.WriteFile(path, rawPCM, 0644); err != nil {
		t.Fatalf("failed to create raw PCM test file: %v", err)
	}

	result := validateAudioFormat(path)
	if result.Valid {
		t.Error("expected Valid=false for unaligned raw PCM file")
	}
	if result.Error == "" || !strings.Contains(result.Error, "multiple of 320 bytes") {
		t.Errorf("expected error mentioning frame alignment, got: %s", result.Error)
	}
}

func TestValidateAudioFormat_MP3(t *testing.T) {
	for _, name := range []string{"stereo.mp3", "mono.MP3"} {
		result := validateAudioFormat(filepath.Join("..", "..", "audio", "testdata", name))
		if !result.Valid || !strings.Contains(result.Details, "MP3") {
			t.Fatalf("%s: %+v", name, result)
		}
	}
	for _, content := range []string{"", "not audio", "ID3\x04\x00\x00\x00\x00\x00\x08metadata", "\xff\xfb\x90\x64"} {
		path := filepath.Join(t.TempDir(), "invalid.mp3")
		if err := os.WriteFile(path, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if result := validateAudioFormat(path); result.Valid || !strings.Contains(result.Error, "MP3") {
			t.Errorf("malformed MP3 accepted or not diagnosed: %+v", result)
		}
	}
}

func TestValidateAudioFormat_UnsupportedExtension(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "audio.aac")
	if err := os.WriteFile(path, []byte("not supported"), 0644); err != nil {
		t.Fatalf("failed to create unsupported test file: %v", err)
	}

	result := validateAudioFormat(path)
	if result.Valid {
		t.Error("expected Valid=false for unsupported audio extension")
	}
	for _, ext := range []string{".wav", ".pcm", ".mp3"} {
		if !strings.Contains(result.Error, ext) {
			t.Errorf("unsupported format error omits %s: %s", ext, result.Error)
		}
	}
}

func TestValidateWAVFormat_Wrong_SampleRate(t *testing.T) {
	dir := t.TempDir()
	path := createTestWAV(t, dir, "44100hz.wav", 44100, 1, 16)

	result := validateWAVFormat(path)
	if result.Valid {
		t.Error("expected Valid=false for 44.1kHz WAV")
	}
	if result.Error == "" || !strings.Contains(result.Error, "8kHz") {
		t.Errorf("expected error mentioning 8kHz, got: %s", result.Error)
	}
}

func TestValidateWAVFormat_Stereo(t *testing.T) {
	dir := t.TempDir()
	path := createTestWAV(t, dir, "stereo.wav", 8000, 2, 16)

	result := validateWAVFormat(path)
	if result.Valid {
		t.Error("expected Valid=false for stereo WAV")
	}
	if result.Error == "" || !strings.Contains(result.Error, "mono") {
		t.Errorf("expected error mentioning mono, got: %s", result.Error)
	}
}

func TestValidateWAVFormat_WrongBitDepth(t *testing.T) {
	dir := t.TempDir()
	path := createTestWAV(t, dir, "8bit.wav", 8000, 1, 8)

	result := validateWAVFormat(path)
	if result.Valid {
		t.Error("expected Valid=false for non-16-bit WAV")
	}
	if result.Error == "" || !strings.Contains(result.Error, "16-bit") {
		t.Errorf("expected error mentioning 16-bit, got: %s", result.Error)
	}
}
