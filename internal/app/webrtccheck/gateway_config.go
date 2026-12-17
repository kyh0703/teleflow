package webrtccheck

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/icholy/digest"
)

var (
	gatewayLabel = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$`)
	gatewayUser  = regexp.MustCompile(`^[a-zA-Z0-9+][a-zA-Z0-9_.+-]{0,63}$`)
)

type gatewaySettings struct {
	WSSURL       string `json:"wssUrl"`
	Domain       string `json:"domain"`
	Caller       string `json:"caller"`
	Callee       string `json:"callee"`
	TURNURL      string `json:"turnUrl"`
	TURNUsername string `json:"turnUsername"`
	TURNPassword string `json:"turnPassword"`
}

type gatewayConfig struct {
	settings       gatewaySettings
	callerPassword string
	calleePassword string
	wssHost        string
	turnHost       string
	spki           string
	mu             sync.Mutex
	nonces         map[string]int
}

func validGatewayHost(host string) bool {
	if len(host) > 253 {
		return false
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		return addr.Is4()
	}
	for label := range strings.SplitSeq(host, ".") {
		if !gatewayLabel.MatchString(label) {
			return false
		}
	}
	return true
}

func validGatewayAddress(u *url.URL) bool {
	if !validGatewayHost(u.Hostname()) || u.User != nil || u.Fragment != "" || strings.HasSuffix(u.Host, ":") {
		return false
	}
	if u.Port() == "" {
		return true
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	return err == nil && port > 0
}

func readGatewayConfig(r io.Reader) (*gatewayConfig, error) {
	const maxConfigSize = 16 << 10
	data, err := io.ReadAll(io.LimitReader(r, maxConfigSize+1))
	invalid := errors.New("expected a UTF-8 gateway JSON object with unique, known fields (max 16 KiB)")
	if err != nil || len(data) > maxConfigSize || !utf8.Valid(data) {
		return nil, invalid
	}
	cfg := &gatewayConfig{}
	s := &cfg.settings
	fields := map[string]*string{"wssUrl": &s.WSSURL, "domain": &s.Domain, "caller": &s.Caller, "callee": &s.Callee, "turnUrl": &s.TURNURL, "gatewaySpki": &cfg.spki}
	dec := json.NewDecoder(bytes.NewReader(data))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return nil, invalid
	}
	for dec.More() {
		k, err := dec.Token()
		name, ok := k.(string)
		if err != nil || !ok || fields[name] == nil {
			return nil, invalid
		}
		v, err := dec.Token()
		value, ok := v.(string)
		if err != nil || !ok || value == "" {
			return nil, invalid
		}
		*fields[name] = value
		delete(fields, name)
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim('}') {
		return nil, invalid
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, invalid
	}
	wss, err := url.Parse(s.WSSURL)
	if err != nil || wss.Scheme != "wss" || !validGatewayAddress(wss) || wss.RawQuery != "" || strings.ContainsAny(s.WSSURL, "?#\\") {
		return nil, errors.New("wssUrl must be a wss://host[:port]/path without credentials, query or fragment")
	}
	cfg.wssHost = wss.Host
	if cfg.spki != "" {
		pin, err := base64.StdEncoding.Strict().DecodeString(cfg.spki)
		if wss.Hostname() != loopback || err != nil || len(pin) != 32 || base64.StdEncoding.EncodeToString(pin) != cfg.spki {
			return nil, errors.New("gatewaySpki requires a SHA-256 SPKI pin and a loopback lab gateway at 127.0.0.1")
		}
	}
	if !validGatewayHost(s.Domain) || !gatewayUser.MatchString(s.Caller) || !gatewayUser.MatchString(s.Callee) || s.Caller == s.Callee {
		return nil, errors.New("domain must be a SIP host, and caller and callee must be distinct SIP extension names")
	}
	scheme, address, _ := strings.Cut(s.TURNURL, ":")
	turn, err := url.Parse(scheme + "://" + address)
	if err != nil || (scheme != "turn" && scheme != "turns") || !validGatewayAddress(turn) || turn.Path != "" || turn.ForceQuery || strings.Contains(address, "#") ||
		(turn.RawQuery != "" && turn.RawQuery != "transport=tcp" && !(turn.RawQuery == "transport=udp" && scheme == "turn")) {
		return nil, errors.New("turnUrl must be a TURN or TURNS URI with optional transport, without credentials")
	}
	cfg.turnHost = turn.Hostname()
	for _, input := range []struct {
		name string
		dest *string
	}{
		{"TELEFLOW_WEBRTC_CALLER_PASSWORD", &cfg.callerPassword}, {"TELEFLOW_WEBRTC_CALLEE_PASSWORD", &cfg.calleePassword},
		{"TELEFLOW_WEBRTC_TURN_USERNAME", &s.TURNUsername}, {"TELEFLOW_WEBRTC_TURN_PASSWORD", &s.TURNPassword},
	} {
		value := os.Getenv(input.name)
		if value == "" || !utf8.ValidString(value) || strings.ContainsAny(value, "\r\n") {
			return nil, fmt.Errorf("set %s to a nonempty single-line value", input.name)
		}
		*input.dest = value
	}
	return cfg, nil
}

type gatewayChallenge struct {
	Role      string `json:"role"`
	Method    string `json:"method"`
	URI       string `json:"uri"`
	Challenge string `json:"challenge"`
	Body      string `json:"body"`
}

func (g *gatewayConfig) authorization(request gatewayChallenge) (string, bool) {
	s := &g.settings
	username, password := s.Caller, g.callerPassword
	switch request.Role {
	case "caller":
	case "callee":
		username, password = s.Callee, g.calleePassword
	default:
		return "", false
	}
	switch {
	case request.Method == "REGISTER" && request.URI == "sip:"+s.Domain && request.Body == "":
	case request.Method == "INVITE" && request.Role == "caller" && request.URI == "sip:"+s.Callee+"@"+s.Domain:
	default:
		return "", false
	}
	if strings.ContainsAny(request.Challenge, "\r\n\x00") {
		return "", false
	}
	challenge, err := digest.ParseChallenge(request.Challenge)
	if err != nil || challenge.Nonce == "" || challenge.Realm == "" || !digest.CanDigest(challenge) {
		return "", false
	}
	key := request.Role + ":" + challenge.Nonce
	g.mu.Lock()
	if g.nonces == nil {
		g.nonces = make(map[string]int)
	}
	g.nonces[key]++
	count := g.nonces[key]
	g.mu.Unlock()
	credential, err := digest.Digest(challenge, digest.Options{Method: request.Method, URI: request.URI, Username: username, Password: password, Count: count,
		GetBody: func() (io.ReadCloser, error) { return io.NopCloser(strings.NewReader(request.Body)), nil },
	})
	if err != nil {
		return "", false
	}
	return credential.String(), true
}

func (g *gatewayConfig) mount(mux *http.ServeMux, path, origin string) {
	mux.HandleFunc("POST "+path+"config", func(w http.ResponseWriter, r *http.Request) {
		if !allowProbeRequest(r, origin) {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(g.settings)
	})
	mux.HandleFunc("POST "+path+"digest", func(w http.ResponseWriter, r *http.Request) {
		if !allowProbeRequest(r, origin) {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		var request gatewayChallenge
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&request); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		authorization, ok := g.authorization(request)
		if !ok {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"authorization": authorization})
	})
}

func allowProbeRequest(r *http.Request, origin string) bool {
	return r.Header.Get("Origin") == origin && r.Header.Get("Content-Type") == "application/json"
}
