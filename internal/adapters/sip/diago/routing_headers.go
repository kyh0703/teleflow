package diago

import (
	"net/netip"
	"strconv"
	"strings"

	"teleflow/internal/core/execution/ports"
)

const (
	routingFrom = iota
	routingIdentity
	routingPrivacy
	routingHistory
	routingDiversion
	routingTo
)

const (
	maxRoutingFieldBytes = 8192
	maxRoutingValues     = 32
	maxRoutingValueBytes = 128
	badRoutingSyntax     = -2
)

var routingFieldNames = [...]string{"FROM", "P-ASSERTED-IDENTITY", "PRIVACY", "HISTORY-INFO", "DIVERSION", "TO"}

func captureRoutingHeaders(raw string) map[string]ports.RoutingHeaderValue {
	start, headers, _ := strings.Cut(raw, "\r\n")
	_, start, _ = strings.Cut(start, " ")
	requestURI, _, _ := strings.Cut(start, " ")
	observed := make(map[string]ports.RoutingHeaderValue, len(routingFieldNames))
	if user, ok := routingURIUser(requestURI); ok {
		observed["REQUEST-URI"] = ports.RoutingHeaderValue{Values: []string{strings.Clone(user)}}
	} else {
		observed["REQUEST-URI"] = ports.RoutingHeaderValue{Malformed: true}
	}
	var sizes [len(routingFieldNames)]int
	var seenTo bool
	for headers != "" {
		line, rest, _ := strings.Cut(headers, "\r\n")
		if line == "" {
			break
		}
		name, value, _ := strings.Cut(line, ":")
		field := routingField(strings.Trim(name, " \t"))
		size := len(value)
		var folded strings.Builder
		for len(rest) > 0 && (rest[0] == ' ' || rest[0] == '\t') {
			var continuation string
			continuation, rest, _ = strings.Cut(rest, "\r\n")
			size += len(continuation)
			if field < 0 || sizes[field]+size > maxRoutingFieldBytes {
				continue
			}
			if folded.Len() == 0 {
				folded.WriteString(strings.TrimRight(value, " \t"))
			}
			folded.WriteByte(' ')
			folded.WriteString(strings.Trim(continuation, " \t"))
		}
		headers = rest
		if field < 0 {
			continue
		}
		if folded.Len() > 0 {
			value = folded.String()
		}
		sizes[field] += size
		valid := sizes[field] <= maxRoutingFieldBytes && routingCleanText(value)
		if field == routingTo {
			if seenTo || !valid || !routingUntaggedTo(value) {
				return nil
			}
			seenTo = true
			continue
		}
		name = routingFieldNames[field]
		if !valid {
			observed[name] = ports.RoutingHeaderValue{Malformed: true}
			continue
		}
		if previous := observed[name]; !previous.Malformed {
			values, ok := appendRoutingValues(previous.Values, field, value)
			if !ok {
				observed[name] = ports.RoutingHeaderValue{Malformed: true}
			} else {
				observed[name] = ports.RoutingHeaderValue{Values: values}
			}
		}
	}
	if !seenTo {
		return nil
	}
	return observed
}

func routingField(name string) int {
	switch name {
	case "f", "F":
		return routingFrom
	case "t", "T":
		return routingTo
	}
	for field, canonical := range routingFieldNames {
		if len(name) == len(canonical) && strings.EqualFold(name, canonical) {
			return field
		}
	}
	return -1
}

func routingCleanText(value string) bool {
	for i := range len(value) {
		if c := value[i]; c < ' ' && c != '\t' || c == 127 {
			return false
		}
	}
	return true
}

func appendRoutingValues(values []string, field int, text string) ([]string, bool) {
	for {
		if len(values) == maxRoutingValues || field == routingFrom && len(values) != 0 {
			return nil, false
		}
		separator := ','
		if field == routingPrivacy {
			separator = ';'
		}
		end := routingSeparator(text, byte(separator))
		if end == badRoutingSyntax {
			return nil, false
		}
		part := text
		if end >= 0 {
			part, text = text[:end], text[end+1:]
		}
		var value string
		if field == routingPrivacy {
			part = strings.Trim(part, " \t")
			if len(part) > maxRoutingValueBytes || !routingToken(part) {
				return nil, false
			}
			value = strings.ToLower(part)
			if value == part {
				value = strings.Clone(part)
			}
		} else {
			uri, params, bracketed, ok := routingAddress(part, field == routingIdentity)
			if !ok || (field == routingHistory || field == routingDiversion) && !bracketed ||
				field == routingIdentity && params != "" || !routingAddressParams(params, field) {
				return nil, false
			}
			user, ok := routingURIUser(uri)
			if !ok {
				return nil, false
			}
			value = strings.Clone(user)
		}
		values = append(values, value)
		if end < 0 {
			return values, true
		}
	}
}

