package audio

import (
	"bytes"
	"encoding/binary"
	"io"
	"math"
	"os"
	"testing"
)

func TestMP3ConvertsBothChannelsToTelephonyPCM(t *testing.T) {
	for _, tc := range []struct {
		name   string
		frames int
		tones  []float64
	}{
		{"stereo.mp3", 13, []float64{440, 880}},
		{"mono.MP3", 11, []float64{600}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src, err := os.Open("testdata/" + tc.name)
			if err != nil {
				t.Fatal(err)
			}
			defer src.Close()
			pcm, err := NewMP3PCM(src)
			if err != nil {
				t.Fatal(err)
			}
			var samples []float64
			var frame [320]byte
			for {
				n, err := pcm.Read(frame[:])
				if n == 0 && err == io.EOF {
					break
				}
				if err != nil || n != len(frame) {
					t.Fatalf("expected 20ms PCM, got %d bytes, %v", n, err)
				}
				for i := 0; i < n; i += 2 {
					samples = append(samples, float64(int16(binary.LittleEndian.Uint16(frame[i:]))))
				}
			}
			if len(samples) != tc.frames*160 {
				t.Fatalf("wrong 8kHz duration: %d samples, want %d", len(samples), tc.frames*160)
			}
			for _, hz := range tc.tones {
				var cosine, sine float64
				for i, v := range samples[320:1440] {
					phase := 2 * math.Pi * float64(i) * hz / 8000
					cosine += v * math.Cos(phase)
					sine += v * math.Sin(phase)
				}
				if math.Hypot(cosine, sine)/1120 < 1000 {
					t.Errorf("missing %.0f Hz tone", hz)
				}
			}
			for _, v := range samples[len(samples)-100:] {
				if v != 0 {
					t.Fatal("last packet must end in silence rather than stale audio")
				}
			}
		})
	}
}

func TestMP3ReaderStreamsBeforeEndOfFile(t *testing.T) {
	data, err := os.ReadFile("testdata/stereo.mp3")
	if err != nil {
		t.Fatal(err)
	}
	stream := bytes.NewReader(bytes.Repeat(data, 128))
	pcm, err := NewMP3PCM(stream)
	if err != nil {
		t.Fatal(err)
	}
	var small [17]byte
	if n, err := pcm.Read(small[:]); n != len(small) || err != nil {
		t.Fatalf("short read: %d, %v", n, err)
	}
	if stream.Len() == 0 {
		t.Fatal("read the complete file before returning the first frame")
	}
}
