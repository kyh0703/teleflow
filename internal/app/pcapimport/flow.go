package pcapimport

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"regexp"
	"strconv"
	"strings"
)

const maxFlowBytes = 8 << 20

var (
	statusText = regexp.MustCompile(`^[a-zA-Z0-9 ().'/-]{1,80}$`)
	numeric    = regexp.MustCompile(`^[0-9]+(?:[ \t]+[0-9]+)*$`)
	mediaType  = regexp.MustCompile(`^[A-Za-z0-9.+_-]+/[A-Za-z0-9.+_-]+$`)
	viaHost    = regexp.MustCompile(`(?i)^SIP/2\.0/(?:UDP|TCP|TLS|WS|WSS)[ \t]+[0-9a-f.:\[\]]+$`)
	safeSDP    = regexp.MustCompile(`(?i)^(?:v=0|s=-|o=- [0-9]+ [0-9]+ IN IP[46] [0-9a-f.:]+|c=IN IP[46] [0-9a-f.:]+|t=[0-9]+ [0-9]+|m=[a-z]+ [0-9/]+ [a-z/]+(?: [0-9]+)+|a=(?:sendrecv|sendonly|recvonly|inactive|rtcp-mux|(?:max)?ptime:[0-9.]+|rtpmap:[0-9]+ [a-z0-9._-]+/[0-9]+(?:/[0-9]+)?|fmtp:[0-9]+ [0-9, -]+))$`)
)

func maskedToken(value string) string {
	if value == "" {
		return ""
	}
	digest := sha256.Sum256([]byte(value))
	return hex.EncodeToString(digest[:12])
}

func (a *Analyzer) trace(p Packet, id string, obs observation, kind string, body []byte) error {
	if a.count >= maxSignals {
		return ErrLimit
	}
	a.count++
	if a.playback != 0 {
		return nil
	}
	m := Message{
		TimestampMicros: p.micros(), Untimed: p.Untimed, Transport: p.Transport,
		SourceAddr: p.Source.String(), DestinationAddr: p.Destination.String(),
		CallID: strings.Clone(id), Method: strings.Clone(obs.method), Code: obs.code, CSeq: obs.seq,
		Branch: maskedToken(obs.branch), FromTag: maskedToken(obs.from), ToTag: maskedToken(obs.to),
		InDialog: obs.code == 0 && obs.to != "",
	}
	m.mask(p.Payload, kind, body)
	a.flowBytes += len(m.Raw)
	if a.flowBytes > maxFlowBytes {
		return ErrLimit
	}
	a.flow = append(a.flow, m)
	a.untimed = a.untimed || m.Untimed
	return nil
}

func (m *Message) mask(payload []byte, kind string, body []byte) {
	var out strings.Builder
	head, _, _ := bytes.Cut(payload, []byte("\r\n\r\n"))
	line, headers, _ := bytes.Cut(head, []byte("\r\n"))
	if m.Code == 0 {
		out.WriteString(m.Method + " [redacted] SIP/2.0")
	} else {
		out.WriteString("SIP/2.0 " + strconv.Itoa(m.Code))
		_, rest, _ := bytes.Cut(line, []byte(" "))
		_, reason, _ := bytes.Cut(rest, []byte(" "))
		if statusText.Match(reason) {
			m.Reason = string(reason)
			out.WriteString(" " + m.Reason)
		} else if len(reason) != 0 {
			out.WriteString(" [redacted]")
		}
	}
	out.WriteString("\r\n")
	for field := range bytes.SplitSeq(headers, []byte("\r\n")) {
		if len(field) == 0 || field[0] == ' ' || field[0] == '\t' {
			continue
		}
		key, value, ok := bytes.Cut(field, []byte(":"))
		if !ok {
			continue
		}
		key, value = bytes.TrimSpace(key), bytes.TrimSpace(value)
		safe := "[redacted]"
		switch strings.ToLower(string(key)) {
		case "via", "v":
			host, _, _ := bytes.Cut(value, []byte(";"))
			if viaHost.Match(host) {
				safe = string(host)
				if len(value) != len(host) {
					safe += ";[redacted]"
				}
			}
		case "call-id", "i":
			safe = m.CallID
		case "cseq":
			safe = strconv.FormatUint(uint64(m.CSeq), 10) + " " + m.Method
		case "content-length", "l", "max-forwards", "expires", "min-expires", "rseq":
			if numeric.Match(value) {
				safe = string(value)
			}
		case "content-type", "c":
			if mediaType.MatchString(kind) {
				safe = kind
			}
		case "from", "f":
			if m.FromTag != "" {
				safe += ";tag=[redacted:" + m.FromTag + "]"
			}
		case "to", "t":
			if m.ToTag != "" {
				safe += ";tag=[redacted:" + m.ToTag + "]"
			}
		case "contact", "m", "route", "record-route", "refer-to", "referred-by", "replaces":
		default:
			out.WriteString("[redacted]\r\n")
			continue
		}
		out.Write(key)
		out.WriteString(": " + safe + "\r\n")
	}
	out.WriteString("\r\n")
	if len(body) != 0 && kind == "application/sdp" {
		for field := range bytes.SplitSeq(body, []byte("\n")) {
			field = bytes.TrimSuffix(field, []byte("\r"))
			if len(field) == 0 {
				continue
			}
			if safeSDP.Match(field) {
				out.Write(field)
			} else {
				name, _, _ := bytes.Cut(field, []byte(":"))
				switch strings.ToLower(string(name)) {
				case "a=crypto", "a=ice-pwd", "a=ice-ufrag", "a=fingerprint", "a=key-mgmt", "a=candidate", "a=fmtp":
					out.Write(name)
					out.WriteByte(':')
				}
				out.WriteString("[redacted]")
			}
			out.WriteString("\r\n")
		}
	} else if len(body) != 0 {
		out.WriteString("[redacted]")
	}
	m.Raw = out.String()
}