func routingUntaggedTo(value string) bool {
	if routingSeparator(value, ',') != -1 {
		return false
	}
	_, params, _, ok := routingAddress(value, false)
	return ok && routingAddressParams(params, routingTo)
}

func routingAddress(value string, bareURIParams bool) (uri, params string, bracketed, ok bool) {
	value = strings.Trim(value, " \t")
	var display string
	if strings.HasPrefix(value, "\"") {
		end := routingQuoteEnd(value)
		if end < 0 {
			return "", "", false, false
		}
		value = strings.TrimLeft(value[end+1:], " \t")
		if !strings.HasPrefix(value, "<") {
			return "", "", false, false
		}
	} else if i := strings.IndexByte(value, '<'); i > 0 {
		display, value = value[:i], value[i:]
		for word := range strings.FieldsSeq(display) {
			if !routingToken(word) {
				return "", "", false, false
			}
		}
	}
	if strings.HasPrefix(value, "<") {
		uri, params, ok = strings.Cut(value[1:], ">")
		return uri, strings.Trim(params, " \t"), true, ok && uri != ""
	}
	if !bareURIParams {
		if i := strings.IndexByte(value, ';'); i >= 0 {
			value, params = value[:i], value[i:]
		}
	}
	uri = strings.TrimRight(value, " \t")
	return uri, params, false, uri != ""
}

func routingAddressParams(params string, field int) bool {
	var indexed bool
	for params != "" {
		if params[0] != ';' {
			return false
		}
		params = params[1:]
		end := routingSeparator(params, ';')
		if end == badRoutingSyntax {
			return false
		}
		part := params
		params = ""
		if end >= 0 {
			part, params = part[:end], part[end:]
		}
		key, value, hasValue := strings.Cut(part, "=")
		key, value = strings.Trim(key, " \t"), strings.Trim(value, " \t")
		if !routingToken(key) || hasValue && !routingToken(value) && !routingQuotedValue(value) && !routingIPv6Host(value) {
			return false
		}
		if field == routingTo && strings.EqualFold(key, "tag") {
			return false
		}
		if field == routingHistory && strings.EqualFold(key, "index") {
			if indexed || value == "" {
				return false
			}
			for segment := range strings.SplitSeq(value, ".") {
				if !routingDigits(segment) {
					return false
				}
			}
			indexed = true
		}
	}
	return field != routingHistory || indexed
}

func routingSeparator(value string, delimiter byte) int {
	var bracketed bool
	for i := 0; i < len(value); i++ {
		switch value[i] {
		case '"':
			end := routingQuoteEnd(value[i:])
			if end < 0 {
				return badRoutingSyntax
			}
			i += end
		case '<':
			if bracketed {
				return badRoutingSyntax
			}
			bracketed = true
		case '>':
			if !bracketed {
				return badRoutingSyntax
			}
			bracketed = false
		case delimiter:
			if !bracketed {
				return i
			}
		}
	}
	if bracketed {
		return badRoutingSyntax
	}
	return -1
}

func routingQuotedValue(value string) bool {
	return len(value) >= 2 && value[0] == '"' && routingQuoteEnd(value) == len(value)-1
}

func routingQuoteEnd(value string) int {
	for i := 1; i < len(value); i++ {
		switch value[i] {
		case '"':
			return i
		case '\\':
			i++
		}
	}
	return -1
}

