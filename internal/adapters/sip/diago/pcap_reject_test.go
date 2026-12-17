package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/compiler"
)

func TestPCAPRejectRequiresExactFinalResponse(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	deadline, _ := ctx.Deadline()
	if err := peer.SetReadDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	ex, _ := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port, SipInstanceConfig{ID: "caller", DN: "100"})
	if err := ex.executeMakeCall(ctx, "caller", &GraphNode{Number: "200"}); err != nil {
		t.Fatal(err)
	}
	invite, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
	want := &GraphNode{Type: "event", Event: "Disconnected", ResponseCode: 408, Timeout: 20 * time.Millisecond}
	if err := ex.executeEvent(ctx, "caller", want); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("local timeout mistaken for SIP 408: %v", err)
	}
	canceled, stop := context.WithCancel(ctx)
	stop()
	if err := ex.executeEvent(canceled, "caller", want); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation while waiting for rejection, got %v", err)
	}
	busy := sip.NewResponseFromRequest(invite, 486, "Busy Here", nil)
	if _, err := peer.WriteToUDP([]byte(busy.String()), addr); err != nil {
		t.Fatal(err)
	}
	ack, _ := readCorrelationWireRequest(t, peer, sip.ACK)
	if ack.CallID().Value() != invite.CallID().Value() {
		t.Fatal("ACK was not for the rejected INVITE")
	}
	want.Timeout = time.Second
	err = ex.executeEvent(ctx, "caller", want)
	var mismatch *sipgo.ErrDialogResponse
	if !errors.As(err, &mismatch) || mismatch.Res.StatusCode != 486 || !strings.Contains(err.Error(), "408") {
		t.Fatalf("expected mismatch with original SIP 486 and requested 408, got %v", err)
	}
	want.ResponseCode = 486
	if err := ex.executeEvent(ctx, "caller", want); err != nil {
		t.Fatalf("lost final response after dialog cleanup: %v", err)
	}
}

func TestPCAPAnswerCannotSatisfyExpectedRejection(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, _ := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "100"},
		SipInstanceConfig{ID: "receiver", DN: "200"})
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	want := &GraphNode{Event: "Disconnected", ResponseCode: 486, CallID: "primary", Timeout: time.Second}
	if err := ex.executeEvent(ctx, "caller", want); err == nil || !strings.Contains(err.Error(), "486") || errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected an immediate mismatch on answer, got %v", err)
	}
	if err := ex.executeRelease(ctx, "caller", &GraphNode{CallID: "primary"}); err != nil {
		t.Fatal(err)
	}
}

func TestPCAPInvalidRejectionExpectation(t *testing.T) {
	for _, fields := range []string{
		`"event":"Disconnected","expectedRejectCode":399`,
		`"event":"Disconnected","expectedRejectCode":700`,
		`"event":"Disconnected","expectedRejectCode":486.5`,
		`"event":"Disconnected","expectedRejectCode":"486"`,
		`"event":"Disconnected","expectedRejectCode":486,"requireCancel":true`,
		`"event":"Connected","expectedRejectCode":486`,
	} {
		data := fmt.Sprintf(`{"nodes":[{"id":"a","type":"trunk","data":{"pbxHost":"127.0.0.1"}},{"id":"wait","type":"event","data":{%s}}],"edges":[{"source":"a","target":"wait"}]}`, fields)
		if _, err := compiler.ParseScenario(data); err == nil || !strings.Contains(err.Error(), "expectedRejectCode") {
			t.Errorf("invalid rejection assertion %s: %v", fields, err)
		}
	}
}
