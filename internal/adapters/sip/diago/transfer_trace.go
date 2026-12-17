package diago

import (
	"strings"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

type transferFields map[string]any

func (f *transferFields) set(name string, value any) {
	if *f == nil {
		*f = make(transferFields)
	}
	(*f)[name] = value
}

func SIPTransferHeaders(msg sip.Message) map[string]any {
	var fields transferFields
	var headers []sip.Header
	switch m := msg.(type) {
	case *sip.Request:
		if m.Method == sip.REGISTER {
			return nil
		}
		fields.request(m)
		headers = m.Headers()
	case *sip.Response:
		if seq := m.CSeq(); seq != nil && seq.MethodName == sip.REGISTER {
			return nil
		}
		headers = m.Headers()
	default:
		return nil
	}
	var parties [len(routingFieldNames)]struct {
		size   int
		values []string
	}
	var session sip.Header
	var duplicateSession bool
	for _, h := range headers {
		name := h.Name()
		field := routingField(name)
		switch {
		case strings.EqualFold(name, "Session-ID"):
			duplicateSession = session != nil
			session = h
			continue
		case strings.EqualFold(name, "Referred-By"), strings.EqualFold(name, "b"):
			field = routingFrom
		case field != routingIdentity && field != routingHistory && field != routingDiversion:
			continue
		}
		party := &parties[field]
		value := h.Value()
		party.size += len(value)
		if party.size > maxRoutingFieldBytes {
			continue
		}
		values, ok := appendRoutingValues(party.values, field, value)
		if !ok || !routingCleanText(value) {
			party.size = maxRoutingFieldBytes + 1
			continue
		}
		party.values = values
	}
	for field, party := range parties {
		if party.size > maxRoutingFieldBytes || len(party.values) == 0 || !safeTransferUsers(party.values...) {
			continue
		}
		switch field {
		case routingFrom:
			fields.set("referredBy", party.values[0])
		case routingIdentity:
			fields.set("assertedIdentity", party.values)
		case routingHistory:
			fields.set("historyInfo", party.values)
		case routingDiversion:
			fields.set("diversion", party.values)
		}
	}
	if session != nil && !duplicateSession {
		fields.session(session.Value())
	}
	return fields
}

func safeTransferUsers(users ...string) bool {
	for _, user := range users {
		if user == "" || len(user) > maxRoutingValueBytes || !routingURIChars(user, "+#") || strings.Contains(user, "%") {
			return false
		}
	}
	return true
}

func (f *transferFields) request(req *sip.Request) {
	switch req.Method {
	case sip.NOTIFY:
		if status, id, ok := diago.FinalReferNotify(req); ok {
			f.set("referStatus", status)
			if id != nil {
				f.set("referEventId", *id)
			}
		}
		return
	case sip.INVITE:
		to := req.To()
		if to == nil {
			return
		}
		if _, tagged := sipTraceTag(to.Params); tagged {
			return
		}
		if token := inviteCorrelationToken(req); token != "" {
			f.set("correlationToken", token)
		}
	case sip.REFER:
	default:
		return
	}
	var token string
	replaces, present, err := diago.InviteReplaces(req)
	if req.Method == sip.REFER {
		uri, parseErr := diago.ReferToURI(req)
		if parseErr != nil {
			if target := referTelephone(req); target != "" {
				f.set("referTarget", target)
			} else {
				return
			}
		} else {
			if safeTransferUsers(uri.User) {
				f.set("referTarget", uri.User)
			}
			inURI, found, uriErr := diago.ReferReplaces(uri)
			if uriErr != nil || found && present {
				f.set("replacesInvalid", true)
				return
			}
			if found {
				replaces = inURI
			}
			token = diago.ReferCorrelationToken(uri)
		}
	}
	if err != nil || len(replaces.CallID) > maxRoutingFieldBytes || sipURICredentials.MatchString(replaces.CallID) {
		f.set("replacesInvalid", true)
		return
	}
	if token != "" {
		f.set("transferToken", token)
	}
	if replaces.CallID != "" {
		f.set("replacesCallId", replaces.CallID)
		f.set("replacesFromTag", replaces.FromTag)
		f.set("replacesToTag", replaces.ToTag)
	}
}

func referTelephone(req *sip.Request) string {
	var target string
	for _, h := range req.Headers() {
		if !strings.EqualFold(h.Name(), "Refer-To") && !strings.EqualFold(h.Name(), "r") {
			continue
		}
		uri, params, _, ok := routingAddress(h.Value(), true)
		if !ok || target != "" || len(uri) < 5 || !strings.EqualFold(uri[:4], "tel:") || !routingAddressParams(params, routingFrom) {
			return ""
		}
		if target, ok = routingURIUser(uri); !ok {
			return ""
		}
	}
	return strings.Clone(target)
}

func sessionUUID(value string) bool {
	if len(value) != 32 {
		return false
	}
	for i := range len(value) {
		if !routingHexDigit(value[i]) {
			return false
		}
	}
	return true
}

func (f *transferFields) session(value string) {
	const nilUUID = "00000000000000000000000000000000"
	if len(value) > maxRoutingFieldBytes || !routingCleanText(value) || strings.HasSuffix(strings.TrimSpace(value), ";") {
		return
	}
	local, params, _ := strings.Cut(value, ";")
	local = strings.TrimSpace(local)
	if !sessionUUID(local) || local == nilUUID {
		return
	}
	var remote string
	for params != "" {
		var part string
		part, params = traceReasonPart(params, ';')
		key, val, found := strings.Cut(part, "=")
		key, val = strings.TrimSpace(key), strings.TrimSpace(val)
		if !routingToken(key) || found && !routingToken(val) && !routingQuotedValue(val) {
			return
		}
		if strings.EqualFold(key, "remote") {
			if remote != "" || !sessionUUID(val) || strings.EqualFold(local, val) {
				return
			}
			remote = val
		}
	}
	f.set("sessionId", strings.ToLower(local))
	if remote != "" && remote != nilUUID {
		f.set("sessionRemoteId", strings.ToLower(remote))
	}
}
