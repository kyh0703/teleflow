package diago

import (
	"mime"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/emiago/sipgo/sip"
)

func (p *SIPMessageDetail) addHeaderEvidence(msg *sip.MessageData, via *sip.ViaHeader) {
	if p.Method == string(sip.REGISTER) {
		p.addRegistrationEvidence(msg)
	}
	if via != nil {
		p.viaAddr = sipAdvertisedAddress(via.Host, via.Port, "")
		if received, ok := natHeaderParam(via.Params, "received"); ok {
			if addr, err := netip.ParseAddr(received); err == nil && addr.Zone() == "" {
				p.viaReceived = addr.String()
			}
		}
		if value, ok := natHeaderParam(via.Params, "rport"); ok {
			if value == "" && p.MessageType == "request" {
				p.viaRport = "requested"
			} else if port, err := strconv.ParseUint(value, 10, 16); err == nil && port != 0 {
				p.viaRport = strings.Clone(value)
			}
		}
	}
	var seenContact bool
	for _, header := range msg.Headers() {
		if contact, ok := header.(*sip.ContactHeader); ok && !seenContact {
			seenContact = true
			uri := &contact.Address
			if !uri.Wildcard && (strings.EqualFold(uri.Scheme, "sip") || strings.EqualFold(uri.Scheme, "sips")) {
				p.contactAddr = sipAdvertisedAddress(uri.Host, uri.Port, "")
			}
		}
		if p.reasonCause == 0 && strings.EqualFold(header.Name(), "Reason") {
			p.reasonProtocol, p.reasonCause, p.reasonText = sipTraceReason(header.Value())
		}
	}
	if p.Method == string(sip.INFO) && p.MessageType == "request" {
		if contentType := msg.ContentType(); contentType != nil {
			kind, _, err := mime.ParseMediaType(contentType.Value())
			p.dtmfInfo = err == nil && (kind == sipInfoDTMFRelay || kind == sipInfoDTMFSimple)
		}
	}
}

func (p *SIPMessageDetail) addRegistrationEvidence(msg *sip.MessageData) {
	var expiresHeaders int
	for _, header := range msg.Headers() {
		if contact, ok := header.(*sip.ContactHeader); ok {
			entry := map[string]any{"uri": registrationContactURI(contact.Address)}
			if value, present := natHeaderParam(contact.Params, "expires"); present {
				if expires := registrationSeconds(value); expires != nil {
					entry["expires"] = *expires
				} else {
					entry["expiresInvalid"] = true
				}
			}
			p.registrationContacts = append(p.registrationContacts, entry)
		}
		switch {
		case strings.EqualFold(header.Name(), "Expires"):
			expiresHeaders++
			p.registrationExpires = registrationSeconds(header.Value())
			p.registrationExpiresInvalid = expiresHeaders > 1 || p.registrationExpires == nil
		case strings.EqualFold(header.Name(), "Min-Expires"):
			p.registrationMinExpires = registrationSeconds(header.Value())
		case strings.EqualFold(header.Name(), "Retry-After"):
			value := strings.FieldsFunc(header.Value(), func(r rune) bool { return r == ';' || r == '(' })
			if len(value) > 0 {
				p.registrationRetryAfter = registrationSeconds(value[0])
			}
		}
	}
	if p.registrationExpiresInvalid {
		p.registrationExpires = nil
	}
}

func registrationSeconds(value string) *uint32 {
	value = strings.TrimSpace(value)
	if value == "" || strings.IndexFunc(value, func(r rune) bool { return r < '0' || r > '9' }) >= 0 {
		return nil
	}
	seconds, err := strconv.ParseUint(value, 10, 32)
	if err != nil {
		return nil
	}
	result := uint32(seconds)
	return &result
}

func registrationContactURI(address sip.Uri) string {
	if address.Wildcard {
		return "*"
	}
	if !strings.EqualFold(address.Scheme, "sip") && !strings.EqualFold(address.Scheme, "sips") {
		return ""
	}
	if sipAdvertisedAddress(address.Host, address.Port, "") == "" || len(address.User) > 128 ||
		strings.IndexFunc(address.User, func(r rune) bool { return r <= 32 || r >= 127 || strings.ContainsRune("@:;?<>\\\"", r) }) >= 0 {
		return ""
	}
	safe := sip.Uri{Scheme: strings.ToLower(address.Scheme), User: address.User, Host: address.Host, Port: address.Port}
	if transport, ok := natHeaderParam(address.UriParams, "transport"); ok {
		switch strings.ToLower(transport) {
		case "udp", "tcp", "tls", "ws", "wss":
			safe.UriParams = sip.HeaderParams{{K: "transport", V: strings.ToLower(transport)}}
		}
	}
	return safe.String()
}

