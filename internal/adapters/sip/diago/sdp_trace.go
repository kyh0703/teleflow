package diago

import (
	"slices"
	"strconv"
	"strings"

	"github.com/emiago/sipgo/sip"
	"github.com/pion/sdp/v3"
)

var sipTraceStaticAudioCodecs = [...]string{
	0:  "PCMU",
	3:  "GSM",
	4:  "G723",
	5:  "DVI4",
	6:  "DVI4",
	7:  "LPC",
	8:  "PCMA",
	9:  "G722",
	10: "L16",
	11: "L16",
	12: "QCELP",
	13: "CN",
	14: "MPA",
	15: "G728",
	16: "DVI4",
	17: "DVI4",
	18: "G729",
}

func sipTraceAudioSDP(msg *sip.MessageData, includeDirection bool) (string, string) {
	codecs, direction, _ := sipTraceAudioFields(msg, includeDirection, false)
	return codecs, direction
}

func sipTraceAudioFields(msg *sip.MessageData, includeDirection, includeAddress bool) (string, string, string) {
	body := msg.Body()
	if len(body) == 0 {
		return "", "", ""
	}
	contentType := msg.ContentType()
	if contentType == nil {
		return "", "", ""
	}
	mediaType, _, _ := strings.Cut(contentType.Value(), ";")
	if !strings.EqualFold(strings.TrimSpace(mediaType), "application/sdp") {
		return "", "", ""
	}

	var session sdp.SessionDescription
	if err := session.Unmarshal(body); err != nil {
		return "", "", ""
	}
	sessionInactive := sipTraceSDPInactive(session.Attributes, false)
	var direction, sessionDirection, address string
	directionValid := includeDirection
	if directionValid {
		sessionDirection, directionValid = sipTraceSDPDirection(session.Attributes, "sendrecv")
	}
	var codecs []string
	for _, media := range session.MediaDescriptions {
		name := &media.MediaName
		if name.Media != "audio" || name.Port.Value == 0 || !slices.Contains(name.Protos, "RTP") {
			continue
		}
		port := name.Port
		validPort := port.Value > 0 && port.Value <= 65535 &&
			(port.Range == nil || *port.Range > 0 && *port.Range <= 65536-port.Value)
		if directionValid {
			mode, valid := sipTraceSDPDirection(media.Attributes, sessionDirection)
			directionValid = valid && validPort && len(name.Formats) > 0 && (direction == "" || direction == mode)
			direction = mode
		}
		active := !sipTraceSDPInactive(media.Attributes, sessionInactive)
		if includeAddress && active && validPort && address == "" {
			connection := media.ConnectionInformation
			if connection == nil {
				connection = session.ConnectionInformation
			}
			if connection != nil && connection.Address != nil && connection.NetworkType == "IN" &&
				(connection.AddressType == "IP4" || connection.AddressType == "IP6") {
				address = sipAdvertisedAddress(connection.Address.Address, port.Value, connection.AddressType)
			}
		}
		if !active && !directionValid {
			continue
		}

		var encodings [128]string
		if active {
			for _, attr := range media.Attributes {
				if attr.Key == "rtpmap" {
					if pt, encoding := sipTraceRTPMap(attr.Value); encoding != "" {
						encodings[pt] = encoding
					}
				}
			}
		}
		for _, format := range name.Formats {
			pt, err := strconv.ParseUint(format, 10, 7)
			if err != nil {
				directionValid = false
				continue
			}
			if !active {
				continue
			}
			encoding := encodings[pt]
			if encoding == "" && pt < uint64(len(sipTraceStaticAudioCodecs)) {
				encoding = sipTraceStaticAudioCodecs[pt]
			}
			codec := strings.ToUpper(encoding)
			switch codec {
			case "", "CN", "TELEPHONE-EVENT", "RED", "RTX", "ULPFEC", "FLEXFEC", "FLEXFEC-03", "PARITYFEC", "1DPARITYFEC", "2DPARITYFEC":
				continue
			}
			if !slices.Contains(codecs, codec) {
				codecs = append(codecs, codec)
			}
		}
	}
	if !directionValid {
		direction = ""
	}
	return strings.Join(codecs, ","), direction, address
}

func sipTraceSDPDirection(attributes []sdp.Attribute, inherited string) (string, bool) {
	var mode string
	for _, attr := range attributes {
		switch attr.Key {
		case "sendrecv", "sendonly", "recvonly", "inactive":
			if attr.Value != "" || mode != "" {
				return "", false
			}
			mode = attr.Key
		}
	}
	if mode == "" {
		return inherited, true
	}
	return mode, true
}

func sipTraceSDPInactive(attributes []sdp.Attribute, inherited bool) bool {
	for _, attr := range attributes {
		switch attr.Key {
		case "inactive":
			return true
		case "sendrecv", "sendonly", "recvonly":
			inherited = false
		}
	}
	return inherited
}

func sipTraceRTPMap(value string) (uint64, string) {
	separator := strings.IndexAny(value, " \t")
	if separator < 0 {
		return 0, ""
	}
	pt, err := strconv.ParseUint(value[:separator], 10, 7)
	if err != nil {
		return 0, ""
	}
	encoding, rate, ok := strings.Cut(strings.TrimSpace(value[separator:]), "/")
	if !ok || encoding == "" || strings.ContainsFunc(encoding, func(r rune) bool {
		return r <= ' ' || r > '~' || strings.ContainsRune(`"(),/:;<=>?@[\]`, r)
	}) {
		return 0, ""
	}
	clock, channels, hasChannels := strings.Cut(rate, "/")
	if n, err := strconv.ParseUint(clock, 10, 32); err != nil || n == 0 {
		return 0, ""
	}
	if hasChannels {
		if n, err := strconv.ParseUint(channels, 10, 32); err != nil || n == 0 {
			return 0, ""
		}
	}
	return pt, encoding
}
