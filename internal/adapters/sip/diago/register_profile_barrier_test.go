package diago

import (
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/icholy/digest"

	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

func TestRegisterProfileWaitsForAllPhonesBeforeCalling(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	port := pbx.LocalAddr().(*net.UDPAddr).Port
	flowData := fmt.Sprintf(`{"nodes":[{"id":"phone-a","type":"phone","data":{"dn":"0200","pbxHost":"127.0.0.1","pbxPort":"%d","registerAuth":true}},{"id":"phone-b","type":"phone","data":{"dn":"0201","pbxHost":"127.0.0.1","pbxPort":"%d","registerAuth":true}},{"id":"dial","type":"command","data":{"sipInstanceId":"phone-a","command":"MakeCall","number":"3100","timeout":1000}}],"edges":[{"source":"phone-a","target":"dial"}]}`, port, port)
	engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
	scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", "Two REGISTER phones", flowData)
	if err != nil {
		t.Fatal(err)
	}
	flowDigest := sha256.Sum256([]byte(scenario.FlowData))
	type account struct {
		domain.DNAccount
		Interval int
	}
	credentialsByDN := map[string]account{
		"0200": {domain.DNAccount{AuthID: "alice", Password: "alice-pass"}, 120},
		"0201": {domain.DNAccount{AuthID: "bob", Password: "bob-pass"}, 120},
	}
	resolverCalls := 0
	engine.SetRegisterProfileResolver(func(_ context.Context, workspaceID, profileID, revision string, dns []string) (domain.RegisterOverlay, error) {
		resolverCalls++
		if workspaceID != "workspace" || profileID != "11111111-1111-4111-8111-111111111111" || revision != "revision" {
			return domain.RegisterOverlay{}, fmt.Errorf("invalid resolver scope")
		}
		accounts := make(map[string]domain.DNAccount, len(credentialsByDN))
		for dn, credentials := range credentialsByDN {
			accounts[dn] = credentials.DNAccount
		}
		return registerOverlayLookup(120, accounts, dns), nil
	})
	engine.SetContext(ports.WithRegisterApproval(ctx, &ports.RegisterApproval{
		WorkspaceID: "workspace",
		FlowSHA256:  hex.EncodeToString(flowDigest[:]),
		ProfileID:   "11111111-1111-4111-8111-111111111111",
		Revision:    "revision",
	}))
	started := make(chan error, 1)
	go func() { started <- engine.StartScenario(scenario.ID) }()

	registeredContacts := make(map[string]string, 2)
	for index := range 2 {
		initial, remote := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		dn := initial.To().Address.User
		credentials, ok := credentialsByDN[dn]
		if !ok {
			t.Fatalf("unexpected registered DN %q", dn)
		}
		if _, duplicate := registeredContacts[dn]; duplicate {
			t.Fatalf("REGISTER repeated for DN %q before both phones completed", dn)
		}
		if initial.From().Address.User != dn || initial.Contact() == nil || initial.Contact().Address.User != dn ||
			headerValue(initial.GetHeader("Expires")) != fmt.Sprint(credentials.Interval) {
			t.Fatalf("REGISTER identity or expiry changed for %s: %s", dn, initial)
		}
		challenge := sip.NewResponseFromRequest(initial, 401, "Unauthorized", nil)
		nonce := fmt.Sprintf("phone-%d", index)
		challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="`+nonce+`", algorithm=MD5`))
		writePRACKWire(t, pbx, remote, challenge)
		register, remote := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		parsed, parseErr := digest.ParseCredentials(headerValue(register.GetHeader("Authorization")))
		hash := func(text string) string { return fmt.Sprintf("%x", md5.Sum([]byte(text))) }
		want := hash(hash(credentials.AuthID+":pbx:"+credentials.Password) + ":" + nonce + ":" + hash("REGISTER:"+register.Recipient.String()))
		if parseErr != nil || parsed.Username != credentials.AuthID || parsed.Response != want ||
			register.CallID().Value() != initial.CallID().Value() || register.CSeq().SeqNo <= initial.CSeq().SeqNo {
			t.Fatalf("wrong profile credentials for %s: %v", dn, parseErr)
		}
		registeredContacts[dn] = register.Contact().Address.String()
		if index == 1 {
			if err := pbx.SetReadDeadline(time.Now().Add(50 * time.Millisecond)); err != nil {
				t.Fatal(err)
			}
			var packet [4096]byte
			if n, _, err := pbx.ReadFromUDP(packet[:]); err == nil {
				message, parseErr := sip.ParseMessage(packet[:n])
				if parseErr != nil {
					t.Fatal(parseErr)
				}
				if request, ok := message.(*sip.Request); ok && request.Method == sip.INVITE {
					t.Fatal("scenario call started before the second REGISTER was accepted")
				}
				t.Fatalf("unexpected SIP packet while second REGISTER was pending: %s", message)
			} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
				t.Fatalf("check while second REGISTER was pending: %v", err)
			}
			if err := pbx.SetReadDeadline(time.Now().Add(8 * time.Second)); err != nil {
				t.Fatal(err)
			}
		}
		writePRACKWire(t, pbx, remote, sip.NewResponseFromRequest(register, 200, "OK", nil))
	}

	invite, inviteRemote := readCorrelationWireRequest(t, pbx, sip.INVITE)
	if invite.From().Address.User != "0200" || invite.Recipient.User != "3100" {
		t.Fatalf("scenario call changed DN or target after registration: %s", invite)
	}
	writePRACKWire(t, pbx, inviteRemote, sip.NewResponseFromRequest(invite, 486, "Busy Here", nil))
	unregistered := make(map[string]struct{}, 2)
	acknowledged := false
	for len(unregistered) != 2 || !acknowledged {
		var packet [8192]byte
		n, remote, err := pbx.ReadFromUDP(packet[:])
		if err != nil {
			t.Fatalf("read cleanup request: %v", err)
		}
		message, err := sip.ParseMessage(packet[:n])
		if err != nil {
			t.Fatal(err)
		}
		request, ok := message.(*sip.Request)
		if !ok {
			t.Fatalf("expected a cleanup request, got %s", message)
		}
		if request.Method == sip.ACK && request.CallID().Value() == invite.CallID().Value() && !acknowledged {
			acknowledged = true
			continue
		}
		dn := request.To().Address.User
		if _, ok := registeredContacts[dn]; !ok || request.Method != sip.REGISTER || headerValue(request.GetHeader("Expires")) != "0" ||
			request.Contact() == nil || request.Contact().Address.String() != registeredContacts[dn] {
			t.Fatalf("cleanup did not unregister the exact DN contact: %s", request)
		}
		unregistered[dn] = struct{}{}
		writePRACKWire(t, pbx, remote, sip.NewResponseFromRequest(request, 200, "OK", nil))
	}
	if err := <-started; err != nil {
		t.Fatalf("scenario start failed: %v", err)
	}
	if resolverCalls != 1 {
		t.Fatalf("one profile was resolved %d times for two phones", resolverCalls)
	}
	engine.mu.Lock()
	done := engine.runDone
	engine.mu.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-ctx.Done():
			t.Fatalf("scenario cleanup did not finish: %v", ctx.Err())
		}
	}
	if engine.IsRunning() {
		t.Fatal("scenario remained running after failed call cleanup")
	}
	reports := registerOverlayReports(t, events, []string{"alice-pass", "bob-pass", "phone-0", "phone-1"})
	for id, dn := range map[string]string{"phone-a": "0200", "phone-b": "0201"} {
		requireRegisterOverlayTotals(t, reports[id], 1, 1, 0)
		requireRegisterOverlayItem(t, reports[id], map[string]any{
			"dn": dn, "status": "registered", "code": 200, "reason": "", "authUser": credentialsByDN[dn].AuthID,
			"registrar": fmt.Sprintf("127.0.0.1:%d", port), "expires": 120,
		})
	}
}
