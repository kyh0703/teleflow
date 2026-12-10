package diago

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
)

func TestRoutingHeaderCheckOnForwardedUDPInvite(t *testing.T) {
	requireUDPNetworking(t)
	const timeout = 4 * time.Second
	for _, tc := range []struct {
		name, dialed string
		wantPassed   bool
	}{
		{"forwarded history", "4001", true},
		{"history only in successful response", "4999", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(ports.WithRoutingHeaderChecks(ports.WithLinkMarkers(t.Context())), timeout)
			defer cancel()
			port := nextAvailableUDPPort(t)
			ex, events := newCorrelationWireExecutor(t, ctx, port,
				SipInstanceConfig{ID: "caller", DN: "1001"}, SipInstanceConfig{ID: "receiver", DN: "4002"})
			receiver, err := ex.im.GetInstance("receiver")
			if err != nil {
				t.Fatal(err)
			}
			target := sip.Uri{Scheme: "sip", User: "4002", Host: "127.0.0.1", Port: receiver.Port}
			pbx := diago.NewDiago(newSIPInfoTestUA(t), diago.WithTransport(diago.Transport{
				Transport: "udp", BindHost: "127.0.0.1", BindPort: port, ExternalHost: "127.0.0.1", ExternalPort: port,
			}))
			forwarded := make(chan error, 1)
			if err := pbx.ServeBackground(ctx, func(caller *diago.DialogServerSession) {
				forwarded <- forwardRoutingHeaderInvite(ctx, pbx, caller, target)
			}); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeMakeCall(ctx, "caller", &GraphNode{Number: tc.dialed}); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeIncoming(ctx, "receiver", &GraphNode{}, timeout); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeAnswer(ctx, "receiver", &GraphNode{}); err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-forwarded:
				if err != nil {
					t.Fatal(err)
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			if err := ex.executeConnected(ctx, "caller", &GraphNode{}, timeout); err != nil {
				t.Fatal(err)
			}
			rule, err := sipcheck.Parse("LINK caller -> receiver BY TOKEN TO 4002 WHERE RX HISTORY-INFO FIRST 4001; RX P-ASSERTED-IDENTITY = +8220000; RX PRIVACY HAS id; RX FROM SAME")
			if err != nil {
				t.Fatal(err)
			}
			tracker := sipcheck.NewTracker([]sipcheck.Expectation{rule}, false)
			for _, event := range events.GetEventsByName(EventActionLog) {
				tracker.Observe(event.Data)
			}
			result := tracker.Finish("completed", "", nil)
			if result.Passed != tc.wantPassed || len(result.CallChecks) != 1 {
				t.Fatalf("routing check passed = %v, want %v: %+v", result.Passed, tc.wantPassed, result.CallChecks)
			}
			check := result.CallChecks[0]
			if check.Calls != 1 || len(check.Links) != 1 || check.Links[0].OutboundCallID == check.Links[0].InboundCallID {
				t.Fatalf("expected one exact pair of distinct B2BUA legs: %+v", check)
			}
		})
	}
}

func forwardRoutingHeaderInvite(ctx context.Context, pbx *diago.Diago, caller *diago.DialogServerSession, target sip.Uri) error {
	receiver, err := pbx.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		return err
	}
	defer receiver.Close()
	history := sip.NewHeader("History-Info", "<sip:4001@127.0.0.1>;index=1, <sip:4002@127.0.0.1>;index=1.1")
	options := diago.InviteClientOptions{Headers: []sip.Header{
		sip.NewHeader("P-Asserted-Identity", "<tel:+8220000>"),
		sip.NewHeader("Privacy", "ID;user"),
	}}
	options.WithCaller("", caller.FromUser(), "127.0.0.1")
	for _, header := range caller.InviteRequest.GetHeaders(wireCorrelationHeader) {
		options.Headers = append(options.Headers, sip.HeaderClone(header))
	}
	withHistory := caller.InviteRequest.Recipient.User == "4001"
	if withHistory {
		options.Headers = append(options.Headers, history)
	}
	if _, err := receiver.Invite(ctx, options); err != nil {
		return fmt.Errorf("forward INVITE: %w", err)
	}
	if err := receiver.Ack(ctx); err != nil {
		return fmt.Errorf("ACK receiver: %w", err)
	}
	headers := []sip.Header{sip.NewHeader("Content-Type", "application/sdp")}
	if !withHistory {
		headers = append(headers, history)
	}
	return caller.Respond(sip.StatusOK, "OK", receiver.InviteResponse.Body(), headers...)
}
