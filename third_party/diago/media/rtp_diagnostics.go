package media

import (
	"encoding/binary"
	"net"
	"net/netip"
	"strconv"
	"sync"
	"time"

	"github.com/emiago/diago/media/sdp"
	"github.com/pion/rtp"
)

type rtpPayloadKind uint8

const (
	rtpOther rtpPayloadKind = iota
	rtpPCMU
	rtpPCMA
	rtpTelephoneEvent
)

func payloadKind(codec Codec) rtpPayloadKind {
	switch {
	case codec.Matches(CodecAudioUlaw):
		return rtpPCMU
	case codec.Matches(CodecAudioAlaw):
		return rtpPCMA
	case codec.Matches(CodecTelephoneEvent8000):
		return rtpTelephoneEvent
	default:
		return rtpOther
	}
}

type RTPDiagnostics struct {
	mu sync.Mutex

	localAddr, sdpRemote string
	tx, rx               rtpDirection
	unexpectedPT         uint8
	unexpected           bool
	silentSamples        uint64
	maxSilentSamples     uint64
	nextTimestamp        uint32
	g711                 bool
	markers              markerHistory
}

type rtpDirection struct {
	rtpDirectionStatus
	events [8]struct {
		key   uint64
		ended bool
	}
	window  rtpSequence
	details rtpDetails
	audio   string
	lastPT  uint8
}

type rtpDirectionStatus struct {
	enabled  bool
	observed bool
	addr     netip.AddrPort
	firstAt  int64
	ssrc     uint32
	pt       uint8
	changes  uint64
	dtmf     uint64
}

func (s *RTPSession) SetRTPDiagnostics(d *RTPDiagnostics) {
	if d == nil {
		s.diagnostics.Store(nil)
		return
	}
	m := s.Sess
	d.mu.Lock()
	defer d.mu.Unlock()
	bound := m.rtpConn.LocalAddr()
	if udp, ok := bound.(*net.UDPAddr); ok && udp.IP.IsUnspecified() {
		d.localAddr = "*:" + strconv.Itoa(udp.Port)
	} else {
		d.localAddr = bound.String()
	}
	d.sdpRemote = ""
	if m.remoteProto != "" && m.Raddr.IP != nil {
		d.sdpRemote = m.Raddr.String()
	}
	active := m.Raddr.Port > 0 && !m.Raddr.IP.IsUnspecified()
	d.tx.enabled = active && m.canSendRTP()
	d.rx.enabled = active && (m.mode == sdp.ModeSendrecv || m.mode == sdp.ModeRecvonly)
	d.tx.observed, d.rx.observed = false, false
	d.tx.audio, d.rx.audio = "", ""
	d.tx.details.PtimeMs, d.rx.details.PtimeMs = 0, 0
	d.silentSamples = 0
	d.g711 = false
	s.diagnostics.Store(d)
}