func sipAdvertisedAddress(host string, port int, family string) string {
	if host == "" || len(host) > 254 || port < 0 || port > 65535 {
		return ""
	}
	name := strings.TrimSuffix(host, ".")
	switch {
	case strings.Contains(host, ":"):
		if host[0] != '[' {
			host = "[" + host + "]"
		}
		if family == "IP4" || !routingIPv6Host(host) {
			return ""
		}
	case routingDigits(name[strings.LastIndexByte(name, '.')+1:]):
		if _, err := netip.ParseAddr(host); err != nil || family == "IP6" {
			return ""
		}
	case !routingHostPort(host):
		return ""
	}
	if port == 0 {
		return strings.Clone(host)
	}
	return host + ":" + strconv.Itoa(port)
}

func sipTraceReason(value string) (string, int, string) {
	if len(value) > maxRoutingFieldBytes {
		return "", 0, ""
	}
	for value != "" {
		var reason string
		reason, value = traceReasonPart(value, ',')
		protocol, params, _ := strings.Cut(reason, ";")
		switch protocol = strings.TrimSpace(protocol); {
		case strings.EqualFold(protocol, "SIP"):
			protocol = "SIP"
		case strings.EqualFold(protocol, "Q.850"):
			protocol = "Q.850"
		default:
			continue
		}
		cause, text := traceReasonParams(params)
		if protocol == "SIP" && cause >= 100 && cause <= 699 || protocol == "Q.850" && cause >= 1 && cause <= 127 {
			return protocol, cause, traceReasonText(text)
		}
	}
	return "", 0, ""
}

func traceReasonPart(value string, delimiter byte) (string, string) {
	switch end := routingSeparator(value, delimiter); end {
	case badRoutingSyntax:
		return "", ""
	case -1:
		return value, ""
	default:
		return value[:end], value[end+1:]
	}
}

func traceReasonParams(params string) (int, string) {
	var cause, text string
	for params != "" {
		var part string
		part, params = traceReasonPart(params, ';')
		key, value, _ := strings.Cut(part, "=")
		key, value = strings.TrimSpace(key), strings.TrimSpace(value)
		switch {
		case strings.EqualFold(key, "cause"):
			if cause != "" || !routingDigits(value) {
				return 0, ""
			}
			cause = value
		case strings.EqualFold(key, "text"):
			if text != "" || !routingQuotedValue(value) {
				return 0, ""
			}
			text = value
		}
	}
	n, err := strconv.ParseUint(cause, 10, 16)
	if err != nil {
		return 0, ""
	}
	return int(n), text
}

const sensitiveReasonPattern = `(?:@|\b(?:authorization|authentication-info|bearer|password|passwd|secret|token|ice-pwd|inline|crypto)\b)`

var sensitiveTransferLine = regexp.MustCompile(`(?im)^(Refer-To|r|Replaces|Referred-By|b|Diversion|History-Info|P-Asserted-Identity|Session-ID)[ \t]*:(?:[^\r\n]|\r?\n[ \t])*(?:sips?%3a|(?:authorization|authentication-info|bearer|passw(?:or)?d|secret|token|api[-_]?key|nonce|ice-pwd|inline|crypto)\b)(?:[^\r\n]|\r?\n[ \t])*`)
var sensitiveReasonText = regexp.MustCompile(`(?i)` + sensitiveReasonPattern)
var sensitiveReasonLine = regexp.MustCompile(`(?im)^Reason[ \t]*:(?:[^\r\n]|\r?\n[ \t])*` + sensitiveReasonPattern + `(?:[^\r\n]|\r?\n[ \t])*`)

func traceReasonText(quoted string) string {
	if len(quoted) <= 2 || len(quoted) > 258 || !utf8.ValidString(quoted) {
		return ""
	}
	value := quoted[1 : len(quoted)-1]
	var text strings.Builder
	text.Grow(len(value))
	for i := 0; i < len(value); i++ {
		if value[i] == '\\' {
			i++
		}
		text.WriteByte(value[i])
	}
	value = text.String()
	if strings.ContainsFunc(value, func(r rune) bool { return !unicode.IsPrint(r) }) || sensitiveReasonText.MatchString(value) {
		return ""
	}
	return value
}
