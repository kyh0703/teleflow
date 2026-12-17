package diago

import (
	"errors"
	"mime"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/emiago/sipgo/sip"
	"github.com/google/uuid"
)

const transferCorrelationHeader = "X-TeleFlow-Correlation-ID"

func singleHeader(req *sip.Request, name, compact string) (value string, present, unique bool) {
	for _, h := range req.Headers() {
		if !strings.EqualFold(h.Name(), name) && (compact == "" || !strings.EqualFold(h.Name(), compact)) {
			continue
		}
		if present {
			return "", true, false
		}
		value, present = h.Value(), true
	}
	return value, present, true
}

func ReferToURI(req *sip.Request) (sip.Uri, error) {
	var uri sip.Uri
	value, present, unique := singleHeader(req, "Refer-To", "r")
	if !present || !unique {
		return uri, errors.New("REFER requires one Refer-To header")
	}
	addr, ok := referAddress(value)
	if !ok || sip.ParseUri(addr, &uri) != nil || (uri.Scheme != "sip" && uri.Scheme != "sips") || uri.Host == "" || uri.Wildcard || strings.ContainsAny(uri.Host, ", \t\r\n") {
		return sip.Uri{}, errors.New("invalid Refer-To SIP URI")
	}
	if uri.User != "" {
		_, addr, _ = strings.Cut(addr, "@")
	}
	if _, query, ok := strings.Cut(addr, "?"); ok && query != "" {
		uri.Headers = uri.Headers[:0]
		for item := range strings.SplitSeq(query, "&") {
			key, val, _ := strings.Cut(item, "=")
			uri.Headers = append(uri.Headers, sip.HeaderKV{K: key, V: val})
		}
	}
	return uri, nil
}

func referAddress(value string) (string, bool) {
	var quoted, escaped bool
	for i := range len(value) {
		switch c := value[i]; {
		case escaped:
			escaped = false
		case c == '\\' && quoted:
			escaped = true
		case c == '"':
			quoted = !quoted
		case c == '<' && !quoted:
			addr, trailer, end := strings.Cut(value[i+1:], ">")
			trailer = strings.TrimSpace(trailer)
			return addr, end && (trailer == "" || (strings.HasPrefix(trailer, ";") && !strings.Contains(trailer, ",")))
		}
	}
	addr, _, _ := strings.Cut(value, ";")
	return strings.TrimSpace(addr), !quoted
}

func uriTransferHeader(uri sip.Uri, name string) (value string, present, valid bool) {
	for _, header := range uri.Headers {
		key, err := url.PathUnescape(header.K)
		if err != nil || !strings.EqualFold(key, name) {
			continue
		}
		if present {
			return "", true, false
		}
		value, err = url.PathUnescape(header.V)
		if err != nil || value == "" {
			return "", true, false
		}
		present = true
	}
	return value, present, true
}

func ReferCorrelationToken(uri sip.Uri) string {
	value, _, _ := uriTransferHeader(uri, transferCorrelationHeader)
	if len(value) == 36 && uuid.Validate(value) == nil {
		return value
	}
	return ""
}

type Replaces struct {
	CallID, FromTag, ToTag string
	earlyOnly              bool
}

func ReferReplaces(uri sip.Uri) (Replaces, bool, error) {
	value, present, valid := uriTransferHeader(uri, "Replaces")
	if !valid {
		return Replaces{}, true, errors.New("invalid Replaces URI header")
	}
	if !present {
		return Replaces{}, false, nil
	}
	replaces, err := parseReplaces(value)
	return replaces, true, err
}

func referredInvite(uri sip.Uri, req *sip.Request) (sip.Uri, []sip.Header, error) {
	uriReplaces, inURI, valid := uriTransferHeader(uri, "Replaces")
	headerReplaces, inHeader, unique := singleHeader(req, "Replaces", "")
	if !valid || !unique || (inURI && inHeader) {
		return sip.Uri{}, nil, errors.New("ambiguous Replaces on REFER")
	}

	var headers []sip.Header
	if inURI || inHeader {
		value := uriReplaces
		if inHeader {
			value = headerReplaces
		}
		if _, err := parseReplaces(value); err != nil {
			return sip.Uri{}, nil, err
		}
		headers = append(headers, sip.NewHeader("Replaces", value))
	}
	if marker := ReferCorrelationToken(uri); marker != "" {
		headers = append(headers, sip.NewHeader(transferCorrelationHeader, marker))
	}
	uri.Headers = slices.DeleteFunc(uri.Headers, func(p sip.HeaderKV) bool {
		key, err := url.PathUnescape(p.K)
		return err == nil && (strings.EqualFold(key, "Replaces") || strings.EqualFold(key, transferCorrelationHeader))
	})
	if referredBy := req.GetHeader("Referred-By"); referredBy != nil {
		headers = append(headers, sip.HeaderClone(referredBy))
	}
	return uri, headers, nil
}

