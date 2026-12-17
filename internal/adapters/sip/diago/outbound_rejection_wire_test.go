package diago

import (
	"context"
	"errors"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type connectedWaitContext struct {
	context.Context
	entered chan struct{}
	once    sync.Once
}

func (c *connectedWaitContext) Done() <-chan struct{} {
	c.once.Do(func() { close(c.entered) })
	return c.Context.Done()
}

func TestConnectedReturnsOriginalRejectionOnWire(t *testing.T) {
	for _, waitFirst := range []bool{true, false} {
		name := "rejection before Connected"
		if waitFirst {
			name = "rejection during Connected"
		}
		t.Run(name, func(t *testing.T) {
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
			ex, events := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port, SipInstanceConfig{ID: "caller", DN: "1001"})
			if err := ex.executeMakeCall(ctx, "caller", &GraphNode{Number: "600"}); err != nil {
				t.Fatal(err)
			}
			invite, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
			result := make(chan error, 1)
			startWaiter := func() {
				waitCtx := &connectedWaitContext{Context: ctx, entered: make(chan struct{})}
				go func() { result <- ex.executeConnected(waitCtx, "caller", &GraphNode{}, 400*time.Millisecond) }()
				if waitFirst {
					select {
					case <-waitCtx.entered:
					case <-ctx.Done():
						t.Fatal("Connected did not start waiting")
					}
				}
			}
			if waitFirst {
				startWaiter()
			}
			busy := sip.NewResponseFromRequest(invite, sip.StatusBusyHere, "Busy Here", nil)
			if _, err := peer.WriteToUDP([]byte(busy.String()), addr); err != nil {
				t.Fatal(err)
			}
			ack, _ := readCorrelationWireRequest(t, peer, sip.ACK)
			if ack.CallID().Value() != invite.CallID().Value() {
				t.Fatal("486 was not acknowledged on the rejected call")
			}
			if !waitFirst {
				waitRemoteAnswerLog(t, events, "MakeCall setup failed:", time.Second)
				startWaiter()
			}
			select {
			case err := <-result:
				var response *sipgo.ErrDialogResponse
				if !errors.As(err, &response) || response.Res.StatusCode != sip.StatusBusyHere {
					t.Fatalf("Connected returned %v, want the original SIP 486", err)
				}
			case <-ctx.Done():
				t.Fatal("Connected did not return after the final response")
			}
		})
	}
}
