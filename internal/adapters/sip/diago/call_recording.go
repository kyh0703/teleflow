package diago

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/audio"
	"github.com/emiago/diago/media"

	"teleflow/internal/config"
)

const (
	recordingRate   = 8000
	recordingWindow = recordingRate
	recordingTick   = time.Second / recordingRate
)

type callRecording struct {
	file *os.File
	stop func() error
	pcm  recordingPCM
}

func startCallRecording(m *diago.DialogMedia) (*callRecording, error) {
	var session *media.RTPSession
	if m != nil {
		session = m.RTPSession()
	}
	if session == nil {
		return nil, errors.New("recording requires an established RTP session")
	}
	root, err := config.WorkspaceDir()
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(root, "recordings")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	if info, err := os.Lstat(dir); err != nil {
		return nil, err
	} else if !info.IsDir() {
		return nil, errors.New("invalid workspace recordings directory")
	}
	file, err := os.CreateTemp(dir, "call-*.wav")
	if err != nil {
		return nil, err
	}
	r := &callRecording{file: file}
	r.pcm.started, r.pcm.wav = time.Now(), audio.NewWavWriter(file)
	r.stop, err = session.CaptureG711(r.pcm.write)
	if err != nil {
		return nil, errors.Join(err, file.Close(), os.Remove(file.Name()))
	}
	return r, nil
}

func (r *callRecording) finish() (string, error) {
	end := time.Now()
	err := r.stop()
	if err == nil && r.pcm.end > 0 {
		err = r.pcm.finish(end)
	}
	err = errors.Join(err, r.file.Close())
	if err != nil || r.pcm.end == 0 {
		return "", errors.Join(err, os.Remove(r.file.Name()))
	}
	return r.file.Name(), nil
}

type recordingClock struct {
	ssrc, nextTimestamp uint32
	nextSample          int64
}

func (c *recordingClock) position(frame media.G711Frame, arrival int64) int64 {
	pos := max(arrival, c.nextSample)
	if c.nextSample != 0 && c.ssrc == frame.SSRC {
		const jitter = recordingRate / 10
		projected := c.nextSample + int64(int32(frame.Timestamp-c.nextTimestamp))
		if projected >= arrival-jitter && projected <= arrival+jitter {
			if projected < c.nextSample {
				return projected
			}
			pos = projected
		}
	}
	c.ssrc = frame.SSRC
	c.nextTimestamp = frame.Timestamp + uint32(len(frame.Payload))
	c.nextSample = pos + int64(len(frame.Payload))
	return pos
}

type recordingPCM struct {
	started time.Time
	wav     *audio.WavWriter
	clocks  [2]recordingClock
	cursor  int64
	end     int64
	stereo  [recordingWindow * 4]byte
	mono    []byte
}

func (p *recordingPCM) write(frame media.G711Frame) error {
	channel := 0
	if frame.Sent {
		channel = 1
	}
	pos := p.clocks[channel].position(frame, int64(frame.At.Sub(p.started)/recordingTick))
	if pos < p.cursor {
		return nil
	}
	decode := audio.DecodeUlawTo
	if frame.ALaw {
		decode = audio.DecodeAlawTo
	}
	if n := len(frame.Payload) * 2; n > len(p.mono) {
		p.mono = make([]byte, n)
	}
	n, err := decode(p.mono, frame.Payload)
	if err != nil {
		return err
	}
	for i := 0; i < n; i += 2 {
		if pos >= p.cursor+recordingWindow {
			if err := p.flush(pos - recordingWindow/2); err != nil {
				return err
			}
		}
		index := 4*int(pos%recordingWindow) + 2*channel
		p.stereo[index], p.stereo[index+1] = p.mono[i], p.mono[i+1]
		pos++
	}
	p.end = max(p.end, pos)
	return nil
}

func (p *recordingPCM) flush(until int64) error {
	if until > (math.MaxUint32-36)/4 {
		return errors.New("recording exceeds the WAV file size limit")
	}
	for p.cursor < until {
		start := p.cursor % recordingWindow
		n := min(until-p.cursor, recordingWindow-start)
		pcm := p.stereo[4*start : 4*(start+n)]
		if _, err := p.wav.Write(pcm); err != nil {
			return err
		}
		clear(pcm)
		p.cursor += n
	}
	return nil
}

func (p *recordingPCM) finish(at time.Time) error {
	if err := p.flush(max(p.end, int64(at.Sub(p.started)/recordingTick))); err != nil {
		return err
	}
	return p.wav.Close()
}
