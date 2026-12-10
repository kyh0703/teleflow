package diago

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"runtime"
	"strings"
	"sync"
	"time"
	"weak"

	"github.com/emiago/diago"
	"github.com/emiago/diago/audio"
	"github.com/emiago/diago/media"
	"github.com/pion/rtp"
)

const (
	inbandDTMFKeys           = "123A456B789C*0#D"
	inbandDTMFSampleRate     = 8000
	inbandDTMFTone           = 80 * time.Millisecond
	inbandDTMFMinimumGap     = 40 * time.Millisecond
	inbandDTMFGapSamples     = int32(inbandDTMFMinimumGap * inbandDTMFSampleRate / time.Second)
	inbandDTMFWindowSamples  = 160
	inbandDTMFHopSamples     = 40
	inbandDTMFStableWindows  = 4
	inbandDTMFReleaseWindows = 4
)

var inbandDTMFFrequencies = [...]float64{697, 770, 852, 941, 1209, 1336, 1477, 1633}

type inbandG711Format uint8

const (
	inbandG711Unsupported inbandG711Format = iota
	inbandG711PCMU
	inbandG711PCMA
)

func inbandG711(codec media.Codec) inbandG711Format {
	if codec.SampleRate == inbandDTMFSampleRate && codec.NumChannels == 1 {
		switch {
		case strings.EqualFold(codec.Name, "PCMU"):
			return inbandG711PCMU
		case strings.EqualFold(codec.Name, "PCMA"):
			return inbandG711PCMA
		}
	}
	return inbandG711Unsupported
}

func sendInbandDTMF(ctx context.Context, m *diago.DialogMedia, digits string, interval time.Duration) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if m == nil || m.MediaSession() == nil {
		return errors.New("in-band DTMF requires established media")
	}
	var props diago.MediaProps
	writer, err := m.AudioWriter(diago.WithAudioWriterMediaProps(&props))
	if err != nil {
		return fmt.Errorf("get in-band DTMF audio writer: %w", err)
	}
	encode := audio.EncodeUlawTo
	silenceByte := byte(0xff)
	switch inbandG711(props.Codec) {
	case inbandG711PCMA:
		encode = audio.EncodeAlawTo
		silenceByte = 0xd5
	case inbandG711Unsupported:
		return fmt.Errorf("in-band DTMF requires G.711 PCMU or PCMA, negotiated %s", props.Codec.Name)
	}

	frameSamples := props.Codec.SamplesPCM(8)
	frameDuration := props.Codec.SampleDur
	frames := func(duration time.Duration) int {
		return int((duration-1)/frameDuration) + 1
	}
	toneFrames := frames(inbandDTMFTone)
	gapFrames := frames(max(interval, inbandDTMFMinimumGap))
	releaseFrames := frames(inbandDTMFMinimumGap)
	buf := make([]byte, 4*frameSamples)
	pcm, payload, silence := buf[:2*frameSamples], buf[2*frameSamples:3*frameSamples], buf[3*frameSamples:]
	for i := range silence {
		silence[i] = silenceByte
	}
	write := func(payload []byte) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, err := writer.Write(payload)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return err
		}
		if n != len(payload) {
			return io.ErrShortWrite
		}
		return nil
	}
	for i := range len(digits) {
		key := strings.IndexByte(inbandDTMFKeys, digits[i])
		low := 2 * math.Pi * inbandDTMFFrequencies[key/4] / inbandDTMFSampleRate
		high := 2 * math.Pi * inbandDTMFFrequencies[4+key%4] / inbandDTMFSampleRate
		for frame := range toneFrames {
			for j := range frameSamples {
				sample := float64(frame*frameSamples + j)
				x := int16(6000 * (math.Sin(low*sample) + math.Sin(high*sample)))
				binary.LittleEndian.PutUint16(pcm[2*j:], uint16(x))
			}
			if _, err := encode(payload, pcm); err != nil {
				return fmt.Errorf("encode in-band DTMF %c: %w", digits[i], err)
			}
			if err := write(payload); err != nil {
				return fmt.Errorf("send in-band DTMF %c: %w", digits[i], err)
			}
		}
		gap := gapFrames
		if i == len(digits)-1 {
			gap = releaseFrames
		}
		for range gap {
			if err := write(silence); err != nil {
				return fmt.Errorf("send in-band DTMF release: %w", err)
			}
		}
	}
	return ctx.Err()
}

