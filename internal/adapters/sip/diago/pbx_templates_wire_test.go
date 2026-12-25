package diago

import (
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
	"github.com/icholy/digest"

	"teleflow/internal/app/registerprofile"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

func TestRegisterProfileCredentialsSwapOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	port := pbx.LocalAddr().(*net.UDPAddr).Port
	duration := 1
	built, err := templates.Build(templates.Request{
		Kind: templates.PBXOutgoing, Name: "REGISTER profile swap", Extension: "0200", TargetNumber: "3100",
		PBXInstanceID: "loopback-pbx", PBXHost: "127.0.0.1", PBXPort: port, Transport: "UDP", RegisterAuth: true, CallDurationSeconds: &duration,
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(built.FlowData, "authId") || strings.Contains(built.FlowData, "authPassword") || strings.Contains(built.FlowData, "profileId") {
		t.Fatal("stored flow contains a credential or profile reference")
	}
	engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
	type profile struct {
		account  domain.DNAccount
		interval int
	}
	profiles := map[string]profile{
		"11111111-1111-4111-8111-111111111111": {domain.DNAccount{AuthID: "alice", Password: "alice-pass"}, 120},
		"22222222-2222-4222-8222-222222222222": {domain.DNAccount{AuthID: "bob", Password: "bob-pass"}, 600},
		"33333333-3333-4333-8333-333333333333": {domain.DNAccount{AuthID: "0200", Password: "dn-pass"}, 300},
	}
	engine.SetRegisterProfileResolver(func(_ context.Context, workspaceID, profileID, revision string, dns []string) (domain.RegisterOverlay, error) {
		if workspaceID != "workspace" || revision == "" {
			return domain.RegisterOverlay{}, errors.New("unexpected profile scope")
		}
		selected, ok := profiles[profileID]
		if !ok {
			return domain.RegisterOverlay{}, errors.New("missing profile")
		}
		return registerOverlayLookup(selected.interval, map[string]domain.DNAccount{"0200": selected.account}, dns), nil
	})
	scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", built.Name, built.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	flowDigest := sha256.Sum256([]byte(scenario.FlowData))
	digestResponses := make([]string, 0, 3)
	for _, tc := range []struct {
		name, profileID, username, password string
		interval                            int
	}{
		{"profile-a", "11111111-1111-4111-8111-111111111111", "alice", "alice-pass", 120},
		{"profile-b", "22222222-2222-4222-8222-222222222222", "bob", "bob-pass", 600},
		{"dn-default", "33333333-3333-4333-8333-333333333333", "0200", "dn-pass", 300},
	} {
		t.Run(tc.name, func(t *testing.T) {
			runCtx, stop := context.WithTimeout(ctx, 5*time.Second)
			defer stop()
			approval := &ports.RegisterApproval{
				WorkspaceID: "workspace",
				FlowSHA256:  hex.EncodeToString(flowDigest[:]),
				ProfileID:   tc.profileID,
				Revision:    "revision-" + tc.name,
			}
			engine.SetContext(ports.WithRegisterApproval(ports.WithLiveRTP(runCtx), approval))
			started := make(chan error, 1)
			go func() { started <- engine.StartScenario(scenario.ID) }()
			initial, remote := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			if initial.From().Address.User != "0200" || initial.To().Address.User != "0200" ||
				initial.Contact() == nil || initial.Contact().Address.User != "0200" ||
				headerValue(initial.GetHeader("Expires")) != fmt.Sprint(tc.interval) {
				t.Fatalf("initial REGISTER changed DN or expiry: %s", initial)
			}
			challenge := sip.NewResponseFromRequest(initial, 401, "Unauthorized", nil)
			challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="`+tc.name+`-nonce", algorithm=MD5`))
			writePRACKWire(t, pbx, remote, challenge)
			register, remote := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			parsed, parseErr := digest.ParseCredentials(headerValue(register.GetHeader("Authorization")))
			hash := func(text string) string { return fmt.Sprintf("%x", md5.Sum([]byte(text))) }
			nonce := tc.name + "-nonce"
			expected := hash(hash(tc.username+":pbx:"+tc.password) + ":" + nonce + ":" + hash("REGISTER:"+register.Recipient.String()))
			if parseErr != nil || parsed.Username != tc.username || parsed.Response != expected ||
				register.CallID().Value() != initial.CallID().Value() || register.CSeq().SeqNo <= initial.CSeq().SeqNo ||
				register.From().Address.User != "0200" || register.To().Address.User != "0200" ||
				register.Contact() == nil || register.Contact().Address.User != "0200" ||
				headerValue(register.GetHeader("Expires")) != fmt.Sprint(tc.interval) {
				t.Fatalf("profile did not supply the selected Digest credentials and expiry: %v", parseErr)
			}
			digestResponses = append(digestResponses, expected)
			writePRACKWire(t, pbx, remote, sip.NewResponseFromRequest(register, 200, "OK", nil))
			invite, inviteRemote := readCorrelationWireRequest(t, pbx, sip.INVITE)
			if invite.From().Address.User != "0200" || invite.Recipient.User != "3100" {
				t.Fatalf("profile changed scenario-owned caller or target: %s", invite)
			}
			answer := sip.NewResponseFromRequest(invite, 200, "OK", nil)
			answer.AppendHeader(&sip.ContactHeader{Address: invite.Recipient})
			answer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
			answer.SetBody([]byte(wsAudioSDP))
			writePRACKWire(t, pbx, inviteRemote, answer)
			ack, _ := readCorrelationWireRequest(t, pbx, sip.ACK)
			if ack.CallID().Value() != invite.CallID().Value() {
				t.Fatal("ACK belongs to a different dialog")
			}
			bye, byeRemote := readCorrelationWireRequest(t, pbx, sip.BYE)
			if bye.CallID().Value() != invite.CallID().Value() {
				t.Fatal("BYE belongs to a different dialog")
			}
			writePRACKWire(t, pbx, byeRemote, sip.NewResponseFromRequest(bye, 200, "OK", nil))
			unregister, unregRemote := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			if unregister.CallID().Value() != register.CallID().Value() || headerValue(unregister.GetHeader("Expires")) != "0" ||
				unregister.Contact() == nil || unregister.Contact().Address.String() != register.Contact().Address.String() {
				t.Fatal("profile swap did not unregister the exact contact")
			}
			writePRACKWire(t, pbx, unregRemote, sip.NewResponseFromRequest(unregister, 200, "OK", nil))
			if err := <-started; err != nil {
				t.Fatal(err)
			}
			engine.mu.Lock()
			done := engine.runDone
			engine.mu.Unlock()
			if done != nil {
				select {
				case <-done:
				case <-runCtx.Done():
					t.Fatalf("scenario did not finish after the call ended: %v", runCtx.Err())
				}
			}
			if engine.IsRunning() {
				t.Fatal("scenario remained running after the call ended")
			}
		})
	}
	persisted, err := repo.LoadScenario(ctx, scenario.ID)
	if err != nil || persisted.FlowData != scenario.FlowData {
		t.Fatalf("profile swaps changed persisted flow: %v", err)
	}
	startedEvents := events.GetEventsByName("scenario:started")
	if len(startedEvents) != 3 {
		t.Fatalf("scenario started events = %d, want 3", len(startedEvents))
	}
	var scenarioRevision string
	for _, event := range startedEvents {
		revision, ok := event.Data["scenarioRevision"].(string)
		if !ok || revision == "" {
			t.Fatalf("scenario start omitted stored revision: %+v", event.Data)
		}
		if scenarioRevision != "" && revision != scenarioRevision {
			t.Fatalf("profile swap changed scenario revision: %q != %q", scenarioRevision, revision)
		}
		scenarioRevision = revision
	}
	for _, event := range events.GetEventsByName(ports.EventActionLog) {
		payload := fmt.Sprint(event.Data)
		for _, private := range append([]string{"alice-pass", "bob-pass", "dn-pass"}, digestResponses...) {
			if strings.Contains(payload, private) {
				t.Fatal("runtime credential or Digest response reached scenario events")
			}
		}
	}
}

func TestRegisterProfileMissingApprovalDoesNotOpenSIPSocket(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	port := pbx.LocalAddr().(*net.UDPAddr).Port
	built, err := templates.Build(templates.Request{
		Kind: templates.PBXOutgoing, Name: "Missing profile", Extension: "0200", TargetNumber: "3100",
		PBXInstanceID: "loopback-pbx", PBXHost: "127.0.0.1", PBXPort: port, Transport: "UDP", RegisterAuth: true,
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	engine, repo, _ := newTestEngine(t, nextAvailableUDPPort(t))
	scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", built.Name, built.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	resolverCalls := 0
	engine.SetRegisterProfileResolver(func(_ context.Context, _, _, _ string, dns []string) (domain.RegisterOverlay, error) {
		resolverCalls++
		return registerOverlayLookup(120, map[string]domain.DNAccount{"0200": {AuthID: "alice", Password: "private"}}, dns), nil
	})
	engine.SetContext(ctx)
	if err := engine.StartScenario(scenario.ID); !errors.Is(err, registerprofile.ErrRequired) {
		t.Fatalf("missing approval error = %v", err)
	}
	if engine.IsRunning() || resolverCalls != 0 {
		t.Fatalf("unapproved run started or resolved credentials: running=%v resolverCalls=%d", engine.IsRunning(), resolverCalls)
	}
	if err := pbx.SetReadDeadline(time.Now().Add(50 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := pbx.ReadFromUDP(make([]byte, 65535)); err == nil {
		t.Fatal("SIP request was sent before approval")
	} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
		t.Fatalf("unexpected packet check error: %v", err)
	}
}

func TestRegisterProfileApprovalHashMismatchDoesNotResolveOrOpenSocket(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	port := pbx.LocalAddr().(*net.UDPAddr).Port
	built, err := templates.Build(templates.Request{
		Kind: templates.PBXOutgoing, Name: "Stale profile approval", Extension: "0200", TargetNumber: "3100",
		PBXInstanceID: "loopback-pbx", PBXHost: "127.0.0.1", PBXPort: port, Transport: "UDP", RegisterAuth: true,
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	engine, repo, _ := newTestEngine(t, nextAvailableUDPPort(t))
	scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", built.Name, built.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	resolverCalls := 0
	engine.SetRegisterProfileResolver(func(_ context.Context, _, _, _ string, dns []string) (domain.RegisterOverlay, error) {
		resolverCalls++
		return registerOverlayLookup(120, map[string]domain.DNAccount{"0200": {AuthID: "alice", Password: "private"}}, dns), nil
	})
	engine.SetContext(ports.WithRegisterApproval(ctx, &ports.RegisterApproval{
		WorkspaceID: "workspace",
		FlowSHA256:  "wrong-digest",
		ProfileID:   "11111111-1111-4111-8111-111111111111",
		Revision:    "revision",
	}))
	if err := engine.StartScenario(scenario.ID); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("stale flow approval error = %v", err)
	}
	if engine.IsRunning() || resolverCalls != 0 {
		t.Fatalf("stale approval started or resolved credentials: running=%v resolverCalls=%d", engine.IsRunning(), resolverCalls)
	}
	if err := pbx.SetReadDeadline(time.Now().Add(50 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := pbx.ReadFromUDP(make([]byte, 65535)); err == nil {
		t.Fatal("SIP request was sent for a stale flow")
	} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
		t.Fatalf("unexpected packet check error: %v", err)
	}
}

func TestPBXRegisteredTemplateOnWire(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		kind, target string
		denied       bool
	}{
		{"pbx-outgoing", "3100", false},
		{"pbx-incoming", "", false},
		{"pbx-outgoing", "3100", true},
	} {
		name := tc.kind
		if tc.denied {
			name += "/registration-denied"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			pbx := prackWireSocket(t, ctx)
			port := pbx.LocalAddr().(*net.UDPAddr).Port
			duration := 3
			built, err := templates.Build(templates.Request{
				Kind: tc.kind, Name: name, Extension: "200", TargetNumber: tc.target,
				PBXInstanceID: "loopback-pbx", PBXHost: "127.0.0.1", PBXPort: port, Transport: "UDP",
				RegisterAuth: true, RegisterIntervalSeconds: 720,
				CallDurationSeconds: &duration,
			}, 0)
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(built.FlowData, "wire-pass") || strings.Contains(built.FlowData, "authId") || strings.Contains(built.FlowData, "authPassword") {
				t.Fatal("saved template included inline credentials")
			}
			engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
			engine.SetRegisterProfileResolver(func(_ context.Context, _, _, _ string, dns []string) (domain.RegisterOverlay, error) {
				return registerOverlayLookup(720, map[string]domain.DNAccount{"200": {AuthID: "alice", Password: "wire-pass"}}, dns), nil
			})
			sum := sha256.Sum256([]byte(built.FlowData))
			approval := &ports.RegisterApproval{
				WorkspaceID: "test-workspace",
				FlowSHA256:  hex.EncodeToString(sum[:]),
				ProfileID:   "profile",
				Revision:    "revision",
			}
			engine.SetContext(ports.WithRegisterApproval(ports.WithLiveRTP(ctx), approval))
			scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", built.Name, built.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			started := make(chan error, 1)
			go func() {
				started <- engine.StartScenario(scenario.ID)
				close(started)
			}()
			defer func() {
				cancel()
				<-started
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			}()
			first, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			if first.To().Address.User != "200" || first.Contact() == nil || first.Contact().Address.User != "200" || first.Contact().Address.Host != addr.IP.String() || first.Contact().Address.Port != addr.Port || headerValue(first.GetHeader("Expires")) != "720" {
				t.Fatal("registration did not advertise the requested extension, listener and expiry")
			}
			challenge := sip.NewResponseFromRequest(first, 401, "Unauthorized", nil)
			challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="challenge", algorithm=MD5`))
			writePRACKWire(t, pbx, addr, challenge)
			reg, _ := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			credentials, err := digest.ParseCredentials(headerValue(reg.GetHeader("Authorization")))
			hash := func(text string) string { return fmt.Sprintf("%x", md5.Sum([]byte(text))) }
			want := hash(hash("alice:pbx:wire-pass") + ":challenge:" + hash("REGISTER:"+reg.Recipient.String()))
			if err != nil || credentials.Username != "alice" || credentials.Response != want || reg.CallID().Value() != first.CallID().Value() || reg.CSeq().SeqNo <= first.CSeq().SeqNo {
				t.Fatal("missing authenticated REGISTER retry for the configured account")
			}
			if tc.denied {
				writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(reg, 403, "Forbidden", nil))
				var denied *diago.RegisterResponseError
				if err := <-started; !errors.As(err, &denied) || denied.RegisterRes.StatusCode != 403 || engine.IsRunning() {
					t.Fatalf("registration denial must prevent scenario startup: %v", err)
				}
				return
			}
			writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(reg, 200, "OK", nil))
			if err := <-started; err != nil {
				t.Fatal(err)
			}
			var invite *sip.Request
			if tc.kind == "pbx-incoming" {
				invite = prackWireInvite(pbx, addr, "inbound-call")
				invite.Recipient = reg.Contact().Address
				invite.RemoveHeader("Supported")
				invite.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				invite.SetBody([]byte(wsAudioSDP))
				writePRACKWire(t, pbx, addr, invite)
				ring := readPRACKWireResponse(t, pbx, sip.INVITE, 180)
				answer := readPRACKWireResponse(t, pbx, sip.INVITE, 200)
				if ring.CallID().Value() != invite.CallID().Value() || answer.CallID().Value() != invite.CallID().Value() || len(answer.Body()) == 0 {
					t.Fatal("missing ringing or SDP answer on incoming call")
				}
				writePRACKWire(t, pbx, addr, prackWireRequest(invite, answer, sip.ACK, invite.CSeq().SeqNo, "incoming-ack"))
			} else {
				invite, addr = readCorrelationWireRequest(t, pbx, sip.INVITE)
				if invite.From().Address.User != "200" || invite.Recipient.User != "3100" || invite.Recipient.Port != port {
					t.Fatal("PBX received the wrong caller or destination")
				}
				answer := sip.NewResponseFromRequest(invite, 200, "OK", nil)
				answer.AppendHeader(&sip.ContactHeader{Address: invite.Recipient})
				answer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				answer.SetBody([]byte(wsAudioSDP))
				writePRACKWire(t, pbx, addr, answer)
				ack, _ := readCorrelationWireRequest(t, pbx, sip.ACK)
				if ack.CallID().Value() != invite.CallID().Value() {
					t.Fatal("ACK on wrong dialog")
				}
			}
			bye, remote := readCorrelationWireRequest(t, pbx, sip.BYE)
			var silentSince, silentFor int64
			for _, event := range events.GetEventsByName(ports.EventRTPTraffic) {
				data := event.Data
				if data["sipCallId"] != invite.CallID().Value() || data["final"] == true {
					continue
				}
				if data["rxActive"] != true || data["rxEnabled"] != true || data["received"] != uint64(0) {
					silentSince = 0
					continue
				}
				at := data["timestamp"].(int64)
				if silentSince == 0 {
					silentSince = at
				}
				silentFor = at - silentSince
				if silentFor >= 1000 {
					break
				}
			}
			if silentFor < 1000 {
				t.Fatal("silent PBX call ended before a live no-RX warning could appear")
			}
			if bye.CallID().Value() != invite.CallID().Value() || bye.CallID().Value() == reg.CallID().Value() {
				t.Fatal("call and registration dialogs were not independent")
			}
			writePRACKWire(t, pbx, remote, sip.NewResponseFromRequest(bye, 200, "OK", nil))
			last, remote := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			if last.CallID().Value() != reg.CallID().Value() || headerValue(last.GetHeader("Expires")) != "0" || last.Contact().Address.String() != reg.Contact().Address.String() {
				t.Fatal("did not unregister the original Contact")
			}
			writePRACKWire(t, pbx, remote, sip.NewResponseFromRequest(last, 200, "OK", nil))
			if !waitForEvent(t, events, EventCompleted, time.Second) {
				t.Fatalf("registered call failed: %v", events.GetEventsByName(EventFailed))
			}
		})
	}
}
