package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

const tlsDisconnectMarker = "/tmp/teleflow-sip-tls-disconnected"

type natRegisterKey struct {
	callID string
	cseq   uint32
}

func probeAsteriskNATTLSDisconnect(t *testing.T, ctx context.Context, ex *Executor, events *TestEventEmitter, config SipInstanceConfig, first natDialogCall, contacts *sync.Map, registerErrors <-chan error) sipNATTLSDisconnectResult {
	t.Helper()
	const (
		activeEcho = "TLS disconnect active echo"
		activeBYE  = "TLS disconnect active BYE"
		newCall    = "TLS disconnect new incoming"
		frames     = 40
	)
	original := first.media.RTPSession()
	originalLocal := original.Sess.Laddr.AddrPort()
	originalRemote := original.Sess.RTPRemoteAddr()
	originalCookie := natRebindSocketCookie(t, original.Sess)
	requireOriginalMedia := func() {
		t.Helper()
		dialog, m := ex.sessions.dialogWithMedia(config.ID, callIDOrDefault(first.node))
		if dialog != first.dialog || m != first.media || dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed {
			t.Fatalf("%s: original dialog is no longer confirmed", activeEcho)
		}
		if m.RTPSession() != original || original.Sess.Laddr.AddrPort() != originalLocal ||
			original.Sess.SecureRTP != 1 || natRebindSocketCookie(t, original.Sess) != originalCookie {
			t.Fatalf("%s: original secure RTP session or socket changed", activeEcho)
		}
		remote := original.Sess.RTPRemoteAddr()
		if remote.AddrPort() != originalRemote.AddrPort() {
			t.Fatalf("%s: original PBX RTP endpoint changed", activeEcho)
		}
	}
	requireOriginalMedia()
	if _, err := os.Lstat(tlsDisconnectMarker); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("TLS disconnect marker: marker path must be absent before the cut")
	}
	baseline := latestNATRegisterOK(events, config, contacts, 0, natRegisterKey{})
	if baseline.callID == "" {
		t.Fatal("TLS disconnect REGISTER refresh: missing initial REGISTER/200 for the advertised contact")
	}
	if _, err := fmt.Printf("SIP_TLS_DROP_READY %d\n", first.sourcePort); err != nil {
		t.Fatal("TLS disconnect marker: could not announce cut readiness")
	}
	waitForTLSDisconnectMarker(t, ctx)
	postCut := natEventOffset(events)

	requireOriginalMedia()
	matched := measureNATRebindEcho(t, ctx, first.media, original.Sess, activeEcho, 1510, frames)
	if matched != frames {
		t.Fatalf("%s: matched %d/%d frames", activeEcho, matched, frames)
	}
	requireOriginalMedia()
	waitForTLSNATRegisterRefresh(t, ctx, events, config, contacts, registerErrors, postCut, baseline)
	releaseIncomingNATCall(t, ctx, ex, events, config, first, activeBYE)

	if _, err := fmt.Println("SIP_TLS_READY_NEW_CALL"); err != nil {
		t.Fatalf("%s: could not announce second-call readiness", newCall)
	}
	t.Logf("%s: waiting for a fresh TLS INVITE and SRTP echo", newCall)
	second := acceptIncomingNATCall(t, ctx, ex, config, first.callID, 0)
	_, newEcho := sampleNATCall(t, ctx, second, true, 2310)
	releaseIncomingNATCall(t, ctx, ex, events, config, second, newCall)
	return sipNATTLSDisconnectResult{
		ActiveEchoFrames: matched, ActiveDialogReleased: true, RegisterRefreshed: true,
		NewIncomingEchoFrames: newEcho, NewIncomingReleased: true,
	}
}

func waitForTLSDisconnectMarker(t *testing.T, parent context.Context) {
	t.Helper()
	ctx, cancel := context.WithTimeout(parent, 6*time.Second)
	defer cancel()
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	for {
		info, err := os.Lstat(tlsDisconnectMarker)
		if err == nil {
			if !info.Mode().IsRegular() {
				t.Fatal("TLS disconnect marker: expected a regular file")
			}
			return
		}
		if !errors.Is(err, os.ErrNotExist) {
			t.Fatal("TLS disconnect marker: could not inspect the cut marker")
		}
		select {
		case <-ctx.Done():
			t.Fatalf("TLS disconnect marker: %v", ctx.Err())
		case <-ticker.C:
		}
	}
}

func natEventOffset(events *TestEventEmitter) int {
	events.mu.Lock()
	defer events.mu.Unlock()
	return len(events.events)
}

func latestNATRegisterOK(events *TestEventEmitter, config SipInstanceConfig, contacts *sync.Map, offset int, baseline natRegisterKey) natRegisterKey {
	events.mu.Lock()
	defer events.mu.Unlock()
	var sent, accepted natRegisterKey
	for _, event := range events.events[offset:] {
		if event.Name != EventActionLog || event.Data["source"] != "sip" || event.Data["instanceId"] != config.ID {
			continue
		}
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if msg["method"] != "REGISTER" || msg["from"] != config.DN {
			continue
		}
		callID, _ := msg["callId"].(string)
		seq, seqOK := msg["cseq"].(uint32)
		if callID == "" || !seqOK || (baseline.callID != "" && (callID != baseline.callID || seq <= baseline.cseq)) {
			continue
		}
		key := natRegisterKey{callID: callID, cseq: seq}
		switch {
		case msg["direction"] == "sent" && msg["messageType"] == "request":
			if _, ok := contacts.Load(key); ok {
				sent = key
			}
		case msg["direction"] == "received" && msg["messageType"] == "response" && msg["responseCode"] == sip.StatusOK:
			if sent == key && msg["to"] == config.DN {
				accepted = key
			}
		}
	}
	return accepted
}

func waitForTLSNATRegisterRefresh(t *testing.T, ctx context.Context, events *TestEventEmitter, config SipInstanceConfig, contacts *sync.Map, registerErrors <-chan error, offset int, baseline natRegisterKey) {
	t.Helper()
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		if latestNATRegisterOK(events, config, contacts, offset, baseline).callID != "" {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatalf("TLS disconnect REGISTER refresh: no new matching REGISTER/200: %v", ctx.Err())
		case err := <-registerErrors:
			var rejected *diago.RegisterResponseError
			var networkError net.Error
			switch {
			case errors.As(err, &rejected):
				t.Fatalf("TLS disconnect REGISTER refresh: SIP %d", rejected.StatusCode())
			case errors.Is(err, syscall.ECONNREFUSED):
				t.Fatal("TLS disconnect REGISTER refresh: connection refused")
			case errors.Is(err, syscall.ECONNRESET):
				t.Fatal("TLS disconnect REGISTER refresh: connection reset")
			case errors.Is(err, sip.ErrTransactionTimeout) || (errors.As(err, &networkError) && networkError.Timeout()):
				t.Fatal("TLS disconnect REGISTER refresh: timed out")
			default:
				t.Fatal("TLS disconnect REGISTER refresh: managed registration loop stopped without a matching REGISTER/200")
			}
		case <-ticker.C:
		}
	}
}
