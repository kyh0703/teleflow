package livecapture

import (
	"fmt"
	"net/netip"
	"strconv"
	"strings"
)

const (
	FieldCount  = 29
	maxMessages = 500
	maxStreams  = 256
)

type flowKey struct {
	src, dst  netip.AddrPort
	ssrc      uint32
	callID    string
	ambiguous bool
}

type streamKey struct {
	flowKey
	pt int
}

type fields [FieldCount]string

func (s *session) record(line string) {
	var f fields
	var ok bool
	for i := range len(f) - 1 {
		f[i], line, ok = strings.Cut(line, "\t")
		if !ok {
			s.drop()
			return
		}
	}
	f[len(f)-1] = line
	if strings.ContainsRune(line, '\t') || !s.accept(&f) {
		s.drop()
	}
}

func (s *session) drop() {
	s.mu.Lock()
	s.state.Dropped++
	s.mu.Unlock()
}

func (s *session) accept(f *fields) bool {
	at, ok := epochNanos(f[0])
	if !ok {
		return false
	}
	length, err := strconv.ParseUint(f[17], 10, 32)
	if err != nil || length == 0 {
		return false
	}
	transport := "UDP"
	fromPort, toPort := f[5], f[6]
	if f[7] != "" || f[8] != "" {
		if fromPort != "" || toPort != "" {
			return false
		}
		transport, fromPort, toPort = "TCP", f[7], f[8]
	}
	from, ok := endpoint(f[1], f[2], fromPort)
	if !ok {
		return false
	}
	to, ok := endpoint(f[3], f[4], toPort)
	if !ok || from.Addr().Is4() != to.Addr().Is4() || from.Addr() != s.address && to.Addr() != s.address {
		return false
	}
	if f[9] != "" || f[10] != "" {
		if int(from.Port()) != s.sipPort && int(to.Port()) != s.sipPort || f[14] != "" {
			return false
		}
		return s.addSIP(f, from, to, transport, at/1e6)
	}
	if transport != "UDP" || !s.mediaPort(from.Port()) && !s.mediaPort(to.Port()) {
		return false
	}
	ssrc := f[14]
	base := 10
	if strings.HasPrefix(ssrc, "0x") {
		ssrc, base = ssrc[2:], 16
	}
	id, err := strconv.ParseUint(ssrc, base, 32)
	if err != nil {
		return false
	}
	pt, err := strconv.ParseUint(f[15], 10, 7)
	if err != nil {
		return false
	}
	seq, err := strconv.ParseUint(f[16], 10, 16)
	if err != nil {
		return false
	}
	ticks, err := strconv.ParseUint(f[18], 10, 32)
	if err != nil {
		return false
	}
	s.addRTP(streamKey{flowKey: flowKey{src: from, dst: to, ssrc: uint32(id)}, pt: int(pt)}, uint16(seq), uint32(ticks), at, int64(length))
	return true
}

func endpoint(ipv4, ipv6, port string) (netip.AddrPort, bool) {
	if (ipv4 == "") == (ipv6 == "") {
		return netip.AddrPort{}, false
	}
	host := ipv4
	if host == "" {
		host = ipv6
	}
	addr, err := netip.ParseAddr(host)
	if err != nil || addr.Zone() != "" || addr.Is4() != (ipv4 != "") {
		return netip.AddrPort{}, false
	}
	p, err := strconv.ParseUint(port, 10, 16)
	return netip.AddrPortFrom(addr, uint16(p)), err == nil && p != 0
}

func epochNanos(epoch string) (int64, bool) {
	whole, fraction, _ := strings.Cut(epoch, ".")
	seconds, err := strconv.ParseUint(whole, 10, 33)
	if err != nil || len(fraction) > 9 {
		return 0, false
	}
	ns, scale := int64(seconds)*1e9, int64(1e8)
	for i := range len(fraction) {
		if fraction[i] < '0' || fraction[i] > '9' {
			return 0, false
		}
		ns += int64(fraction[i]-'0') * scale
		scale /= 10
	}
	return ns, true
}

func (s *session) mediaPort(port uint16) bool {
	return int(port) >= s.rtpStart && int(port) <= s.rtpEnd
}

func (s *session) addSIP(f *fields, from, to netip.AddrPort, transport string, at int64) bool {
	method, callID := f[11], f[12]
	if len(method) == 0 || len(method) > 32 || len(callID) == 0 || len(callID) > 512 {
		return false
	}
	for _, ch := range method {
		if !(ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9' || ch == '-') {
			return false
		}
	}
	for _, ch := range callID {
		if ch < '!' || ch > '~' {
			return false
		}
	}
	seq, err := strconv.ParseUint(f[13], 10, 31)
	if err != nil {
		return false
	}
	code := 0
	if f[10] != "" {
		code, err = strconv.Atoi(f[10])
		if err != nil || code < 100 || code > 699 || f[9] != "" {
			return false
		}
	} else if f[9] != method {
		return false
	}
	message := Message{Timestamp: at, Source: from.String(), Destination: to.String(), Transport: transport,
		Method: strings.Clone(method), Code: code, CallID: strings.Clone(callID), CSeq: uint32(seq)}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Packets++
	message.Sequence = s.state.Packets
	s.media.observe(message, f)
	if len(s.state.SIP) < maxMessages {
		s.state.SIP = append(s.state.SIP, message)
	} else {
		s.state.SIP[s.next] = message
		s.next = (s.next + 1) % maxMessages
		s.state.Dropped++
	}
	return true
}

func (s *session) addRTP(key streamKey, seq uint16, ticks uint32, at, length int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Packets++
	s.media.latestMS = max(s.media.latestMS, at/1e6)
	match := s.media.lookup(key.src, key.dst)
	key.callID, key.ambiguous = match.callID, match.ambiguous
	i, exists := s.streams[key]
	if !exists {
		if len(s.state.RTP) >= maxStreams {
			if match.watch != nil {
				match.watch.active = false
				match.watch.window = directionWindow{}
			}
			s.state.Dropped++
			return
		}
		if s.streams == nil {
			s.streams = make(map[streamKey]int)
			s.quality = make(map[flowKey]*streamQuality)
		}
		i = len(s.state.RTP)
		s.streams[key] = i
		ssrc := fmt.Sprintf("0x%08x", key.ssrc)
		if !key.ambiguous && s.quality[key.flowKey] == nil {
			s.quality[key.flowKey] = &streamQuality{ssrc: ssrc}
		}
		s.state.RTP = append(s.state.RTP, Stream{StreamID: i + 1, Source: key.src.String(), Destination: key.dst.String(),
			SSRC: ssrc, PayloadType: key.pt, CallID: key.callID, Ambiguous: key.ambiguous})
	}
	if quality := s.quality[key.flowKey]; quality != nil {
		if match.watch != nil && match.watch.order != quality.order {
			if quality.order != 0 {
				quality.BreakContinuity()
			}
			quality.order = match.watch.order
		}
		clock := match.clock(key.pt)
		if quality.Observe(seq, ticks, at, clock) {
			match.watch.observe(key.src, at/1e6, clock != 0)
		}
	}
	stream := &s.state.RTP[i]
	stream.Packets++
	stream.Bytes += length
	stream.LastAt, stream.LastSequence = at/1e6, seq
}