var inbandDTMFReceivers sync.Map

func receiveInbandDTMF(ctx context.Context, dialog diago.DialogSession, m *diago.DialogMedia, expected string) (rune, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if dialog == nil || m == nil {
		return 0, errors.New("in-band DTMF requires established media")
	}
	session := m.RTPSession()
	if session == nil {
		return 0, errors.New("in-band DTMF requires established media")
	}
	if err := dialog.Context().Err(); err != nil {
		return 0, err
	}
	key := weak.Make(m)
	value, found := inbandDTMFReceivers.Load(key)
	if !found {
		var loaded bool
		value, loaded = inbandDTMFReceivers.LoadOrStore(key, new(inbandDTMFReceiver))
		if !loaded {
			cleanup := runtime.AddCleanup(m, inbandDTMFReceivers.Delete, any(key))
			m.OnClose(func() error {
				inbandDTMFReceivers.Delete(key)
				cleanup.Stop()
				return nil
			})
		}
	}
	receiver := value.(*inbandDTMFReceiver)
	if !receiver.mu.TryLock() {
		return 0, errors.New("in-band DTMF receive already active on dialog")
	}
	defer receiver.mu.Unlock()
	return receiver.receive(ctx, session, expected)
}

type inbandDTMFReceiver struct {
	mu      sync.Mutex
	session *media.RTPSession
	formats [128]inbandG711Format
	stream  inbandDTMFStream
}

func (r *inbandDTMFReceiver) receive(ctx context.Context, session *media.RTPSession, expected string) (rune, error) {
	if r.session != session {
		codecs := session.Sess.CommonCodecs()
		if len(codecs) == 0 {
			codecs = session.Sess.Codecs
		}
		var formats [128]inbandG711Format
		supported := false
		for _, codec := range codecs {
			if pt, format := int(codec.PayloadTypeRecv()), inbandG711(codec); pt < len(formats) && format != inbandG711Unsupported {
				formats[pt] = format
				supported = true
			}
		}
		if !supported {
			return 0, errors.New("in-band DTMF requires negotiated G.711 PCMU or PCMA")
		}
		r.session = session
		r.formats = formats
		wire := r.stream.wire
		if wire == nil {
			wire = make([]byte, media.RTPBufSize)
		}
		r.stream = inbandDTMFStream{wire: wire}
	}
	defer interruptDTMFRTPRead(ctx, session.Sess)()

	var packet rtp.Packet
	s := &r.stream
	for ctx.Err() == nil {
		if len(s.pending) > 0 {
			if digit := s.detect(); digit != 0 && (expected == "" || len(expected) == 1 && byte(digit) == expected[0]) {
				return digit, nil
			}
			continue
		}
		n, err := session.ReadRTP(s.wire[:], &packet)
		if err != nil {
			if ctx.Err() != nil {
				return 0, ctx.Err()
			}
			return 0, fmt.Errorf("read in-band DTMF RTP: %w", err)
		}
		if n != 0 && packet.Version == 2 {
			if format := r.formats[packet.PayloadType]; format != inbandG711Unsupported {
				s.accept(&packet, format)
			}
		}
	}
	return 0, ctx.Err()
}

type inbandDTMFStream struct {
	wire          []byte
	pending       []byte
	format        inbandG711Format
	ssrc          uint32
	nextTimestamp uint32
	seen          bool
	pcm           [inbandDTMFWindowSamples * 2]byte
	used          int
	candidate     rune
	stable        int
	active        rune
	release       int
}

