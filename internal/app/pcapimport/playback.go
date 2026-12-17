package pcapimport

import (
	"bytes"
	"cmp"
	"errors"
	"io"
	"slices"

	diagoaudio "github.com/emiago/diago/audio"
	"github.com/pion/rtp"
)

const (
	pcmu = 1
	pcma = 2

	maxAudioSamples = 30 * 60 * 8000
	maxAudioFrames  = 200_000
	maxAudioGaps    = 1024
)

type capturedAudio struct {
	channels   [2]audioTrack
	start, end int64
	count      int
	bytes      int
}

type audioTrack struct {
	ssrc, timestamp uint32
	anchor          int64
	codecs          byte
	segment         int
	frames          []audioFrame
}

type audioFrame struct {
	pos     int64
	seq     uint16
	codec   byte
	segment int
	payload []byte
}

func NewPlaybackAnalyzer(index int) *Analyzer {
	return &Analyzer{playback: index + 1}
}

func (l *leg) record(p Packet, h *rtp.Header, payload []byte, caller bool) {
	if l.Audio != "ready" && l.Audio != "missing" && l.Audio != "unsupported" {
		return
	}
	channel := 0
	source, target := &l.remote, &l.local
	if caller {
		channel, source, target = 1, target, source
	}
	r := &l.recording
	track := &r.channels[channel]
	codec := target.codecs[h.PayloadType]
	if codec == 0 || codec != source.codecs[h.PayloadType] || !source.send || !target.receive || l.pending != nil && l.answered {
		track.segment++
		if l.Audio == "missing" {
			l.Audio = "unsupported"
		}
		return
	}
	if p.Untimed {
		l.Audio = "untimed"
		return
	}
	arrival := p.micros() / 125
	if track.codecs == 0 {
		track.anchor, track.timestamp, track.ssrc = arrival, h.Timestamp, h.SSRC
	}
	pos := track.anchor + int64(int32(h.Timestamp-track.timestamp))
	if track.ssrc != h.SSRC || pos < arrival-10*8000 || pos > arrival+10*8000 {
		l.Audio = "ambiguous"
		return
	}
	if r.count == 0 || pos < r.start {
		r.start = pos
	}
	if end := pos + int64(len(payload)); r.count == 0 || end > r.end {
		r.end = end
	}
	r.count++
	r.bytes += len(payload)
	if r.count > maxAudioFrames || r.end-r.start > maxAudioSamples || r.bytes > 2*maxAudioSamples {
		l.Audio = "limit"
		return
	}
	track.codecs |= codec
	l.Audio = "ready"
	if l.retainAudio {
		track.frames = append(track.frames, audioFrame{pos, h.SequenceNumber, codec, track.segment, bytes.Clone(payload)})
	}
}

func (t *audioTrack) name() string {
	switch t.codecs {
	case pcmu:
		return "PCMU"
	case pcma:
		return "PCMA"
	case pcmu | pcma:
		return "PCMU / PCMA"
	default:
		return ""
	}
}

func (t *audioTrack) order(side string, playback *Playback) error {
	slices.SortFunc(t.frames, func(x, y audioFrame) int { return cmp.Compare(x.pos, y.pos) })
	ordered := t.frames[:0]
	for _, frame := range t.frames {
		if len(ordered) > 0 {
			prev := ordered[len(ordered)-1]
			end := prev.pos + int64(len(prev.payload))
			if frame.pos < end {
				if frame.pos == prev.pos && frame.seq == prev.seq && frame.codec == prev.codec && bytes.Equal(frame.payload, prev.payload) {
					continue
				}
				return errors.New("pcap: overlapping RTP timestamps")
			}
			missing := frame.seq - prev.seq - 1
			if frame.segment == prev.segment && missing > 0 && missing < 1<<15 && len(playback.Gaps) < maxAudioGaps {
				playback.Gaps = append(playback.Gaps, Gap{
					Side: side, At: end / 8, Seq: prev.seq + 1, Count: missing, DurationMS: int((frame.pos - end) / 8),
				})
			}
		}
		ordered = append(ordered, frame)
	}
	t.frames = ordered
	return nil
}

func (a *Analyzer) WriteWAV(dst io.WriteSeeker) (Playback, error) {
	if a.playback <= 0 || a.playback > len(a.ordered) || a.ordered[a.playback-1].Audio != "ready" {
		return Playback{}, errors.New("pcap: no-audio")
	}
	r := &a.ordered[a.playback-1].recording
	track := Playback{StartedAt: r.start / 8, RX: r.channels[0].name(), TX: r.channels[1].name(), Gaps: []Gap{}}
	var pending [2][]audioFrame
	for i, side := range []string{"rx", "tx"} {
		if err := r.channels[i].order(side, &track); err != nil {
			return Playback{}, err
		}
		pending[i] = r.channels[i].frames
	}
	slices.SortFunc(track.Gaps, func(x, y Gap) int { return cmp.Compare(x.At, y.At) })
	wav := diagoaudio.NewWavWriter(dst)
	var stereo [8000 * 4]byte
	var mono [8000 * 2]byte
	for start := r.start; start < r.end; start += 8000 {
		end := min(start+8000, r.end)
		block := stereo[:(end-start)*4]
		clear(block)
		for channel, frames := range pending {
			for len(frames) > 0 && frames[0].pos < end {
				frame := frames[0]
				first, last := max(start, frame.pos), min(end, frame.pos+int64(len(frame.payload)))
				decode := diagoaudio.DecodeUlawTo
				if frame.codec == pcma {
					decode = diagoaudio.DecodeAlawTo
				}
				n, err := decode(mono[:], frame.payload[first-frame.pos:last-frame.pos])
				if err != nil {
					return Playback{}, err
				}
				for i, j := 0, 4*int(first-start)+channel*2; i < n; i, j = i+2, j+4 {
					block[j], block[j+1] = mono[i], mono[i+1]
				}
				if last-frame.pos < int64(len(frame.payload)) {
					break
				}
				frames = frames[1:]
			}
			pending[channel] = frames
		}
		if _, err := wav.Write(block); err != nil {
			return Playback{}, err
		}
	}
	if err := wav.Close(); err != nil {
		return Playback{}, err
	}
	return track, nil
}
