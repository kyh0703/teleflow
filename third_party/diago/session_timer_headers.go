package diago

import (
	"strconv"
	"strings"

	"github.com/emiago/sipgo/sip"
)

const minimumSessionInterval = 90
const maxTimerHeaderLength = 1024
const sessionTimeoutReason = `SIP;cause=408;text="Session Timer Expired"`

type SessionTimerHeaders struct {
	Expires        uint32
	Minimum        uint32
	Refresher      string
	ExpiresPresent bool
	MinimumPresent bool
	ExpiresValid   bool
	MinimumValid   bool
	RefresherValid bool
	SupportsTimer  bool
	RequiresTimer  bool
}

func ParseSessionTimerHeaders(msg sip.Message) SessionTimerHeaders {
	var timer SessionTimerHeaders
	for _, header := range msg.GetHeaders("Session-Expires") {
		timer.addExpires(header.Value())
	}
	for _, header := range msg.GetHeaders("x") {
		timer.addExpires(header.Value())
	}
	if headers := msg.GetHeaders("Min-SE"); len(headers) != 0 {
		timer.MinimumPresent = true
		if len(headers) == 1 {
			value := headers[0].Value()
			if len(value) <= maxTimerHeaderLength {
				delta, _, _ := strings.Cut(value, ";")
				timer.Minimum, timer.MinimumValid = sessionDelta(delta)
			}
		}
	}
	timer.SupportsTimer = sessionHeaderHasToken(msg, "Supported", "timer") || sessionHeaderHasToken(msg, "k", "timer")
	timer.RequiresTimer = sessionHeaderHasToken(msg, "Require", "timer")
	return timer
}

func (timer *SessionTimerHeaders) addExpires(value string) {
	if timer.ExpiresPresent || len(value) > maxTimerHeaderLength {
		timer.Expires, timer.Refresher = 0, ""
		timer.ExpiresValid, timer.RefresherValid, timer.ExpiresPresent = false, false, true
		return
	}
	timer.ExpiresPresent = true
	delta, params, _ := strings.Cut(value, ";")
	timer.Expires, timer.ExpiresValid = sessionDelta(delta)
	timer.RefresherValid = true
	for params != "" {
		var parameter string
		var ok bool
		parameter, params, ok = sessionHeaderPart(params, ';')
		if !ok {
			timer.Refresher, timer.RefresherValid = "", false
			return
		}
		key, val, _ := strings.Cut(parameter, "=")
		if !strings.EqualFold(strings.TrimSpace(key), "refresher") {
			continue
		}
		if timer.Refresher != "" {
			timer.Refresher, timer.RefresherValid = "", false
			return
		}
		switch value := strings.TrimSpace(val); {
		case strings.EqualFold(value, "uac"):
			timer.Refresher = "uac"
		case strings.EqualFold(value, "uas"):
			timer.Refresher = "uas"
		default:
			timer.RefresherValid = false
			return
		}
	}
}

func sessionDelta(value string) (uint32, bool) {
	value = strings.TrimSpace(value)
	for i := range len(value) {
		if value[i] < '0' || value[i] > '9' {
			return 0, false
		}
	}
	seconds, err := strconv.ParseUint(value, 10, 32)
	return uint32(seconds), err == nil
}

func sessionHeaderHasToken(msg sip.Message, name, want string) bool {
	for _, header := range msg.GetHeaders(name) {
		value := header.Value()
		if len(value) > maxTimerHeaderLength {
			continue
		}
		for value != "" {
			var token string
			token, value, _ = strings.Cut(value, ",")
			if strings.EqualFold(strings.TrimSpace(token), want) {
				return true
			}
		}
	}
	return false
}

func IsSessionTimerExpired(msg sip.Message) bool {
	req, ok := msg.(*sip.Request)
	if !ok || req.Method != sip.BYE {
		return false
	}
	for _, header := range msg.GetHeaders("Reason") {
		value := header.Value()
		if len(value) > maxTimerHeaderLength {
			continue
		}
		for value != "" {
			var reason string
			reason, value, ok = sessionHeaderPart(value, ',')
			if !ok {
				break
			}
			protocol, params, _ := strings.Cut(reason, ";")
			if !strings.EqualFold(strings.TrimSpace(protocol), "SIP") {
				continue
			}
			var cause, text string
			var haveCause, haveText, duplicate bool
			for params != "" {
				var param string
				param, params, _ = sessionHeaderPart(params, ';')
				key, arg, _ := strings.Cut(param, "=")
				switch key = strings.TrimSpace(key); {
				case strings.EqualFold(key, "cause"):
					duplicate = duplicate || haveCause
					haveCause, cause = true, strings.TrimSpace(arg)
				case strings.EqualFold(key, "text"):
					duplicate = duplicate || haveText
					haveText, text = true, strings.TrimSpace(arg)
				}
			}
			if !duplicate && cause == "408" && strings.EqualFold(text, `"Session Timer Expired"`) {
				return true
			}
		}
	}
	return false
}

func sessionHeaderPart(value string, delim byte) (part, rest string, ok bool) {
	quoted := false
	for i := 0; i < len(value); i++ {
		switch c := value[i]; {
		case quoted && c == '\\':
			i++
		case c == '"':
			quoted = !quoted
		case !quoted && c == delim:
			return value[:i], value[i+1:], true
		}
	}
	return value, "", !quoted
}
