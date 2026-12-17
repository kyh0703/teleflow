package webrtccheck

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGatewayRejectsIncompleteOrWrongDirectionEvidence(t *testing.T) {
	caller := GatewayEndpoint{Registered: true, ACK: true, Bye: true, Unregistered: true,
		LocalCandidateType: "relay", RelayProtocol: "tcp", DTLS: "connected", ICE: "succeeded",
		InboundPackets: 30, OutboundPackets: 28, ReceivedToneHz: 900, ToneRatio: 0.97}
	callee := caller
	callee.ReceivedToneHz = 550
	for _, tc := range []struct {
		name, stage string
		change      func(*GatewayEvidence)
	}{
		{"selected host despite TURN allocation", "relay", func(g *GatewayEvidence) { g.Caller.LocalCandidateType = "host" }},
		{"reflexive callee", "relay", func(g *GatewayEvidence) { g.Callee.LocalCandidateType = "srflx" }},
		{"callee received its own echo", "callee-tone", func(g *GatewayEvidence) { g.Callee.ReceivedToneHz = 900 }},
		{"missing reverse RTP", "caller-tone", func(g *GatewayEvidence) { g.Caller.InboundPackets = 0 }},
		{"quiet remote tone", "caller-tone", func(g *GatewayEvidence) { g.Caller.ToneRatio = 0.1 }},
		{"unconfirmed incoming dialog", "ack", func(g *GatewayEvidence) { g.Callee.ACK = false }},
		{"incomplete security negotiation", "dtls", func(g *GatewayEvidence) { g.Caller.DTLS = "connecting" }},
		{"no incoming registration", "register", func(g *GatewayEvidence) { g.Callee.Registered = false }},
		{"missing hangup", "bye", func(g *GatewayEvidence) { g.Caller.Bye = false }},
		{"dangling binding", "unregister", func(g *GatewayEvidence) { g.Callee.Unregistered = false }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			proof := GatewayEvidence{Caller: caller, Callee: callee}
			tc.change(&proof)
			report := browserResult{ChromiumEvidence: ChromiumEvidence{Subprotocol: "sip"}, Gateway: &proof}
			var failure *GatewayFailure
			if err := report.checkGateway(); !errors.As(err, &failure) || failure.Stage != tc.stage {
				t.Fatalf("expected %s failure, got %v", tc.stage, err)
			}
		})
	}
	if err := (browserResult{ErrorStage: "untrusted-browser-payload"}).checkGateway(); err == nil || strings.Contains(err.Error(), "untrusted-browser-payload") {
		t.Fatal("gateway reported untrusted data in a diagnostic")
	}
}

func TestGatewayDigestAndConfigStayWithinProbe(t *testing.T) {
	const origin = "https://127.0.0.1:23456"
	g := &gatewayConfig{
		settings:       gatewaySettings{Caller: "8101", Callee: "8102", Domain: "test.invalid", TURNPassword: "test-relay-secret"},
		callerPassword: "test-sip-secret", calleePassword: "callee-sip-secret",
	}
	mux := http.NewServeMux()
	g.mount(mux, "/probe/", origin)
	request := func(source, endpoint, payload string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, origin+"/probe/"+endpoint, strings.NewReader(payload))
		r.Header.Set("Origin", source)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	config := request(origin, "config", "{}")
	if config.Code != 200 || config.Header().Get("Cache-Control") != "no-store" || !strings.Contains(config.Body.String(), "test-relay-secret") || strings.Contains(config.Body.String(), "sip-secret") {
		t.Fatal("probe did not isolate SIP credentials from the browser settings")
	}
	const payload = `{"role":"caller","method":"REGISTER","uri":"sip:test.invalid","challenge":"Digest realm=\"asterisk\", nonce=\"fixture\", algorithm=MD5, qop=\"auth\""}`
	for _, endpoint := range []string{"config", "digest"} {
		if got := request("https://foreign.invalid", endpoint, payload); got.Code != 403 || got.Body.Len() != 0 {
			t.Fatalf("cross-origin %s was not refused", endpoint)
		}
	}
	for _, invalid := range []string{strings.Replace(payload, "sip:test.invalid", "sip:foreign.invalid", 1), strings.Replace(payload, "REGISTER", "BYE", 1), strings.Replace(payload, "fixture", `fixture\r\nInjected: x`, 1)} {
		if got := request(origin, "digest", invalid); got.Code != 400 {
			t.Fatalf("unexpected signing scope: %d", got.Code)
		}
	}
	for _, count := range []string{"nc=00000001", "nc=00000002"} {
		got := request(origin, "digest", payload)
		if got.Code != 200 || !strings.Contains(got.Body.String(), count) || strings.Contains(got.Body.String(), "sip-secret") || got.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("failed challenge or reused nonce count (want %s, status %d)", count, got.Code)
		}
	}
}