func routingURIUser(uri string) (string, bool) {
	if len(uri) > maxRoutingFieldBytes {
		return "", false
	}
	scheme, remainder, _ := strings.Cut(uri, ":")
	if len(scheme) == 3 && strings.EqualFold(scheme, "tel") {
		return routingTelephone(remainder)
	}
	if !(len(scheme) == 3 && strings.EqualFold(scheme, "sip") || len(scheme) == 4 && strings.EqualFold(scheme, "sips")) {
		return "", false
	}
	userinfo, target, found := strings.Cut(remainder, "@")
	if !found {
		return "", false
	}
	user, password, _ := strings.Cut(userinfo, ":")
	if !routingURIChars(password, "&=+$,") {
		return "", false
	}
	target, headers, hasHeaders := strings.Cut(target, "?")
	address, params, hasParams := strings.Cut(target, ";")
	if !routingHostPort(address) || hasHeaders && !routingURIItems(headers, "&", "[]/?:+$", true) ||
		hasParams && !routingURIItems(params, ";", "[]/:&+$", false) {
		return "", false
	}
	for param := range strings.SplitSeq(params, ";") {
		if strings.EqualFold(param, "user=phone") {
			return routingTelephone(user)
		}
	}
	return user, len(user) > 0 && len(user) <= maxRoutingValueBytes && routingURIChars(user, "&=+$,;?/")
}

func routingTelephone(subscriber string) (string, bool) {
	number, params, hasParams := strings.Cut(subscriber, ";")
	if len(number) == 0 || len(number) > maxRoutingValueBytes || hasParams && !routingURIItems(params, ";", "[]/:&+$", false) {
		return "", false
	}
	digits, global := strings.CutPrefix(number, "+")
	var hasDigit bool
	for i := range len(digits) {
		c := digits[i]
		switch {
		case strings.ContainsRune("-.()", rune(c)):
		case c >= '0' && c <= '9', !global && (routingHexDigit(c) || c == '*' || c == '#'):
			hasDigit = true
		default:
			return "", false
		}
	}
	return number, hasDigit
}

func routingHostPort(address string) bool {
	var host, port string
	var hasPort bool
	if strings.HasPrefix(address, "[") {
		end := strings.IndexByte(address, ']')
		if end < 0 || !routingIPv6Host(address[:end+1]) {
			return false
		}
		if suffix := address[end+1:]; suffix != "" {
			port, hasPort = strings.CutPrefix(suffix, ":")
			if !hasPort {
				return false
			}
		}
	} else {
		host, port, hasPort = strings.Cut(address, ":")
		host = strings.TrimSuffix(host, ".")
		for label := range strings.SplitSeq(host, ".") {
			if len(label) == 0 || label[0] == '-' || label[len(label)-1] == '-' {
				return false
			}
			for i := range len(label) {
				if !routingAlphaNumeric(label[i]) && label[i] != '-' {
					return false
				}
			}
		}
	}
	if !hasPort {
		return true
	}
	_, err := strconv.ParseUint(port, 10, 16)
	return err == nil && routingDigits(port)
}

func routingIPv6Host(value string) bool {
	if len(value) < 3 || value[0] != '[' || value[len(value)-1] != ']' {
		return false
	}
	ip, err := netip.ParseAddr(value[1 : len(value)-1])
	return err == nil && ip.Is6() && ip.Zone() == ""
}

func routingURIItems(values, sep, extras string, requireValue bool) bool {
	for item := range strings.SplitSeq(values, sep) {
		key, value, found := strings.Cut(item, "=")
		if key == "" || requireValue && !found || !requireValue && found && value == "" ||
			!routingURIChars(key, extras) || !routingURIChars(value, extras) {
			return false
		}
	}
	return true
}

func routingURIChars(value, extras string) bool {
	for i := 0; i < len(value); i++ {
		c := value[i]
		if c == '%' {
			if i+2 >= len(value) || !routingHexDigit(value[i+1]) || !routingHexDigit(value[i+2]) {
				return false
			}
			if value[i+1] <= '1' || value[i+1] == '7' && (value[i+2] == 'f' || value[i+2] == 'F') {
				return false
			}
			i += 2
		} else if !routingAlphaNumeric(c) && !strings.ContainsRune("-_.!~*'()", rune(c)) && !strings.ContainsRune(extras, rune(c)) {
			return false
		}
	}
	return true
}

func routingToken(value string) bool {
	for i := range len(value) {
		if c := value[i]; !routingAlphaNumeric(c) && !strings.ContainsRune("-.!%*_+`'~", rune(c)) {
			return false
		}
	}
	return value != ""
}

func routingDigits(value string) bool {
	for i := range len(value) {
		if c := value[i]; c < '0' || c > '9' {
			return false
		}
	}
	return value != ""
}

func routingHexDigit(c byte) bool {
	return c >= '0' && c <= '9' || c|32 >= 'a' && c|32 <= 'f'
}

func routingAlphaNumeric(c byte) bool {
	return c >= '0' && c <= '9' || c|32 >= 'a' && c|32 <= 'z'
}
