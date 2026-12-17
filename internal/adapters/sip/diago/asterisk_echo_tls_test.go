package diago

import (
	"context"
	"crypto/x509"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago/media"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

func TestAsteriskEchoRejectsPlaintextFallback(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_ASTERISK_ECHO") != "1" {
		t.Skip("run with task test:asterisk-echo")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	const caller = "caller"
	ex, events := newAsteriskEchoCaller(t, ctx, "9901", true, "localhost")
	if _, err := ex.im.StartRegistration(ctx, caller, false); err != nil {
		t.Fatalf("register with plaintext-only PBX endpoint over TLS: %v", err)
	}
	if err := ex.executeMakeCall(ctx, caller, &GraphNode{Number: "600"}); err != nil {
		t.Fatalf("sending initial secure INVITE: %v", err)
	}
	waitRemoteAnswerLog(t, events, "MakeCall setup failed:", 2*time.Second)
	invites, rejected := 0, false
	for _, event := range events.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Data["source"] != "sip" || msg["method"] != "INVITE" {
			continue
		}
		if msg["direction"] == "sent" {
			invites++
			requireAsteriskTLSTrace(t, msg, true)
		} else if msg["responseCode"] == 488 {
			requireAsteriskTLSTrace(t, msg, false)
			rejected = true
		}
	}
	_, live := ex.sessions.GetDialog(caller, callIDOrDefault(&GraphNode{}))
	if invites != 1 || !rejected || live || len(events.GetEventsByName(ports.EventDialogSelected)) != 0 {
		t.Fatalf("expected one secure INVITE, SIP 488, and no selected dialog, got INVITEs=%d rejected=%t live=%t", invites, rejected, live)
	}
	t.Log("plaintext-only endpoint rejected RTP/SAVP with SIP 488; TeleFlow did not retry with RTP/AVP")
}

func TestAsteriskEchoRejectsMismatchedTLSIdentity(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_ASTERISK_ECHO") != "1" {
		t.Skip("run with task test:asterisk-echo")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, _ := newAsteriskEchoCaller(t, ctx, "9900", true, "mismatch.invalid")
	_, err := ex.im.StartRegistration(ctx, "caller", false)
	if !errors.As(err, new(x509.HostnameError)) {
		t.Fatalf("expected TLS certificate hostname verification to stop registration, got %v", err)
	}
}

func newAsteriskEchoCaller(t *testing.T, ctx context.Context, dn string, secure bool, serverName string) (*Executor, *TestEventEmitter) {
	t.Helper()
	config := SipInstanceConfig{ID: "caller", DN: dn, Register: true, Codecs: []string{"PCMU"}}
	port := 5060
	if secure {
		port = 5061
		config.PBXTransport = "tls"
		config.TLSCertFile, config.TLSKeyFile = newSIPTLSFixture(t)
		config.TLSCAFile = "/tmp/echo-tls/cert.pem"
		config.TLSServerName = serverName
		config.SRTP = true
	}
	return newCorrelationWireExecutor(t, ctx, port, config)
}

func requireAsteriskTLSTrace(t *testing.T, msg map[string]any, secureSDP bool) {
	t.Helper()
	raw, _ := msg["raw"].(string)
	if !strings.Contains(raw, "\nVia: SIP/2.0/TLS ") {
		t.Fatalf("%s did not use TLS", msg["method"])
	}
	if secureSDP && (!strings.Contains(raw, "RTP/SAVP ") || !strings.Contains(raw, "a=crypto:[redacted]") || strings.Contains(raw, "inline:")) {
		t.Fatalf("%s did not negotiate SDES-SRTP or exposed its key", msg["method"])
	}
}

func requireEncryptedAsteriskEcho(t *testing.T, session *media.MediaSession, want [][]byte, frameSamples int) {
	t.Helper()
	var datagram [1500]byte
	n, err := session.ReadRTPRaw(datagram[:])
	if err != nil {
		t.Fatalf("reading wire SRTP: %v", err)
	}
	var packet rtp.Packet
	if err := packet.Unmarshal(datagram[:n]); err != nil {
		t.Fatalf("reading clear SRTP header: %v", err)
	}
	if packet.Version != 2 || packet.PayloadType != 0 || len(packet.Payload) != frameSamples+10 {
		t.Fatalf("expected SRTP with a 10-byte authentication tag, got PT=%d payload+tag=%d", packet.PayloadType, len(packet.Payload))
	}
	for _, original := range want {
		if pcmuFrameMatchesPCM(packet.Payload[:frameSamples], original) {
			t.Fatal("SRTP wire payload contained the original plaintext PCMU")
		}
	}
	t.Log("wire SRTP contained ciphertext and a 10-byte authentication tag")
}
