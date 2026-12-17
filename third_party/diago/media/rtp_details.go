package media

import (
	"cmp"
	"slices"
	"time"

	"github.com/pion/rtcp"
	"github.com/pion/rtp"
)

type rtpDetails struct {
	Gaps           uint64     `json:"gaps"`
	Missing        uint64     `json:"missing"`
	Wraps          uint64     `json:"wraps"`
	Late           uint64     `json:"late"`
	Duplicates     uint64     `json:"duplicates"`
	PTChanges      uint64     `json:"ptChanges"`
	Intervals      uint64     `json:"intervals"`
	IntervalMs     float64    `json:"intervalMs"`
	MeanIntervalMs float64    `json:"meanIntervalMs"`
	MaxIntervalMs  float64    `json:"maxIntervalMs"`
	PtimeMs        float64    `json:"ptimeMs,omitempty"`
	SilenceMs      float64    `json:"silenceMs"`
	VoiceMs        float64    `json:"voiceMs"`
	SR             rtcpSender `json:"sr,omitzero"`
	RR             rtcpReport `json:"rr,omitzero"`
}

type rtcpReport struct {
	At          int64   `json:"at"`
	Count       uint64  `json:"count"`
	SSRC        uint32  `json:"ssrc"`
	Blocks      int     `json:"blocks"`
	Source      uint32  `json:"source"`
	LossPercent float64 `json:"lossPercent"`
	Lost        int32   `json:"lost"`
	Jitter      uint32  `json:"jitter"`
	LastSeq     uint32  `json:"lastSeq"`
}

type rtcpSender struct {
	rtcpReport
	Packets uint32 `json:"packets"`
	Octets  uint32 `json:"octets"`
	RTPTime uint32 `json:"rtpTime"`
}

func (r *rtcpReport) observe(ssrc uint32, blocks []rtcp.ReceptionReport, now time.Time) {
	*r = rtcpReport{At: now.UnixMilli(), Count: r.Count + 1, SSRC: ssrc, Blocks: len(blocks)}
	if len(blocks) > 0 {
		b := blocks[0]
		r.Source, r.LastSeq, r.Jitter = b.SSRC, b.LastSequenceNumber, b.Jitter
		r.Lost, r.LossPercent = int32(b.TotalLost<<8)>>8, FractionLostFloat(b.FractionLost)*100
	}
}

func (d *RTPDiagnostics) report(s *RTPSession, dir *rtpDirection, pkt rtcp.Packet, now time.Time) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if s.diagnostics.Load() != d {
		return
	}
	switch p := pkt.(type) {
	case *rtcp.SenderReport:
		sr := &dir.details.SR
		sr.observe(p.SSRC, p.Reports, now)
		sr.Packets, sr.Octets, sr.RTPTime = p.PacketCount, p.OctetCount, p.RTPTime
	case *rtcp.ReceiverReport:
		dir.details.RR.observe(p.SSRC, p.Reports, now)
	}
}

type rtpMarker struct {
	At         int64   `json:"at"`
	Side       string  `json:"side"`
	Kind       string  `json:"kind"`
	Seq        uint16  `json:"seq"`
	Count      uint16  `json:"count,omitempty"`
	DurationMs float64 `json:"durationMs,omitempty"`
	from, to   uint32
}

type markerSnapshot struct {
	rtpMarker
	From *uint32 `json:"from,omitempty"`
	To   *uint32 `json:"to,omitempty"`
}

type markerHistory struct {
	items   [64]rtpMarker
	next    int
	size    int
	dropped uint64
	cached  *[]markerSnapshot
}

func (h *markerHistory) add(m rtpMarker) {
	if h.size < len(h.items) {
		h.size++
	} else if h.items[h.next].Kind != "" {
		h.dropped++
	}
	h.items[h.next] = m
	h.next = (h.next + 1) % len(h.items)
	h.cached = nil
}

func (h *markerHistory) snapshot() *[]markerSnapshot {
	if h.cached != nil || h.size == 0 {
		return h.cached
	}
	items := make([]markerSnapshot, 0, h.size)
	for i := range h.size {
		m := h.items[(h.next+len(h.items)-h.size+i)%len(h.items)]
		if m.Kind != "" {
			items = append(items, markerSnapshot{rtpMarker: m})
		}
	}
	slices.SortStableFunc(items, func(a, b markerSnapshot) int { return cmp.Compare(a.At, b.At) })
	for i := range items {
		m := &items[i]
		if m.Kind == "ssrc" || m.Kind == "pt" {
			m.From, m.To = &m.from, &m.to
		}
	}
	h.cached = &items
	return h.cached
}

func (h *markerHistory) fill(side string, seq uint16) {
	for i := 1; i <= h.size; i++ {
		m := &h.items[(h.next+len(h.items)-i)%len(h.items)]
		left := seq - m.Seq
		if m.Side != side || m.Kind != "gap" || left >= m.Count {
			continue
		}
		h.cached = nil
		step := m.DurationMs / float64(m.Count)
		right := *m
		right.Seq, right.Count = seq+1, m.Count-left-1
		right.At += int64(float64(left+1) * step)
		right.DurationMs = float64(right.Count) * step
		switch {
		case m.Count == 1:
			m.Kind = ""
		case left == 0:
			*m = right
		default:
			m.Count, m.DurationMs = left, float64(left)*step
			if right.Count > 0 {
				h.add(right)
			}
		}
		return
	}
}

type rtpSequence struct {
	high      uint16
	seen      uint64
	skipped   uint64
	timestamp uint32
	arrival   time.Time
}

func (dir *rtpDirection) sequence(h *markerHistory, side string, pkt *rtp.Packet, now time.Time) (duplicate, late bool) {
	seq := pkt.SequenceNumber
	w, stats := &dir.window, &dir.details
	if !dir.observed || dir.ssrc != pkt.SSRC {
		*w = rtpSequence{high: seq, seen: 1, timestamp: pkt.Timestamp, arrival: now}
		return false, false
	}
	interval := float64(now.Sub(w.arrival)) / float64(time.Millisecond)
	w.arrival = now
	stats.Intervals++
	stats.IntervalMs = interval
	stats.MaxIntervalMs = max(stats.MaxIntervalMs, interval)
	stats.MeanIntervalMs += (interval - stats.MeanIntervalMs) / float64(stats.Intervals)
	delta := int16(seq - w.high)
	at := now.UnixMilli()
	if delta <= 0 {
		bit := uint64(1) << (w.high - seq)
		if w.seen&bit != 0 {
			stats.Duplicates++
			h.add(rtpMarker{At: at, Side: side, Kind: "duplicate", Seq: seq})
			return true, false
		}
		stats.Late++
		w.seen |= bit
		if w.skipped&bit != 0 {
			w.skipped &^= bit
			stats.Missing--
			h.fill(side, seq)
		}
		h.add(rtpMarker{At: at, Side: side, Kind: "late", Seq: seq})
		return false, true
	}
	if seq < w.high {
		stats.Wraps++
		h.add(rtpMarker{At: at, Side: side, Kind: "wrap", Seq: seq})
	}
	w.seen = w.seen<<delta | 1
	w.skipped <<= delta
	if delta > 1 {
		count := uint16(delta - 1)
		stats.Gaps++
		stats.Missing += uint64(count)
		w.skipped |= (uint64(1)<<delta - 1) &^ 1
		duration := float64(count) * stats.PtimeMs
		h.add(rtpMarker{At: at - int64(duration), Side: side, Kind: "gap", Seq: w.high + 1, Count: count, DurationMs: duration})
	}
	w.high, w.timestamp = seq, pkt.Timestamp
	return false, false
}
