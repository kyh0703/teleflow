package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/compiler"
)

func TestLoopbackPeerRoutesToAllocatedListenerOnWire(t *testing.T) {
	requireUDPNetworking(t)
	decoy, err := net.ListenUDP("udp", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer decoy.Close()
	decoyPort := decoy.LocalAddr().(*net.UDPAddr).Port

	graph, err := compiler.ParseScenario(fmt.Sprintf(`{"nodes":[
		{"id":"caller","type":"trunk","data":{"pbxHost":"127.0.0.1","pbxPort":"%d","loopbackPeerId":"receiver"}},
		{"id":"receiver","type":"trunk","data":{"pbxHost":"127.0.0.1"}}
	]}`, decoyPort))
	if err != nil {
		t.Fatal(err)
	}
	im := NewInstanceManager()
	t.Cleanup(func() { _ = im.Cleanup() })
	if err := im.CreateInstances(graph); err != nil {
		t.Fatal(err)
	}
	caller, err := im.GetInstance("caller")
	if err != nil {
		t.Fatal(err)
	}
	receiver, err := im.GetInstance("receiver")
	if err != nil {
		t.Fatal(err)
	}
	uri, err := im.ResolveOutboundNumber("caller", "200")
	if err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf("sip:200@127.0.0.1:%d", receiver.Port); receiver.Port <= 0 || receiver.Port == decoyPort || uri != want {
		t.Fatalf("resolved %q, want receiver's allocated address %q (not configured PBX port %d)", uri, want, decoyPort)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	if err := im.StartServing(ctx); err != nil {
		t.Fatal(err)
	}
	var recipient sip.Uri
	if err := sip.ParseUri(uri, &recipient); err != nil {
		t.Fatal(err)
	}
	dialog, err := caller.UA.NewDialog(recipient, diago.NewDialogOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer dialog.Close()
	var inviteErr error
	inviteDone := make(chan struct{})
	go func() {
		defer close(inviteDone)
		_, inviteErr = dialog.Invite(ctx, diago.InviteClientOptions{})
	}()
	defer func() {
		cancel()
		<-inviteDone
	}()

	select {
	case call := <-receiver.incomingCh:
		if got := call.dialog.InviteRequest.Recipient.User; got != "200" {
			t.Errorf("receiver got dialed user %q, want 200", got)
		}
		if err := call.dialog.Respond(sip.StatusBusyHere, "Busy Here", nil); err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatalf("receiver did not get the INVITE: %v", ctx.Err())
	}
	select {
	case <-inviteDone:
		var response *sipgo.ErrDialogResponse
		if !errors.As(inviteErr, &response) || response.Res.StatusCode != sip.StatusBusyHere {
			t.Fatalf("caller did not receive receiver's 486 response: %v", inviteErr)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}

func TestLoopbackPeerCanReuseAnExplicitPortAfterCleanup(t *testing.T) {
	requireUDPNetworking(t)
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
		"caller":   {Config: SipInstanceConfig{PBXHost: "127.0.0.1", LoopbackPeerID: "receiver"}},
		"receiver": {Config: SipInstanceConfig{PBXHost: "127.0.0.1"}},
	}}
	im := NewInstanceManager()
	t.Cleanup(func() { _ = im.Cleanup() })
	if err := im.CreateInstances(graph); err != nil {
		t.Fatal(err)
	}
	receiver, err := im.GetInstance("receiver")
	if err != nil {
		t.Fatal(err)
	}
	if err := im.Cleanup(); err != nil {
		t.Fatal(err)
	}

	cfg := &graph.Instances["receiver"].Config
	cfg.UseCustomLocalEndpoint = true
	cfg.LocalIP = "127.0.0.1"
	cfg.LocalPort = receiver.Port
	if err := im.CreateInstances(graph); err != nil {
		t.Fatal(err)
	}
	target, err := im.ResolveOutboundNumber("caller", "200")
	if err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf("sip:200@127.0.0.1:%d", receiver.Port); target != want {
		t.Fatalf("resolved %q, want explicit loopback endpoint %q", target, want)
	}
}
