package domain

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

const (
	maxSIPHeaders     = 32
	maxSIPHeaderValue = 1024
	maxSIPHeaderBlock = 4096
)

var (
	headerToken      = regexp.MustCompile("^[A-Za-z0-9.!%*_+`'~-]+$")
	credentialHeader = regexp.MustCompile(`authorization|authenticate|password|passwd|secret|token|api[-_.]?key|cookie|credential|(^|[-_.])auth($|[-_.])`)
	credentialValue  = regexp.MustCompile(`(?i)^(?:bearer|basic|digest) +|sips?:[^\s<>@]+:[^\s<>@]+@|\b(?:nonce|opaque|(?:access[-_]?)?token|password|passwd|secret|api[-_]?key) *[:=]|\binline:`)
)

func reservedSIPHeader(name string) bool {
	name = strings.ToLower(name)
	switch name {
	case "via", "from", "to", "call-id", "cseq", "contact", "route", "record-route", "max-forwards",
		"content-length", "content-type", "content-encoding", "content-disposition", "transfer-encoding", "connection", "host",
		"authentication-info", "proxy-authentication-info", "supported", "require", "proxy-require", "unsupported", "allow",
		"session-expires", "min-se", "rseq", "rack", "refer-to", "referred-by", "refer-sub", "replaces", "join", "event",
		"subscription-state", "expires", "min-expires", "identity", "identity-info":
		return true
	}
	return len(name) == 1 && name[0] >= 'a' && name[0] <= 'z' || strings.HasPrefix(name, "x-teleflow-") || credentialHeader.MatchString(name)
}

func validSIPHeaderValue(value string) bool {
	return len(value) <= maxSIPHeaderValue && !strings.ContainsFunc(value, unicode.IsControl) &&
		!strings.ContainsAny(value, "\u2028\u2029") && !credentialValue.MatchString(value)
}

func ParseSIPHeaders(command string, raw any) ([]SIPHeader, error) {
	switch SIPCommandType(command) {
	case SIPCommandMakeCall, SIPCommandAcceptRefer, SIPCommandAnswer, SIPCommandRinging, SIPCommandReject,
		SIPCommandCancel, SIPCommandRelease, SIPCommandReferCall, SIPCommandBlindTransfer, SIPCommandMuteTransfer:
	default:
		return nil, errors.New("this step does not support custom SIP headers")
	}
	rows, ok := raw.([]any)
	if !ok || len(rows) > maxSIPHeaders {
		return nil, fmt.Errorf("sipHeaders must be a list of at most %d entries", maxSIPHeaders)
	}
	var headers []SIPHeader
	size := 0
	for i, item := range rows {
		row, ok := item.(map[string]any)
		name, hasName := row["name"].(string)
		value, hasValue := row["value"].(string)
		enabled, hasEnabled := row["enabled"].(bool)
		if _, exists := row["enabled"]; !exists {
			enabled = true
		}
		if !ok || !hasName || !hasValue || len(row) != 2 && !(len(row) == 3 && hasEnabled) {
			return nil, fmt.Errorf("SIP header %d requires name, value and an optional enabled flag", i+1)
		}
		name, value = strings.Trim(name, " "), strings.Trim(value, " ")
		if (enabled || name != "") && (len(name) > 64 || !headerToken.MatchString(name) || reservedSIPHeader(name)) {
			return nil, fmt.Errorf("SIP header %d has an invalid, reserved or sensitive name", i+1)
		}
		if enabled && value == "" || !validSIPHeaderValue(value) {
			return nil, fmt.Errorf("SIP header %d needs a safe single-line value of at most %d bytes", i+1, maxSIPHeaderValue)
		}
		if !enabled {
			continue
		}
		size += len(name) + len(value) + 4
		if size > maxSIPHeaderBlock {
			return nil, fmt.Errorf("custom SIP headers exceed %d bytes", maxSIPHeaderBlock)
		}
		if headers == nil {
			headers = make([]SIPHeader, 0, len(rows)-i)
		}
		headers = append(headers, SIPHeader{Name: name, Value: value})
	}
	return headers, nil
}

func ValidateSIPHeaderValues(headers []SIPHeader, pool *StartPoolConfig) error {
	var columns map[string]int
	for i, h := range headers {
		if !strings.Contains(h.Value, "{{") && !strings.Contains(h.Value, "}}") {
			continue
		}
		literal := placeholderPattern.ReplaceAllString(h.Value, "")
		if strings.Contains(literal, "{{") || strings.Contains(literal, "}}") {
			return fmt.Errorf("SIP header %d has a malformed placeholder", i+1)
		}
		if pool == nil || pool.Values == nil {
			return fmt.Errorf("SIP header %d uses a placeholder without a pool values file", i+1)
		}
		if columns == nil {
			columns = make(map[string]int)
		}
		for _, name := range PlaceholderNames(h.Value) {
			if strings.Contains(name, "pass") || strings.Contains(name, "pwd") || credentialHeader.MatchString(name) {
				return fmt.Errorf("SIP header %d cannot use a sensitive values column", i+1)
			}
			index := slices.Index(pool.Values.Columns, name)
			if index < 0 {
				return fmt.Errorf("SIP header %d references a missing values column", i+1)
			}
			columns[name] = index
		}
	}
	if len(columns) == 0 {
		return nil
	}
	rows := pool.Values.Rows
	values := make(map[string]string, len(columns))
	for i, row := range rows {
		for round := 0; ; round++ {
			counted := false
			for name, column := range columns {
				cell := row[column]
				if len(cell) > maxSIPHeaderValue {
					return fmt.Errorf("values file row %d: SIP header field too long", i+1)
				}
				values[name] = countedValue(cell, round)
				counted = counted || values[name] != cell
			}
			size := 0
			for j, header := range headers {
				value := header.Value
				if strings.Contains(value, "{{") {
					value = strings.Trim(ExpandPlaceholders(value, values), " ")
					if value == "" || !validSIPHeaderValue(value) {
						return fmt.Errorf("values file row %d: invalid expanded SIP header %d", i+1, j+1)
					}
				}
				size += len(header.Name) + len(value) + 4
			}
			if size > maxSIPHeaderBlock {
				return fmt.Errorf("values file row %d: expanded SIP headers exceed %d bytes", i+1, maxSIPHeaderBlock)
			}
			if !counted || (round+1)*len(rows)+i >= pool.MaxCalls {
				break
			}
		}
	}
	return nil
}

func ExpandSIPHeaders(headers []SIPHeader, values map[string]string) []SIPHeader {
	for i, header := range headers {
		if strings.Contains(header.Value, "{{") {
			result := slices.Clone(headers)
			for j := i; j < len(result); j++ {
				result[j].Value = strings.Trim(ExpandPlaceholders(result[j].Value, values), " ")
			}
			return result
		}
	}
	return headers
}
