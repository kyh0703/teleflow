package pcap

import (
	"bytes"
	"strconv"
)

func syncToken(data []byte) bool {
	data = bytes.TrimLeft(data, "\r\n")
	token, _, found := bytes.Cut(data, []byte(" "))
	if !found {
		return false
	}
	switch string(token) {
	case "SIP/2.0", "INVITE", "ACK", "BYE", "CANCEL", "OPTIONS", "REGISTER", "PRACK",
		"SUBSCRIBE", "NOTIFY", "PUBLISH", "INFO", "REFER", "MESSAGE", "UPDATE":
		return true
	}
	return false
}

func possibleStart(data []byte) bool {
	for bytes.HasPrefix(data, []byte("\r\n")) {
		data = data[2:]
	}
	if len(data) == 0 || data[0] == '\r' {
		return true
	}
	if data[0] < 'A' || data[0] > 'Z' {
		return false
	}
	line, _, complete := bytes.Cut(data, []byte("\r\n"))
	return !complete || sipStartLine(line)
}

func sipStartLine(line []byte) bool {
	first, rest, found := bytes.Cut(line, []byte(" "))
	if !found || len(first) == 0 {
		return false
	}
	if bytes.Equal(first, []byte("SIP/2.0")) {
		return len(rest) >= 3 && rest[0] >= '1' && rest[0] <= '6' && rest[1] >= '0' && rest[1] <= '9' &&
			rest[2] >= '0' && rest[2] <= '9' && (len(rest) == 3 || rest[3] == ' ')
	}
	uri, version, found := bytes.Cut(rest, []byte(" "))
	return found && len(uri) != 0 && bytes.Equal(version, []byte("SIP/2.0"))
}

func messageSize(data []byte, prior int) int {
	if prior == 0 && !possibleStart(data) {
		return -1
	}
	start := max(0, prior-3)
	end := bytes.Index(data[start:], []byte("\r\n\r\n"))
	if end == -1 {
		if len(data) >= maxSIPHead {
			return -1
		}
		return 0
	}
	end += start
	if end+4 > maxSIPHead {
		return -1
	}
	line, headers, _ := bytes.Cut(data[:end], []byte("\r\n"))
	if !sipStartLine(line) {
		return -1
	}
	size := -1
	for field := range bytes.SplitSeq(headers, []byte("\r\n")) {
		name, value, found := bytes.Cut(field, []byte(":"))
		name = bytes.TrimSpace(name)
		if !found || (!bytes.EqualFold(name, []byte("Content-Length")) && !bytes.EqualFold(name, []byte("l"))) {
			continue
		}
		length, err := strconv.ParseUint(string(bytes.TrimSpace(value)), 10, 32)
		if err != nil || size != -1 || length > uint64(maxMessage-end-4) {
			return -1
		}
		size = end + 4 + int(length)
	}
	return size
}
