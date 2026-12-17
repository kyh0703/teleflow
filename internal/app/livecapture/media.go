package livecapture

import (
	"net/netip"
	"strconv"
	"strings"
)

type audioDescription struct {
	endpoint netip.AddrPort
	clocks   map[int]int
	duplex   bool
}

func readAudio(f *fields) audioDescription {
	if f[22] != "0" || f[23] == "" || f[24] == "" {
		return audioDescription{}
	}
	media := strings.Split(f[24], "|")
	addresses := strings.Split(f[23], "|")
	var audio []string
	var address string
	for index, line := range media {
		if !strings.HasPrefix(line, "audio ") {
			continue
		}
		if audio != nil {
			return audioDescription{}
		}
		audio = strings.Fields(line)
		switch len(addresses) {
		case 1:
			address = addresses[0]
		case len(media) + 1:
			address = addresses[index+1]
		default:
			return audioDescription{}
		}
	}
	if len(audio) < 4 || len(audio) > 131 {
		return audioDescription{}
	}
	switch audio[2] {
	case "RTP/AVP", "RTP/AVPF", "RTP/SAVP", "RTP/SAVPF", "UDP/TLS/RTP/SAVP", "UDP/TLS/RTP/SAVPF":
	default:
		return audioDescription{}
	}
	ip, err := netip.ParseAddr(address)
	if err != nil || ip.Zone() != "" || ip.IsUnspecified() || ip.IsMulticast() {
		return audioDescription{}
	}
	port, err := strconv.ParseUint(audio[1], 10, 16)
	if err != nil || port == 0 {
		return audioDescription{}
	}
	desc := audioDescription{endpoint: netip.AddrPortFrom(ip, uint16(port)), duplex: f[28] == "sendrecv"}
	if len(media) == 1 && f[26] != "" {
		desc.clocks = mappedClocks(f[25], f[26], f[27], len(audio)-3)
	}
	return desc
}

func mappedClocks(formats, names, rates string, payloads int) map[int]int {
	values, codecs, clocks := strings.Split(formats, "|"), strings.Split(names, "|"), strings.Split(rates, "|")
	if len(codecs) != len(clocks) || len(values) != payloads+len(codecs) || len(codecs) > 128 {
		return nil
	}
	out := make(map[int]int, len(codecs))
	for i, codec := range codecs {
		pt, err := strconv.ParseUint(values[payloads+i], 10, 7)
		if err != nil {
			return nil
		}
		clock, err := strconv.ParseUint(clocks[i], 10, 24)
		if err != nil || clock == 0 || strings.EqualFold(codec, "telephone-event") || strings.EqualFold(codec, "CN") {
			clock = 0
		}
		if _, duplicate := out[int(pt)]; duplicate {
			clock = 0
		}
		out[int(pt)] = int(clock)
	}
	return out
}

type mediaMatch struct {
	callID    string
	ambiguous bool
	clocks    map[int]int
	watch     *mediaWatch
}

func (m mediaMatch) clock(pt int) int {
	if rate, ok := m.clocks[pt]; ok {
		return rate
	}
	switch pt {
	case 0, 3, 4, 5, 7, 8, 9, 12, 15, 18:
		return 8000
	case 6:
		return 16000
	case 10, 11:
		return 44100
	case 14:
		return 90000
	case 16:
		return 11025
	case 17:
		return 22050
	default:
		return 0
	}
}
