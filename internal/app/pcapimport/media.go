package pcapimport

import (
	"net/netip"
	"slices"
	"strconv"
	"strings"

	"github.com/pion/rtp"
	"github.com/pion/sdp/v3"
)

type mediaKey [2]netip.AddrPort

type audioStream struct {
	address   netip.AddrPort
	hold      bool
	duplex    bool
	send      bool
	receive   bool
	encrypted bool
	ambiguous bool
	dtmf      int
	codecs    [128]byte
}

type digitID struct {
	ssrc, timestamp uint32
	valid           bool
}

func readAudio(body []byte) audioStream {
	var session sdp.SessionDescription
	if session.Unmarshal(body) != nil {
		return audioStream{}
	}
	var chosen *sdp.MediaDescription
	for _, media := range session.MediaDescriptions {
		if media.MediaName.Media != "audio" || media.MediaName.Port.Value == 0 {
			continue
		}
		if chosen != nil {
			return audioStream{ambiguous: true}
		}
		chosen = media
	}
	if chosen == nil {
		return audioStream{}
	}
	name := chosen.MediaName
	if name.Port.Value < 1 || name.Port.Value > 65535 || name.Port.Range != nil && *name.Port.Range != 1 || !slices.Contains(name.Protos, "RTP") {
		return audioStream{ambiguous: true}
	}
	plain := len(name.Protos) == 2 && name.Protos[0] == "RTP" && (name.Protos[1] == "AVP" || name.Protos[1] == "AVPF")
	stream := audioStream{dtmf: -1, encrypted: !plain || session.EncryptionKey != nil || chosen.EncryptionKey != nil}
	mode := "sendrecv"
	for _, attrs := range [][]sdp.Attribute{session.Attributes, chosen.Attributes} {
		for _, attr := range attrs {
			switch key := strings.ToLower(strings.TrimSpace(attr.Key)); key {
			case "sendonly", "recvonly", "inactive", "sendrecv":
				mode = key
			case "crypto", "key-mgmt", "fingerprint", "zrtp-hash", "tls-id":
				stream.encrypted = true
			}
		}
	}
	stream.hold, stream.duplex = mode == "inactive" || mode == "sendonly", mode == "sendrecv"
	stream.send, stream.receive = stream.duplex || mode == "sendonly", stream.duplex || mode == "recvonly"
	conn := chosen.ConnectionInformation
	if conn == nil {
		conn = session.ConnectionInformation
	}
	if conn == nil || conn.Address == nil {
		return stream
	}
	addr, err := netip.ParseAddr(conn.Address.Address)
	if err != nil || addr.IsMulticast() || addr.Zone() != "" {
		return stream
	}
	if addr.IsUnspecified() {
		stream.hold, stream.duplex = true, false
		return stream
	}
	stream.address = netip.AddrPortFrom(addr.Unmap(), uint16(name.Port.Value))
	if !stream.encrypted {
		stream.readFormats(name.Formats, chosen.Attributes)
	}
	return stream
}

func (s *audioStream) readFormats(formats []string, attrs []sdp.Attribute) {
	var listed, mapped [128]bool
	for _, f := range formats {
		pt, err := strconv.ParseUint(f, 10, 7)
		if err != nil || listed[pt] {
			s.ambiguous = true
			return
		}
		listed[pt] = true
		switch pt {
		case 0:
			s.codecs[pt] = pcmu
		case 8:
			s.codecs[pt] = pcma
		}
	}
	for _, attr := range attrs {
		if !strings.EqualFold(attr.Key, "rtpmap") {
			continue
		}
		fields := strings.Fields(attr.Value)
		if len(fields) != 2 {
			s.ambiguous = true
			return
		}
		pt, err := strconv.ParseUint(fields[0], 10, 7)
		if err != nil || !listed[pt] {
			continue
		}
		if mapped[pt] {
			s.ambiguous = true
			return
		}
		mapped[pt] = true
		if name, _, _ := strings.Cut(fields[1], "/"); strings.EqualFold(name, "telephone-event") {
			s.dtmf = int(pt)
		}
		var codec byte
		switch strings.ToUpper(fields[1]) {
		case "PCMU/8000", "PCMU/8000/1":
			codec = pcmu
		case "PCMA/8000", "PCMA/8000/1":
			codec = pcma
		}
		if pt < 96 && s.codecs[pt] != codec {
			s.ambiguous = true
			return
		}
		s.codecs[pt] = codec
	}
}

func (a *Analyzer) unbind(l *leg) {
	key := endpoints(l.local.address, l.remote.address)
	owners := a.media[key]
	delete(owners, l)
	if len(owners) == 0 {
		delete(a.media, key)
	}
}

func (a *Analyzer) bind(l *leg, local, remote audioStream) {
	a.unbind(l)
	l.local, l.remote = local, remote
	switch {
	case local.encrypted || remote.encrypted:
		l.Audio = "encrypted"
	case local.ambiguous || remote.ambiguous:
		l.Audio = "ambiguous"
	case l.Audio == "":
		l.Audio = "missing"
	}
	if !local.address.IsValid() || !remote.address.IsValid() || local.address == remote.address {
		return
	}
	if a.media == nil {
		a.media = make(map[mediaKey]map[*leg]struct{})
	}
	key := endpoints(local.address, remote.address)
	if a.media[key] == nil {
		a.media[key] = make(map[*leg]struct{})
	}
	for owner := range a.media[key] {
		owner.Audio, l.Audio = "ambiguous", "ambiguous"
	}
	a.media[key][l] = struct{}{}
}

func (a *Analyzer) observeMedia(packet Packet) {
	owners := a.media[endpoints(packet.Source, packet.Destination)]
	if len(owners) != 1 || len(packet.Payload) < 12 || packet.Payload[1] >= 192 && packet.Payload[1] <= 223 {
		return
	}
	var header rtp.Header
	n, err := header.Unmarshal(packet.Payload)
	if err != nil || header.Version != 2 || n >= len(packet.Payload) {
		return
	}
	payload := packet.Payload[n:]
	if header.Padding {
		padding := int(payload[len(payload)-1])
		if padding == 0 || padding >= len(payload) {
			return
		}
		payload = payload[:len(payload)-padding]
	}
	for l := range owners {
		l.RTPPackets++
		caller := packet.Source == l.local.address
		l.record(packet, &header, payload, caller)
		if l.Blocked != "" {
			return
		}
		index, digit := 0, l.remote.dtmf
		if !caller {
			index, digit = 1, l.local.dtmf
		}
		if !l.answered || int(header.PayloadType) != digit || l.local.dtmf < 0 || l.remote.dtmf < 0 || len(payload) < 4 || payload[0] > 15 {
			return
		}
		id := digitID{header.SSRC, header.Timestamp, true}
		if l.lastDigit[index] == id {
			return
		}
		if l.held || l.pending != nil {
			l.Blocked = "unsupported"
			return
		}
		l.lastDigit[index] = id
		l.warn("dtmf")
		l.DurationMS = l.offset(packet.TimestampMS)
		l.step(Step{AtMS: l.DurationMS, Kind: RTPDigit, Caller: caller})
	}
}
