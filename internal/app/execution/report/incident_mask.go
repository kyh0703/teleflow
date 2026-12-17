package report

import (
	"regexp"
	"strings"
)

var (
	secretLine  = regexp.MustCompile(`(?i)\b((?:[\w-]+-)?(?:authorization|authentication-info|authenticate|cookie|api-key|token|password|passwd|secret)|a=(?:ice-pwd|ice-ufrag|key-mgmt|crypto)|k=(?:clear|base64|uri))[ \t]*:[^\r\n]*(?:(?:\r\n?|\n)[ \t]+[^\r\n]*)*`)
	secretParam = regexp.MustCompile(`(?i)\b((?:[\w-]*(?:nonce|opaque|token|pass(?:word|wd)|secret|api[_-]?key|master[_-]?key|srtp[_-]?key|authorization)|inline|signal)["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,;&]+)`)
	secretURI   = regexp.MustCompile(`(?i)(\b(?:sips?:|(?:wss?|https?):\/\/)[^\s<>:@/]+:)[^@\s<>]+@`)
	isSDP       = regexp.MustCompile(`(?im)^(?:content-type|c)[ \t]*:[ \t]*application/sdp\b`)
)

func maskEvidence(value string) string {
	if strings.ContainsAny(value, ":=") {
		for _, rule := range []struct {
			pattern *regexp.Regexp
			replace string
		}{{secretLine, "${1}: [redacted]"}, {secretURI, "${1}[redacted]@"}, {secretParam, "${1}[redacted]"}} {
			if rule.pattern.MatchString(value) {
				value = rule.pattern.ReplaceAllString(value, rule.replace)
			}
		}
	}
	return strings.Map(func(r rune) rune {
		if (r < ' ' && r != '\n' && r != '\r' && r != '\t') || r == 0xfffe || r == 0xffff {
			return -1
		}
		return r
	}, value)
}

func maskWire(raw string) (string, string) {
	if raw == "" {
		return "", ""
	}
	separator := "\r\n\r\n"
	head, body, found := strings.Cut(raw, separator)
	if !found {
		separator = "\n\n"
		head, body, _ = strings.Cut(raw, separator)
	}
	if body == "" {
		return maskEvidence(raw), ""
	}
	if !isSDP.MatchString(head) && !strings.HasPrefix(body, "v=0") {
		return maskEvidence(head) + separator + "[redacted]", ""
	}
	masked := maskEvidence(raw)
	_, sdp, _ := strings.Cut(masked, separator)
	return masked, sdp
}
