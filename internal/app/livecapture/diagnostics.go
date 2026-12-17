package livecapture

import (
	"cmp"
	"net/netip"
	"slices"
	"time"

	"teleflow/internal/core/execution/rtpquality"
)

const (
	ackGraceMS      = 3000
	oneWayMS        = 2000
	minMediaPackets = 50
	lossThreshold   = 5
)

type pendingACK struct {
	from   string
	answer Message
	seen   time.Time
}

type directionWindow struct {
	source      netip.AddrPort
	first, last int64
	packets     int
}

type mediaWatch struct {
	order          int
	duplex, active bool
	window         directionWindow
}

type streamQuality struct {
	rtpquality.LiveStream
	order int
	ssrc  string
}

func (w *mediaWatch) observe(source netip.AddrPort, at int64, audio bool) {
	if w == nil || !w.active || !w.duplex {
		return
	}
	window := &w.window
	if window.source != source || at < window.last || at-window.last > 1000 {
		*window = directionWindow{source: source, first: at}
	}
	if audio {
		if window.packets == 0 {
			window.first = at
		}
		window.last = at
		window.packets++
	}
}

func (d *dialogMedia) finding(id dialogID, at int64, now time.Time) (Diagnostic, bool) {
	if pending := d.pending; pending != nil {
		answer := pending.answer
		elapsed := max(at-answer.Timestamp, now.Sub(pending.seen).Milliseconds())
		if elapsed >= ackGraceMS {
			return Diagnostic{Kind: "missing-ack", CallID: id.callID, Code: answer.Code, CSeq: answer.CSeq,
				Source: answer.Destination, Destination: answer.Source, ElapsedMS: elapsed}, true
		}
	}
	if d.watch != nil {
		window := &d.watch.window
		if window.packets >= minMediaPackets && window.last-window.first >= oneWayMS {
			dst := d.pair.a
			if window.source == d.pair.a {
				dst = d.pair.b
			}
			return Diagnostic{Kind: "one-way-rtp", CallID: id.callID, Source: window.source.String(),
				Destination: dst.String(), ElapsedMS: window.last - window.first, Packets: window.packets}, true
		}
	}
	return Diagnostic{}, false
}

func (m *mediaIndex) keepFinalFinding(id dialogID) {
	dialog, ok := m.dialogs[id]
	if !ok {
		return
	}
	if finding, ok := dialog.finding(id, m.latestMS, time.Now()); ok {
		if len(m.finished) == maxMessages {
			m.finished[m.nextFinished] = finding
			m.nextFinished = (m.nextFinished + 1) % maxMessages
		} else {
			m.finished = append(m.finished, finding)
		}
	}
}

func (s *session) addDiagnostics(out *Snapshot) {
	m := &s.media
	findings := slices.Clone(m.finished)
	now := s.stoppedAt
	if now.IsZero() {
		now = time.Now()
	}
	for id, dialog := range m.dialogs {
		if finding, ok := dialog.finding(id, m.latestMS, now); ok {
			findings = append(findings, finding)
		}
	}
	for key, stats := range s.quality {
		if key.callID == "" {
			continue
		}
		lost, expected := stats.LossCounts()
		if expected-lost < minMediaPackets || 100*lost < lossThreshold*expected {
			continue
		}
		findings = append(findings, Diagnostic{Kind: "high-loss", CallID: key.callID, Source: key.src.String(),
			Destination: key.dst.String(), SSRC: stats.ssrc, Lost: lost, Expected: expected, Packets: expected - lost,
			LossPercent: 100 * float64(lost) / float64(expected)})
	}
	slices.SortFunc(findings, func(a, b Diagnostic) int {
		return cmp.Or(cmp.Compare(a.CallID, b.CallID), cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.CSeq, b.CSeq),
			cmp.Compare(a.Source, b.Source), cmp.Compare(a.Destination, b.Destination), cmp.Compare(a.SSRC, b.SSRC))
	})
	out.Diagnostics = findings
}