func (d *RTPDiagnostics) Snapshot() map[string]any {
	d.mu.Lock()
	local, remote := d.localAddr, d.sdpRemote
	tx, rx := d.tx.rtpDirectionStatus, d.rx.rtpDirectionStatus
	unexpected, pt := d.unexpected, d.unexpectedPT
	g711, silent, longest := d.g711, d.silentSamples, d.maxSilentSamples
	txDetails, rxDetails := d.tx.details, d.rx.details
	markers, dropped := d.markers.snapshot(), d.markers.dropped
	d.mu.Unlock()

	if local == "" {
		return nil
	}
	status := make(map[string]any, 24)
	if tx.firstAt != 0 || txDetails.SR.Count+txDetails.RR.Count != 0 {
		status["txDetails"] = txDetails
	}
	if rx.firstAt != 0 || rxDetails.SR.Count+rxDetails.RR.Count != 0 {
		status["rxDetails"] = rxDetails
	}
	if markers != nil {
		status["markers"] = markers
	}
	if dropped > 0 {
		status["markersDropped"] = dropped
	}
	status["localAddr"] = local
	if remote != "" {
		status["sdpRemote"] = remote
	}
	status["txEnabled"], status["rxEnabled"] = tx.enabled, rx.enabled
	status["txChanges"], status["rxChanges"] = tx.changes, rx.changes
	status["dtmfTx"], status["dtmfRx"] = tx.dtmf, rx.dtmf
	if tx.firstAt != 0 {
		status["firstTxAt"] = tx.firstAt
	}
	if rx.firstAt != 0 {
		status["firstRxAt"] = rx.firstAt
	}
	if tx.observed {
		status["txPT"], status["txSSRC"] = tx.pt, tx.ssrc
		if tx.addr.IsValid() {
			status["txAddr"] = tx.addr.String()
		}
	}
	if rx.observed {
		status["rxPT"], status["rxSSRC"] = rx.pt, rx.ssrc
		if rx.addr.IsValid() {
			status["rxAddr"] = rx.addr.String()
		}
	}
	if unexpected {
		status["unexpectedPT"] = pt
	}
	if g711 {
		status["silentMs"] = silent / 8
	}
	status["maxSilentMs"] = longest / 8
	return status
}

func (d *RTPDiagnostics) receive(s *RTPSession, pkt *rtp.Packet, kind rtpPayloadKind, rate uint32, supported bool, now time.Time) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.rx.enabled || s.diagnostics.Load() != d {
		return
	}
	if !supported {
		d.unexpectedPT, d.unexpected = pkt.PayloadType, true
		if d.rx.observed && d.rx.ssrc == pkt.SSRC {
			duplicate, late := d.rx.sequence(&d.markers, "rx", pkt, now)
			if !duplicate && !late {
				d.rx.observePT(&d.markers, "rx", pkt, now.UnixMilli())
			}
		}
		return
	}
	from, _ := s.Sess.ReadRTPFromAddr.(*net.UDPAddr)
	continuous := d.rx.ssrc == pkt.SSRC && d.rx.pt == pkt.PayloadType && d.nextTimestamp == pkt.Timestamp
	if !d.rx.observe(&d.markers, "rx", pkt, kind, rate, from, now) {
		return
	}
	d.g711 = d.rx.audio != ""
	if !continuous || d.rx.audio != "silence" {
		d.silentSamples = 0
	}
	if d.g711 {
		d.nextTimestamp = pkt.Timestamp + uint32(len(pkt.Payload))
		if d.rx.audio == "silence" {
			d.silentSamples += uint64(len(pkt.Payload))
			d.maxSilentSamples = max(d.maxSilentSamples, d.silentSamples)
		}
	}
}

func (d *RTPDiagnostics) send(s *RTPSession, pkt *rtp.Packet, codec Codec, addr *net.UDPAddr, now time.Time) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.tx.enabled && s.diagnostics.Load() == d {
		d.tx.observe(&d.markers, "tx", pkt, payloadKind(codec), codec.SampleRate, addr, now)
	}
}