func InviteReplaces(req *sip.Request) (Replaces, bool, error) {
	value, present, unique := singleHeader(req, "Replaces", "")
	if !unique {
		return Replaces{}, true, errors.New("multiple Replaces headers")
	}
	if !present {
		return Replaces{}, false, nil
	}
	replaces, err := parseReplaces(value)
	return replaces, true, err
}

func parseReplaces(value string) (Replaces, error) {
	callID, params, _ := strings.Cut(value, ";")
	r := Replaces{CallID: strings.TrimSpace(callID)}
	local, domain, qualified := strings.Cut(r.CallID, "@")
	invalid := errors.New("invalid Replaces header")
	if !sipWord(local, "-.!%*_+`'~()<>:\\\"/[]?{}") || (qualified && !sipWord(domain, "-.!%*_+`'~()<>:\\\"/[]?{}")) {
		return Replaces{}, invalid
	}
	for p := range strings.SplitSeq(params, ";") {
		key, val, hasValue := strings.Cut(p, "=")
		key, val = strings.TrimSpace(key), strings.TrimSpace(val)
		switch {
		case strings.EqualFold(key, "from-tag"):
			if r.FromTag != "" || !sipToken(val) {
				return Replaces{}, invalid
			}
			r.FromTag = val
		case strings.EqualFold(key, "to-tag"):
			if r.ToTag != "" || !sipToken(val) {
				return Replaces{}, invalid
			}
			r.ToTag = val
		case strings.EqualFold(key, "early-only"):
			if r.earlyOnly || hasValue {
				return Replaces{}, invalid
			}
			r.earlyOnly = true
		default:
			if !sipToken(key) || (hasValue && (val == "" || strings.ContainsAny(val, "\r\n,"))) {
				return Replaces{}, invalid
			}
		}
	}
	if r.FromTag == "" || r.ToTag == "" {
		return Replaces{}, invalid
	}
	return r, nil
}

func sipToken(value string) bool {
	return sipWord(value, "-.!%*_+`'~")
}

func sipWord(value, punctuation string) bool {
	if value == "" {
		return false
	}
	for i := range len(value) {
		c := value[i]
		if (c < '0' || c > '9') && (c < 'A' || c > 'Z') && (c < 'a' || c > 'z') && strings.IndexByte(punctuation, c) < 0 {
			return false
		}
	}
	return true
}

func referNotifyStatus(req *sip.Request) (status int, id *uint32, terminated bool, valid bool) {
	if req.Method != sip.NOTIFY {
		return 0, nil, false, false
	}
	event, present, unique := singleHeader(req, "Event", "o")
	name, params, _ := strings.Cut(event, ";")
	if !present || !unique || !strings.EqualFold(strings.TrimSpace(name), "refer") {
		return 0, nil, false, false
	}
	if params != "" {
		for p := range strings.SplitSeq(params, ";") {
			key, value, set := strings.Cut(p, "=")
			if !strings.EqualFold(strings.TrimSpace(key), "id") {
				continue
			}
			value = strings.TrimSpace(value)
			if id != nil || !set || value == "" || strings.Trim(value, "0123456789") != "" {
				return 0, nil, false, false
			}
			num, err := strconv.ParseUint(value, 10, 32)
			if err != nil {
				return 0, nil, false, false
			}
			cseq := uint32(num)
			id = &cseq
		}
	}
	subscription, present, unique := singleHeader(req, "Subscription-State", "")
	state, _, _ := strings.Cut(subscription, ";")
	state = strings.TrimSpace(state)
	terminated = strings.EqualFold(state, "terminated")
	if !present || !unique || !(terminated || strings.EqualFold(state, "active") || strings.EqualFold(state, "pending")) {
		return 0, nil, false, false
	}
	contentType, present, unique := singleHeader(req, "Content-Type", "c")
	contentType, _, err := mime.ParseMediaType(contentType)
	if !present || !unique || err != nil || contentType != "message/sipfrag" {
		return 0, nil, false, false
	}
	line, _, _ := strings.Cut(string(req.Body()), "\r\n")
	code, ok := strings.CutPrefix(line, "SIP/2.0 ")
	if !ok || len(code) < 4 || code[3] != ' ' || strings.ContainsAny(code[4:], "\r\n") || strings.Trim(code[:3], "0123456789") != "" {
		return 0, nil, false, false
	}
	status, _ = strconv.Atoi(code[:3])
	return status, id, terminated, status >= 100 && status <= 699
}

func ReferNotifyStatus(req *sip.Request) (status int, id *uint32, terminated bool, valid bool) {
	return referNotifyStatus(req)
}

func FinalReferNotify(req *sip.Request) (status int, id *uint32, ok bool) {
	status, id, terminated, valid := referNotifyStatus(req)
	return status, id, valid && terminated && status >= 200
}
