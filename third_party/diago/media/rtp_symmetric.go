package media

import (
	"net"
	"time"

	"github.com/emiago/diago/media/sdp"
	"github.com/pion/rtp"
	"github.com/pion/srtp/v3"
)

const RTPNATSymmetricGuarded = 2

const (
	symmetricRTPMinPackets   = 3
	symmetricRTPMaxPacketGap = time.Second
	symmetricRTPReplayWindow = 64
)

type symmetricRTPProbation struct {
	lastAt      time.Time
	port        int
	ssrc        uint32
	timestamp   uint32
	sequence    uint16
	payloadType uint8
	count       uint8
}

func (m *MediaSession) RTPRemoteAddr() net.UDPAddr {
	return *m.rtpRemoteAddr()
}

func (m *MediaSession) rtpRemoteAddr() *net.UDPAddr {
	if m.RTPNAT == RTPNATSymmetricGuarded {
		if addr := m.learnedRTPFrom.Load(); addr != nil {
			return addr
		}
	}
	return &m.Raddr
}

func sameRTPEndpoint(a, b *net.UDPAddr) bool {
	return a.Port == b.Port && a.Zone == b.Zone && a.IP.Equal(b.IP)
}

func (m *MediaSession) newRemoteSRTPContext(key, salt []byte, profile srtp.ProtectionProfile) (*srtp.Context, error) {
	if m.RTPNAT == RTPNATSymmetricGuarded {
		return srtp.CreateContext(key, salt, profile, srtp.SRTPReplayProtection(symmetricRTPReplayWindow))
	}
	return srtp.CreateContext(key, salt, profile)
}

func (m *MediaSession) readGuardedRTP(buf []byte, n int, pkt *rtp.Packet, from net.Addr) (int, error) {
	m.ReadRTPFromAddr = nil
	src, ok := from.(*net.UDPAddr)
	if !ok {
		pkt.Payload = nil
		return 0, nil
	}
	active := m.rtpRemoteAddr()
	sameIP := src.Zone == active.Zone && src.IP.Equal(active.IP)
	known := sameIP && src.Port == active.Port
	canReceive := m.mode != sdp.ModeSendonly && m.mode != sdp.ModeInactive
	mayLearn := canReceive && sameIP && active == &m.Raddr && m.Raddr.Port > 0 && src.Port > 0
	if (m.remoteCtxSRTP != nil && !known && !mayLearn) || (m.dtlsConn != nil && m.remoteCtxSRTP == nil) {
		pkt.Payload = nil
		return 0, nil
	}

	n, err := m.decodeRTP(buf, n, pkt)
	if err != nil || pkt.Version != 2 || len(pkt.Payload) == 0 || (pkt.Padding && pkt.PaddingSize == 0) {
		if mayLearn {
			m.rtpProbation = symmetricRTPProbation{}
		}
		pkt.Payload = nil
		return 0, nil
	}
	m.ReadRTPFromAddr = src
	if !canReceive || (!known && (!mayLearn || !m.observeRTPCandidate(src, pkt))) {
		pkt.Payload = nil
		return 0, nil
	}
	if known && m.rtpProbation.count > 0 {
		m.rtpProbation = symmetricRTPProbation{}
	}
	logRTPRead(m, src, pkt)
	return n, nil
}

func (m *MediaSession) observeRTPCandidate(src *net.UDPAddr, pkt *rtp.Packet) bool {
	var clockRate uint32
	for _, codec := range m.filterCodecs {
		if codec.PayloadTypeRecv() == pkt.PayloadType && !codec.IsAuxiliary() {
			clockRate = codec.SampleRate
			break
		}
	}
	if clockRate == 0 {
		m.rtpProbation = symmetricRTPProbation{}
		return false
	}

	p := &m.rtpProbation
	now := time.Now()
	step := pkt.Timestamp - p.timestamp
	count := uint8(1)
	if p.count != 0 && src.Port == p.port && pkt.SSRC == p.ssrc && pkt.PayloadType == p.payloadType &&
		pkt.SequenceNumber == p.sequence+1 && step > 0 && step <= clockRate && now.Sub(p.lastAt) <= symmetricRTPMaxPacketGap {
		count = p.count + 1
	}
	if count == symmetricRTPMinPackets {
		m.learnedRTPFrom.Store(src)
		*p = symmetricRTPProbation{}
		return true
	}
	*p = symmetricRTPProbation{lastAt: now, port: src.Port, ssrc: pkt.SSRC, timestamp: pkt.Timestamp,
		sequence: pkt.SequenceNumber, payloadType: pkt.PayloadType, count: count}
	return false
}