func (dir *rtpDirection) observe(h *markerHistory, side string, pkt *rtp.Packet, kind rtpPayloadKind, rate uint32, addr *net.UDPAddr, now time.Time) bool {
	previousSeq, previousTimestamp := dir.window.high, dir.window.timestamp
	duplicate, late := dir.sequence(h, side, pkt, now)
	if duplicate {
		return false
	}
	at, seq := now.UnixMilli(), pkt.SequenceNumber
	audio := ""
	if kind == rtpPCMA || kind == rtpPCMU {
		audio = g711Activity(pkt.Payload, kind)
		duration := float64(len(pkt.Payload)) / 8
		if audio == "silence" {
			dir.details.SilenceMs += duration
		} else {
			dir.details.VoiceMs += duration
		}
		if !late {
			dir.details.PtimeMs = duration
		}
	} else if !late && kind != rtpTelephoneEvent {
		dir.details.PtimeMs = 0
		if dir.observed && rate > 0 && pkt.SSRC == dir.ssrc && pkt.PayloadType == dir.lastPT && seq == previousSeq+1 && !pkt.Marker {
			dir.details.PtimeMs = float64(pkt.Timestamp-previousTimestamp) * 1000 / float64(rate)
		}
	}
	if !late {
		if dir.firstAt == 0 {
			dir.firstAt, dir.lastPT = at, pkt.PayloadType
		} else if dir.ssrc != pkt.SSRC {
			dir.changes++
			h.add(rtpMarker{At: at, Side: side, Kind: "ssrc", Seq: seq, from: dir.ssrc, to: pkt.SSRC})
		}
		dir.observePT(h, side, pkt, at)
		dir.setEndpoint(pkt, addr)
		if audio != "" && audio != dir.audio {
			h.add(rtpMarker{At: at, Side: side, Kind: audio, Seq: seq})
		}
		dir.audio = audio
	}
	if pkt.Marker {
		h.add(rtpMarker{At: at, Side: side, Kind: "marker", Seq: seq})
	}
	if kind == rtpTelephoneEvent && len(pkt.Payload)%4 == 0 {
		dir.observeEvents(h, side, pkt, at)
	}
	return !late
}

func (dir *rtpDirection) observePT(h *markerHistory, side string, pkt *rtp.Packet, at int64) {
	if dir.lastPT != pkt.PayloadType {
		dir.details.PTChanges++
		h.add(rtpMarker{At: at, Side: side, Kind: "pt", Seq: pkt.SequenceNumber, from: uint32(dir.lastPT), to: uint32(pkt.PayloadType)})
		dir.lastPT = pkt.PayloadType
	}
}

func g711Activity(payload []byte, kind rtpPayloadKind) string {
	zero := byte(0x7f)
	if kind == rtpPCMA {
		zero = 0x55
	}
	for _, sample := range payload {
		if sample&0x7f != zero {
			return "voice"
		}
	}
	return "silence"
}

func (dir *rtpDirection) setEndpoint(pkt *rtp.Packet, addr *net.UDPAddr) {
	dir.observed = true
	dir.ssrc, dir.pt = pkt.SSRC, pkt.PayloadType
	dir.addr = netip.AddrPort{}
	if addr != nil {
		ap := addr.AddrPort()
		dir.addr = netip.AddrPortFrom(ap.Addr().Unmap(), ap.Port())
	}
}

func (dir *rtpDirection) observeEvents(h *markerHistory, side string, pkt *rtp.Packet, at int64) {
	timestamp := pkt.Timestamp
	for payload := pkt.Payload; len(payload) > 0; payload = payload[4:] {
		duration := binary.BigEndian.Uint16(payload[2:4])
		if payload[0] <= 15 && duration != 0 {
			key := uint64(pkt.SSRC)<<32 | uint64(timestamp)
			event := dir.eventIndex(key)
			if event < 0 {
				event = int(dir.dtmf % uint64(len(dir.events)))
				dir.events[event].key, dir.events[event].ended = key, false
				dir.dtmf++
				if payload[1]&0x80 == 0 || pkt.Marker {
					h.add(rtpMarker{At: at, Side: side, Kind: "dtmfStart", Seq: pkt.SequenceNumber})
				}
			}
			if payload[1]&0x80 != 0 && !dir.events[event].ended {
				dir.events[event].ended = true
				h.add(rtpMarker{At: at, Side: side, Kind: "dtmfEnd", Seq: pkt.SequenceNumber, DurationMs: float64(duration) / 8})
			}
		}
		timestamp += uint32(duration)
	}
}

func (dir *rtpDirection) eventIndex(key uint64) int {
	for index, seen := range dir.events[:min(dir.dtmf, uint64(len(dir.events)))] {
		if seen.key == key {
			return index
		}
	}
	return -1
}
