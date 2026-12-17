package domain

import (
	"errors"
	"regexp"
	"strings"
)

func IsWebSocketTransport(transport string) bool {
	transport = strings.TrimSpace(transport)
	return strings.EqualFold(transport, "ws") || strings.EqualFold(transport, "wss")
}

func WebSocketPort(transport string) int {
	if strings.EqualFold(strings.TrimSpace(transport), "wss") {
		return 443
	}
	return 80
}

var webSocketPath = regexp.MustCompile(`^/[a-zA-Z0-9._~/-]*$`)

func NormalizeWebSocketPath(value string) (string, error) {
	if value == "" {
		return "/", nil
	}
	if len(value) > 1024 || !webSocketPath.MatchString(value) || strings.Contains(value, "//") {
		return "", errors.New("wsPath must be an absolute path such as /ws, without a host, query or fragment")
	}
	for segment := range strings.SplitSeq(value, "/") {
		if segment == "." || segment == ".." {
			return "", errors.New("wsPath must not contain dot segments")
		}
	}
	return value, nil
}