func (s *inbandDTMFStream) accept(packet *rtp.Packet, format inbandG711Format) {
	if !s.seen || s.ssrc != packet.SSRC {
		s.seen, s.ssrc = true, packet.SSRC
		s.used, s.candidate, s.stable = 0, 0, 0
		s.active, s.release = 0, 0
	} else {
		gap := int32(packet.Timestamp - s.nextTimestamp)
		if gap < 0 {
			return
		}
		if gap > 0 {
			s.used, s.candidate, s.stable = 0, 0, 0
			s.release = 0
			if gap >= inbandDTMFGapSamples {
				s.active = 0
			}
		}
	}
	s.nextTimestamp = packet.Timestamp + uint32(len(packet.Payload))
	s.format = format
	s.pending = packet.Payload
}

func (s *inbandDTMFStream) detect() rune {
	decode := audio.DecodeUlawTo
	if s.format == inbandG711PCMA {
		decode = audio.DecodeAlawTo
	}
	for len(s.pending) > 0 {
		n := min(len(s.pending), (len(s.pcm)-s.used)/2)
		_, _ = decode(s.pcm[s.used:s.used+2*n], s.pending[:n])
		s.used += 2 * n
		s.pending = s.pending[n:]
		if s.used < len(s.pcm) {
			break
		}
		digit := detectInbandDTMF(s.pcm[:])
		s.used = copy(s.pcm[:], s.pcm[2*inbandDTMFHopSamples:])
		if digit == 0 {
			s.candidate, s.stable = 0, 0
			if s.active != 0 {
				s.release++
				if s.release == inbandDTMFReleaseWindows {
					s.active = 0
				}
			}
			continue
		}
		s.release = 0
		if s.active != 0 {
			continue
		}
		if s.candidate != digit {
			s.candidate, s.stable = digit, 0
		}
		s.stable++
		if s.stable == inbandDTMFStableWindows {
			s.active = digit
			return digit
		}
	}
	return 0
}

var inbandDTMFCoefficients = func() [8][3]float64 {
	var coeff [8][3]float64
	for i, frequency := range inbandDTMFFrequencies {
		for j, scale := range [...]float64{0.985, 1, 1.015} {
			coeff[i][j] = 2 * math.Cos(2*math.Pi*frequency*scale/inbandDTMFSampleRate)
		}
	}
	return coeff
}()

func detectInbandDTMF(pcm []byte) rune {
	var samples [inbandDTMFWindowSamples]float64
	var energy float64
	for i := range samples {
		x := float64(int16(binary.LittleEndian.Uint16(pcm[2*i:])))
		samples[i] = x
		energy += x * x
	}
	if energy < 160*160*inbandDTMFWindowSamples {
		return 0
	}
	var powers [8]float64
	for i, bank := range inbandDTMFCoefficients {
		for _, coeff := range bank {
			var q1, q2 float64
			for _, x := range samples {
				q1, q2 = x+coeff*q1-q2, q1
			}
			powers[i] = max(powers[i], q1*q1+q2*q2-coeff*q1*q2)
		}
	}
	row, low := dominantInbandDTMFFrequency(powers[:4])
	col, high := dominantInbandDTMFFrequency(powers[4:])
	if low == 0 || high == 0 || high > 2.5*low || low > 6.3*high || 2*(low+high) < 0.78*energy*inbandDTMFWindowSamples {
		return 0
	}
	return rune(inbandDTMFKeys[row*4+col])
}

func dominantInbandDTMFFrequency(group []float64) (index int, power float64) {
	var next float64
	for i, p := range group {
		if p > power {
			index, power, next = i, p, power
		} else {
			next = max(next, p)
		}
	}
	if power < 4*next {
		return 0, 0
	}
	return index, power
}
