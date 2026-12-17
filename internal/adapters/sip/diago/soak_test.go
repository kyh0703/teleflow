package diago

import (
	"context"
	"strings"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
)

func TestSoakDoesNotPassEarlyPeerBYE(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(ports.WithSoak(t.Context(), &ports.SoakOptions{}), 3*time.Second)
	defer cancel()
	ex, _ := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "phone", DN: "100", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "peer", DN: "200", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	connectTransferWireCall(t, ctx, ex, "phone", "peer", "call")
	node := &GraphNode{CallID: "call", BuiltinAudio: "hello-en", Timeout: time.Hour, Data: map[string]any{"playbackMode": "loop"}}
	played := make(chan error, 1)
	go func() { played <- ex.executePlayAudio(ctx, "phone", node) }()
	peer := ex.sessions.dialogMedia("peer", "call").MediaSession()
	if _, err := peer.ReadRTPRawDeadline(make([]byte, 1500), time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeRelease(ctx, "peer", node); err != nil {
		t.Fatal(err)
	}
	if err := <-played; err == nil || !strings.Contains(err.Error(), "before") {
		t.Fatalf("early peer BYE must fail the hold rather than pass or wait for timeout: %v", err)
	}
}

func TestSoakCannotImpairOrdinaryDialog(t *testing.T) {
	ex, _, _ := playbackTestPeer(t)
	ctx := ports.WithSoak(t.Context(), &ports.SoakOptions{LossPercent: 100})
	node := &GraphNode{BuiltinAudio: "hello-en", Timeout: 60 * time.Millisecond, Data: map[string]any{"playbackMode": "loop", "measureRtp": false}}
	if err := ex.executePlayAudio(ctx, "p", node); err == nil || !strings.Contains(err.Error(), "loopback") {
		t.Fatalf("fault settings reached an ordinary dialog: %v", err)
	}
}
