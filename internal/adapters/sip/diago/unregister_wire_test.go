package diago

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestRegisterCleanupPreservesOtherContactOnWire(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name                       string
		digest, interruptedRefresh bool
	}{
		{name: "without authentication"},
		{name: "digest after repeated refresh", digest: true},
		{name: "digest with refresh in flight", digest: true, interruptedRefresh: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			const dn, host = "4200", "127.0.0.1"
			ports := ringGroupLoopbackPorts(t)
			pbxUA := newSIPInfoTestUA(t)
			server, err := sipgo.NewServer(pbxUA)
			if err != nil {
				t.Fatal(err)
			}
			transport := func(port int) diago.DiagoOption {
				return diago.WithTransport(diago.Transport{Transport: "udp", BindHost: host, BindPort: port, ExternalHost: host, ExternalPort: port})
			}
			pbx := diago.NewDiago(pbxUA, diago.WithServer(server), transport(ports[0]))
			var mu sync.Mutex
			type binding struct {
				callID string
				cseq   uint32
				uri    sip.Uri
			}
			bindings := make(map[string]binding)
			expires := func(msg *sip.Request) bool {
				if val, ok := msg.Contact().Params.Get("expires"); ok {
					return val == "0"
				}
				return headerValue(msg.GetHeader("Expires")) == "0"
			}
			var blockRefresh bool
			refreshArrived := make(chan struct{}, 1)
			server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
				mu.Lock()
				defer mu.Unlock()
				respond := func(code int, reason string, headers ...sip.Header) {
					res := sip.NewResponseFromRequest(req, code, reason, nil)
					for _, header := range headers {
						res.AppendHeader(header)
					}
					_ = tx.Respond(res)
				}
				contact := req.Contact()
				if req.To().Address.User != dn || contact == nil || len(req.GetHeaders("Contact")) != 1 {
					respond(400, "Expected One Contact For Shared AoR")
					return
				}
				removing := expires(req)
				if blockRefresh && !removing && contact.Address.Port == ports[1] {
					select {
					case refreshArrived <- struct{}{}:
					default:
					}
					return
				}
				if tc.digest && req.GetHeader("Authorization") == nil {
					respond(401, "Unauthorized", sip.NewHeader("WWW-Authenticate", `Digest realm="loopback", nonce="register-test", algorithm=MD5`))
					return
				}
				key := contact.Address.String()
				callID, cseq := req.CallID().Value(), req.CSeq().SeqNo
				if old := bindings[key]; old.callID == callID && cseq <= old.cseq {
					respond(500, "Non-increasing CSeq")
					return
				}
				switch {
				case removing && contact.Address.Wildcard:
					clear(bindings)
				case removing:
					delete(bindings, key)
				default:
					bindings[key] = binding{callID, cseq, contact.Address}
				}
				respond(200, "OK")
			})
			if err := pbx.ServeBackground(ctx, func(*diago.DialogServerSession) {}); err != nil {
				t.Fatal(err)
			}
			config := SipInstanceConfig{
				ID: "teleflow", DN: dn, Register: true, RegisterAuth: tc.digest, AuthPassword: "loopback-secret",
				PBXHost: host, PBXPort: strconv.Itoa(ports[0]), PBXTransport: "UDP",
				UseCustomLocalEndpoint: true, LocalIP: host, LocalPort: ports[1],
			}
			im := NewInstanceManager()
			t.Cleanup(func() { _ = im.Cleanup() })
			if err := im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{config.ID: {Config: config}}}); err != nil {
				t.Fatal(err)
			}
			if err := im.StartServing(ctx); err != nil {
				t.Fatal(err)
			}
			phoneUA := newSIPInfoTestUA(t)
			phone := diago.NewDiago(phoneUA, transport(ports[2]))
			answered := make(chan error, 1)
			if err := phone.ServeBackground(ctx, func(dialog *diago.DialogServerSession) {
				_, err := dialog.Answer(diago.AnswerOptions{})
				answered <- err
				if err == nil {
					<-dialog.Context().Done()
				}
			}); err != nil {
				t.Fatal(err)
			}
			other := &ManagedInstance{Config: config, SIPUA: phoneUA, Port: ports[2]}
			recipient, opts, err := buildRegisterRecipient(config)
			if err != nil {
				t.Fatal(err)
			}
			phoneTx, err := newManagedRegisterTransaction(ctx, other, recipient, opts)
			if err != nil {
				t.Fatal(err)
			}
			defer phoneTx.Close()
			if err := phoneTx.Register(ctx); err != nil {
				t.Fatalf("register other phone: %v", err)
			}
			if _, err := im.StartRegistration(ctx, config.ID, false); err != nil {
				t.Fatal(err)
			}
			inst, err := im.GetInstance(config.ID)
			if err != nil {
				t.Fatal(err)
			}
			mu.Lock()
			before := len(bindings)
			mu.Unlock()
			if before != 2 {
				t.Fatalf("expected two contacts before cleanup, got %d", before)
			}
			if tc.digest {
				for range 2 {
					if err := inst.registerTx.Qualify(ctx); err != nil {
						t.Fatalf("refresh registration: %v", err)
					}
				}
			}
			var refreshDone chan error
			if tc.interruptedRefresh {
				mu.Lock()
				blockRefresh = true
				mu.Unlock()
				refreshDone = make(chan error, 1)
				refresh := inst.registerTx
				go func() { refreshDone <- refresh.Qualify(ctx) }()
				select {
				case <-refreshArrived:
				case <-ctx.Done():
					t.Fatal("refresh did not reach the registrar")
				}
			}
			if err := im.Cleanup(); err != nil {
				t.Fatalf("cleanup: %v", err)
			}
			if refreshDone != nil {
				select {
				case err := <-refreshDone:
					if !errors.Is(err, context.Canceled) {
						t.Fatalf("expected cleanup to cancel the in-flight refresh: %v", err)
					}
				case <-ctx.Done():
					t.Fatal("cleanup left a registration refresh running")
				}
			}
			mu.Lock()
			var remaining sip.Uri
			for _, entry := range bindings {
				remaining = entry.uri
			}
			count := len(bindings)
			mu.Unlock()
			if count != 1 || remaining.Port != ports[2] {
				t.Fatalf("expected only the other phone's routing binding after cleanup, got %d, last %s", count, remaining.String())
			}
			call, err := pbx.NewDialog(remaining, diago.NewDialogOptions{Transport: "udp"})
			if err != nil {
				t.Fatal(err)
			}
			defer call.Close()
			if _, err := call.Invite(ctx, diago.InviteClientOptions{}); err != nil {
				t.Fatalf("remaining registration could not receive a call: %v", err)
			}
			if err := call.Ack(ctx); err != nil {
				t.Fatal(err)
			}
			if err := <-answered; err != nil {
				t.Fatalf("other phone could not answer: %v", err)
			}
			if err := call.Hangup(ctx); err != nil {
				t.Fatal(err)
			}
		})
	}
}
