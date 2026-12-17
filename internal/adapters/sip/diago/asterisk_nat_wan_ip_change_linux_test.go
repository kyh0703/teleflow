package diago

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

type sipNATWANResult struct {
	Transport           string `json:"transport"`
	ActiveDirection     string `json:"activeDirection"`
	OldWANIP            string `json:"oldWanIp"`
	NewWANIP            string `json:"newWanIp"`
	OldContact          string `json:"oldContact"`
	NewContact          string `json:"newContact"`
	BeforeEchoFrames    int    `json:"beforeEchoFrames"`
	UnchangedEchoFrames int    `json:"unchangedEchoFrames"`
	StaleRegistered     bool   `json:"staleRegistered"`
	StaleIncoming       bool   `json:"staleIncoming"`
	ActiveEchoFrames    int    `json:"activeEchoFrames"`
	ActiveReleased      bool   `json:"activeReleased"`
	ActiveLocalRTPPort  int    `json:"activeLocalRtpPort"`
	ActiveRemoteRTPPort int    `json:"activeRemoteRtpPort"`
	NewEchoFrames       int    `json:"newEchoFrames"`
	NewIncomingReleased bool   `json:"newIncomingReleased"`
	NewLocalRTPPort     int    `json:"newLocalRtpPort"`
	NewRemoteRTPPort    int    `json:"newRemoteRtpPort"`
}

func TestAsteriskIncomingNATWANIPChange(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_LINUX_NAT") != "1" {
		t.Skip("run with task test:sip:nat:incoming:ip-change")
	}
	runAsteriskNATWANIPChange(t, "incoming", false)
}

func TestAsteriskOutgoingNATWANIPChange(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_LINUX_NAT") != "1" {
		t.Skip("run with task test:sip:nat:outgoing:ip-change")
	}
	runAsteriskNATWANIPChange(t, "outgoing", false)
}

func TestAsteriskProxyNATWANIPChange(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_LINUX_NAT") != "1" {
		t.Skip("run with task test:sip:nat:proxy:ip-change")
	}
	runAsteriskNATWANIPChange(t, "outgoing", true)
}

func runAsteriskNATWANIPChange(t *testing.T, direction string, viaProxy bool) {
	t.Helper()
	outgoing := direction == "outgoing"
	client := sipNATPrivateAddr(t, "TELEFLOW_NAT_CLIENT_IP")
	pbx := sipNATPrivateAddr(t, "TELEFLOW_NAT_PBX_IP")
	oldWAN := sipNATPrivateAddr(t, "TELEFLOW_NAT_WAN_IP")
	newWAN := sipNATPrivateAddr(t, "TELEFLOW_NAT_NEW_WAN_IP")
	if client == pbx || client == oldWAN || client == newWAN || pbx == oldWAN || pbx == newWAN || oldWAN == newWAN {
		t.Fatal("WAN IP change baseline: expected distinct client, PBX and WAN addresses")
	}

	for _, tc := range []struct {
		transport, dn, pbxPort string
		proxyPort              uint16
		localPort, publicPort  int
	}{
		{"udp", "1000", "5060", 5070, 15060, 26060},
		{"tls", "9900", "5061", 5071, 15061, 26061},
	} {
		t.Run(tc.transport, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(ports.WithNATChecks(t.Context()), 30*time.Second)
			defer cancel()
			secure := tc.transport == "tls"
			pbxPort, proxyPort := tc.pbxPort, uint16(0)
			if viaProxy {
				proxyPort = tc.proxyPort
				pbxPort = strconv.Itoa(int(proxyPort))
			}
			config := SipInstanceConfig{
				ID: "phone", DN: tc.dn, Register: true, Codecs: []string{"PCMU"},
				PBXHost: pbx.String(), PBXPort: pbxPort, PBXTransport: tc.transport,
				UseCustomLocalEndpoint: true, LocalIP: client.String(), LocalPort: tc.localPort,
				NATBindIP: client.String(), NATSIPIP: oldWAN.String(), NATSIPPort: tc.publicPort,
				NATMediaIP: oldWAN.String(), NATSymmetricRTP: true,
			}
			if secure {
				config.TLSCertFile, config.TLSKeyFile = "/tmp/nat-caller-tls/cert.pem", "/tmp/nat-caller-tls/key.pem"
				config.TLSCAFile, config.TLSServerName = "/tmp/echo-tls/cert.pem", "localhost"
				config.SRTP = true
			}
			oldContact := netip.AddrPortFrom(oldWAN, uint16(tc.publicPort))
			newContact := netip.AddrPortFrom(newWAN, uint16(tc.publicPort))
			changedMarker := "/tmp/teleflow-nat-wan-changed-" + tc.transport
			staleProbedMarker := "/tmp/teleflow-nat-wan-stale-probed-" + tc.transport
			for _, marker := range []string{changedMarker, staleProbedMarker} {
				if _, err := os.Lstat(marker); !errors.Is(err, os.ErrNotExist) {
					t.Fatal("WAN IP change markers: expected absent markers before baseline registration")
				}
			}

			ex, inst, events, contacts, replacements, cleanup := startNATWANReceiver(t, ctx, config, oldContact, newContact)
			defer cleanup()
			listener := inst.serveCtx
			baseline := latestNATRegisterOK(events, config, contacts, 0, natRegisterKey{})
			if baseline.callID == "" {
				t.Fatal("WAN IP change baseline REGISTER: missing matching A Contact and 200")
			}
			var oldCall natDialogCall
			if outgoing {
				oldCall = originateNATWANCall(t, ctx, ex, config, oldContact)
			} else {
				fmt.Printf("SIP_NAT_AWAITING %s\n", tc.transport)
				oldCall = acceptIncomingNATCall(t, ctx, ex, config, "", 0)
				requireNATWANAnswer(t, oldCall, oldContact, "WAN IP change baseline")
			}
			_, beforeEcho := sampleNATCall(t, ctx, oldCall, secure, 310)
			original := requireNATRebindMedia(t, oldCall.media, secure)
			if !original.ExternalIP.Equal(oldWAN.AsSlice()) || original.Laddr.AddrPort().Addr().Unmap() != client ||
				original.Raddr.AddrPort().Addr().Unmap() != pbx || original.Raddr.Port < 10000 || original.Raddr.Port > 10099 {
				t.Fatal("WAN IP change baseline: active media did not use the isolated RTP endpoints and original WAN address")
			}
			originalLocal, originalCookie := original.Laddr.AddrPort(), natRebindSocketCookie(t, original)
			initial := oldCall.dialog.DialogSIP()
			var initialProxyRoute string
			if viaProxy {
				initialProxyRoute = requireNATWANProxyRecordRoute(t, initial.InviteResponse.RecordRoute(), pbx, proxyPort, tc.transport, "initial outgoing answer")
			}
			localTag := initial.InviteRequest.From().Params.GetOr("tag", "")
			remoteTag := initial.InviteResponse.To().Params.GetOr("tag", "")
			if !outgoing {
				localTag, remoteTag = remoteTag, localTag
			}
			if remoteTag == "" || localTag == "" {
				t.Fatal("WAN IP change baseline: initial dialog is missing a SIP tag")
			}
			const frames = 40
			for range 4 {
				const phase = "WAN IP change baseline Strict RTP learning"
				if matched := measureNATRebindEcho(t, ctx, oldCall.media, original, phase, 1190, frames); matched < 38 {
					t.Fatalf("%s: matched %d/%d frames", phase, matched, frames)
				}
			}
			fmt.Printf("SIP_NAT_WAN_READY %s %d %d %d\n", tc.transport, original.Laddr.Port, original.Raddr.Port, oldCall.sourcePort)
			waitForNATWANMarker(t, ctx, changedMarker, "WAN IP change unchanged media")
			unchangedEcho := measureNATRebindEcho(t, ctx, oldCall.media, original, "WAN IP change unchanged media", 1510, frames)
			if unchangedEcho != 0 {
				t.Fatalf("WAN IP change unchanged media: received %d echoed frames before updating the WAN address", unchangedEcho)
			}

			registerOffset := natEventOffset(events)
			if err := inst.registerTx.Qualify(ctx); err != nil {
				t.Fatalf("WAN IP change stale REGISTER: manual Qualify failed: %v", err)
			}
			stale := latestNATRegisterOK(events, config, contacts, registerOffset, baseline)
			if stale.callID == "" {
				t.Fatal("WAN IP change stale REGISTER: missing fresh matching A Contact and 200")
			}
			staleOffset := natEventOffset(events)
			fmt.Printf("SIP_NAT_WAN_STALE %s\n", tc.transport)
			waitForNATWANMarker(t, ctx, staleProbedMarker, "WAN IP change stale originate")
			requireNoStaleNATWANInvite(t, ctx, ex, events, config.ID, oldCall.callID, staleOffset)
			updateOffset := natEventOffset(events)
			update := &GraphNode{Command: "UpdateWANIP", Data: map[string]any{"wanIp": newWAN.String()}}
			if err := ex.executeCommand(ctx, config.ID, update); err != nil {
				t.Fatalf("WAN IP change command: %v", err)
			}
			if latestNATRegisterOK(events, config, replacements, updateOffset, stale).callID == "" {
				t.Fatal("WAN IP change updated REGISTER: missing acknowledged A-to-B replacement with the same Call-ID and a higher CSeq")
			}
			if running, err := ex.im.GetInstance(config.ID); err != nil || running != inst {
				t.Fatalf("WAN IP change did not retain the running instance: %v", err)
			}
			if inst.serveCtx != listener || listener.Err() != nil {
				t.Fatal("WAN IP change did not retain the running SIP listener")
			}
			const activeMediaPhase = "WAN IP change active media"
			dialog, activeMedia := ex.sessions.dialogWithMedia(config.ID, callIDOrDefault(oldCall.node))
			if dialog != oldCall.dialog || activeMedia != oldCall.media || dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed {
				t.Fatalf("%s: original dialog is no longer confirmed", activeMediaPhase)
			}
			active := requireNATRebindMedia(t, activeMedia, secure)
			if !active.ExternalIP.Equal(newWAN.AsSlice()) {
				t.Fatalf("%s: negotiated SDP still does not advertise the new WAN address", activeMediaPhase)
			}
			if active.Laddr.AddrPort() != originalLocal || natRebindSocketCookie(t, active) != originalCookie {
				t.Fatalf("%s: original local RTP socket was replaced", activeMediaPhase)
			}
			cseq := requireNATWANRefresh(t, events, updateOffset, oldCall.callID, newContact, originalLocal.Port())
			if outgoing && cseq <= initial.InviteRequest.CSeq().SeqNo {
				t.Fatal("WAN IP change active re-INVITE: CSeq did not advance past the original outgoing INVITE")
			}
			requireAsteriskEchoReinvite(t, events, oldCall.callID, localTag, remoteTag, cseq, "sendrecv", "sendrecv", secure)
			t.Log("WAN IP change active echo: probing the original dialog after the re-INVITE")
			_, activeEcho := sampleNATCall(t, ctx, oldCall, secure, 1910)
			activeRemote := active.RTPRemoteAddr()
			if activeRemote.AddrPort().Addr().Unmap() != pbx || activeRemote.Port < 10000 || activeRemote.Port > 10099 {
				t.Fatalf("%s: echo did not return from the isolated PBX media range", activeMediaPhase)
			}
			if outgoing {
				byeCSeq := releaseNATWANOutgoingCall(t, ctx, ex, events, config, oldCall, cseq, localTag, remoteTag)
				if viaProxy {
					requireNATWANProxyDialog(t, events, updateOffset, oldCall.callID, initialProxyRoute, cseq, byeCSeq)
					fmt.Printf("SIP_NAT_PROXY_DIALOG %s %s %d\n", tc.transport, oldCall.callID, cseq)
				}
			} else {
				releaseIncomingNATCall(t, ctx, ex, events, config, oldCall, "WAN IP change active BYE")
			}

			fmt.Printf("SIP_NAT_WAN_UPDATED %s\n", tc.transport)
			updated := config
			updated.NATSIPIP, updated.NATMediaIP = newWAN.String(), newWAN.String()
			newCall := acceptIncomingNATCall(t, ctx, ex, updated, oldCall.callID, proxyPort)
			if viaProxy {
				requireNATWANProxyRecordRoute(t, newCall.dialog.DialogSIP().InviteRequest.RecordRoute(), pbx, proxyPort, tc.transport, "fresh incoming INVITE")
			}
			requireNATWANAnswer(t, newCall, newContact, "WAN IP change updated")
			session := requireNATRebindMedia(t, newCall.media, secure)
			_, newEcho := sampleNATCall(t, ctx, newCall, secure, 2310)
			localPort, remotePort := session.Laddr.Port, session.Raddr.Port
			releaseIncomingNATCall(t, ctx, ex, events, updated, newCall, "WAN IP change updated incoming")
			encoded, err := json.Marshal(sipNATWANResult{
				Transport: tc.transport, ActiveDirection: direction, OldWANIP: oldWAN.String(), NewWANIP: newWAN.String(),
				OldContact: oldContact.String(), NewContact: newContact.String(),
				BeforeEchoFrames: beforeEcho, UnchangedEchoFrames: unchangedEcho,
				StaleRegistered: true, StaleIncoming: false,
				ActiveEchoFrames: activeEcho, ActiveReleased: true, ActiveLocalRTPPort: int(originalLocal.Port()), ActiveRemoteRTPPort: activeRemote.Port,
				NewEchoFrames: newEcho, NewIncomingReleased: true, NewLocalRTPPort: localPort, NewRemoteRTPPort: remotePort,
			})
			if err != nil {
				t.Fatalf("WAN IP change result: %v", err)
			}
			fmt.Printf("SIP_NAT_WAN_RESULT %s\n", encoded)
		})
	}
}

func requireNATWANProxyRecordRoute(t *testing.T, recordRoute *sip.RecordRouteHeader, pbx netip.Addr, port uint16, transport, phase string) string {
	t.Helper()
	if recordRoute == nil {
		t.Fatalf("WAN IP change proxy %s: missing Record-Route", phase)
	}
	uri := &recordRoute.Address
	if uri.Host != pbx.String() || uri.Port != int(port) || !uri.UriParams.Has("lr") {
		t.Fatalf("WAN IP change proxy %s: Record-Route did not identify the loose-routing proxy listener", phase)
	}
	recordedTransport, present := uri.UriParams.Get("transport")
	if (transport == "tls" || present) && !strings.EqualFold(recordedTransport, transport) {
		t.Fatalf("WAN IP change proxy %s: Record-Route did not identify the proxy transport", phase)
	}
	return uri.String()
}

func requireNATWANProxyDialog(t *testing.T, events *TestEventEmitter, offset int, callID, originalRoute string, reInviteCSeq, byeCSeq uint32) {
	t.Helper()
	want := [...]struct {
		method string
		cseq   uint32
	}{
		{"INVITE", reInviteCSeq},
		{"ACK", reInviteCSeq},
		{"BYE", byeCSeq},
	}
	var seen [len(want)]bool
	parser := sip.NewParser()
	for _, event := range events.GetEvents()[offset:] {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Name != EventActionLog || event.Data["source"] != "sip" || msg["direction"] != "sent" ||
			msg["messageType"] != "request" || msg["callId"] != callID {
			continue
		}
		for i, step := range want {
			if msg["method"] != step.method || msg["cseq"] != step.cseq {
				continue
			}
			raw, _ := msg["raw"].(string)
			parsed, _, err := parser.ParseHeaders([]byte(raw), false)
			req, ok := parsed.(*sip.Request)
			if err != nil || !ok {
				t.Fatalf("WAN IP change proxy active %s: missing parseable wire request headers", step.method)
			}
			if route := req.Route(); route == nil || route.Address.String() != originalRoute {
				t.Fatalf("WAN IP change proxy active %s: Route did not retain the original proxy URI", step.method)
			}
			seen[i] = true
			break
		}
	}
	for i, step := range want {
		if !seen[i] {
			t.Fatalf("WAN IP change proxy active %s: missing wire request on the original dialog", step.method)
		}
	}
}

func startNATWANReceiver(t *testing.T, ctx context.Context, config SipInstanceConfig, oldContact, newContact netip.AddrPort) (*Executor, *ManagedInstance, *TestEventEmitter, *sync.Map, *sync.Map, func() error) {
	t.Helper()
	const phase = "WAN IP change baseline"
	engine, events := NewEngine(nil), &TestEventEmitter{}
	contacts, replacements := new(sync.Map), new(sync.Map)
	engine.SetContext(ctx)
	engine.SetEventEmitter(events)
	engine.im.SetSIPTraceHandler(func(observed time.Time, instanceID, direction string, msg sip.Message, wire sipTraceWire) {
		if req, ok := msg.(*sip.Request); ok && instanceID == config.ID && direction == "sent" &&
			req.CallID() != nil && req.CSeq() != nil {
			refresh, replace := matchWANRegisterContacts(req, config, oldContact, newContact)
			key := natRegisterKey{callID: req.CallID().Value(), cseq: req.CSeq().SeqNo}
			if refresh {
				contacts.Store(key, true)
			}
			if replace {
				replacements.Store(key, true)
			}
		}
		engine.emitTracedSIPMessage(observed, instanceID, direction, msg, wire)
	})
	ex := NewExecutor(engine, engine.im)
	cleanup := sync.OnceValue(func() error {
		ex.sessions.CloseAll()
		return engine.im.Cleanup()
	})
	t.Cleanup(func() {
		if err := cleanup(); err != nil {
			t.Errorf("%s cleanup: %v", phase, err)
		}
	})
	if err := engine.im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{config.ID: {Config: config}}}); err != nil {
		t.Fatalf("%s instance: %v", phase, err)
	}
	inst, err := engine.im.GetInstance(config.ID)
	if err != nil {
		t.Fatalf("%s instance: %v", phase, err)
	}
	if inst.Port != config.LocalPort {
		t.Fatalf("%s listener: got port %d, want %d", phase, inst.Port, config.LocalPort)
	}
	if err := engine.im.StartServing(ctx); err != nil {
		t.Fatalf("%s listener: %v", phase, err)
	}
	if _, err := engine.im.StartRegistration(ctx, config.ID, false); err != nil {
		t.Fatalf("%s REGISTER: %v", phase, err)
	}
	return ex, inst, events, contacts, replacements, cleanup
}

func originateNATWANCall(t *testing.T, ctx context.Context, ex *Executor, config SipInstanceConfig, advertised netip.AddrPort) natDialogCall {
	t.Helper()
	node := &GraphNode{Number: "600"}
	if err := ex.executeMakeCall(ctx, config.ID, node); err != nil {
		t.Fatalf("WAN IP change baseline: originating the active call: %v", err)
	}
	if err := ex.executeConnected(ctx, config.ID, node, 3*time.Second); err != nil {
		t.Fatalf("WAN IP change baseline: waiting for outgoing INVITE/200/ACK: %v", err)
	}
	dialog, media := ex.sessions.dialogWithMedia(config.ID, callIDOrDefault(node))
	if dialog == nil || media == nil || dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed {
		t.Fatal("WAN IP change baseline: no confirmed outgoing dialog with negotiated RTP")
	}
	invite := dialog.DialogSIP().InviteRequest
	requireNATWANAdvertisement(t, invite.Contact(), invite.Body(), advertised, "WAN IP change baseline outgoing INVITE")
	return natDialogCall{node: node, dialog: dialog, media: media, callID: invite.CallID().Value()}
}

func releaseNATWANOutgoingCall(t *testing.T, ctx context.Context, ex *Executor, events *TestEventEmitter, config SipInstanceConfig, call natDialogCall, reInviteCSeq uint32, localTag, remoteTag string) uint32 {
	t.Helper()
	offset := natEventOffset(events)
	if err := ex.executeRelease(ctx, config.ID, call.node); err != nil {
		t.Fatalf("WAN IP change active BYE: outgoing call release failed: %v", err)
	}
	var byeCSeq uint32
	for _, event := range events.GetEvents()[offset:] {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Name != EventActionLog || event.Data["source"] != "sip" || msg["method"] != "BYE" ||
			msg["callId"] != call.callID || msg["fromTag"] != localTag || msg["toTag"] != remoteTag {
			continue
		}
		cseq, _ := msg["cseq"].(uint32)
		switch {
		case msg["direction"] == "sent" && msg["messageType"] == "request" && cseq > reInviteCSeq:
			byeCSeq = cseq
		case msg["direction"] == "received" && msg["responseCode"] == sip.StatusOK && byeCSeq != 0 && cseq == byeCSeq:
			return byeCSeq
		}
	}
	t.Fatal("WAN IP change active BYE: missing matching BYE and 200 on the original outgoing dialog")
	return 0
}

func requireNATWANAnswer(t *testing.T, call natDialogCall, advertised netip.AddrPort, phase string) {
	t.Helper()
	res := call.dialog.DialogSIP().InviteResponse
	if res == nil {
		t.Fatalf("%s incoming: missing answer", phase)
	}
	requireNATWANAdvertisement(t, res.Contact(), res.Body(), advertised, phase+" incoming answer")
}

func requireNATWANAdvertisement(t *testing.T, contact *sip.ContactHeader, body []byte, advertised netip.AddrPort, phase string) {
	t.Helper()
	if contact == nil || contact.Address.Host != advertised.Addr().String() || contact.Address.Port != int(advertised.Port()) {
		t.Fatalf("%s: Contact did not advertise the configured WAN endpoint", phase)
	}
	if !bytes.Contains(body, []byte("\r\nc=IN IP4 "+advertised.Addr().String()+"\r\n")) {
		t.Fatalf("%s: SDP did not advertise the configured WAN address", phase)
	}
}

func requireNATWANRefresh(t *testing.T, events *TestEventEmitter, offset int, callID string, advertised netip.AddrPort, mediaPort uint16) uint32 {
	t.Helper()
	const phase = "WAN IP change active re-INVITE"
	var offerCSeq uint32
	var offerSeen bool
	for _, event := range events.GetEvents()[offset:] {
		if event.Name != EventActionLog || event.Data["source"] != "sip" {
			continue
		}
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if msg["method"] != "INVITE" {
			continue
		}
		cseq, hasCSeq := msg["cseq"].(uint32)
		switch {
		case msg["direction"] == "sent" && msg["messageType"] == "request":
			if msg["callId"] != callID || msg["inDialog"] != true || !hasCSeq {
				t.Fatalf("%s: outgoing INVITE did not retain the original dialog", phase)
			}
			raw, _ := msg["raw"].(string)
			parsed, bodyStart, err := sip.NewParser().ParseHeaders([]byte(raw), false)
			req, ok := parsed.(*sip.Request)
			if err != nil || !ok {
				t.Fatalf("%s: missing parseable wire request headers", phase)
			}
			if contact := req.Contact(); contact == nil || contact.Address.Host != advertised.Addr().String() ||
				contact.Address.Port != int(advertised.Port()) {
				t.Fatalf("%s: offer Contact did not advertise the new WAN endpoint", phase)
			}
			if body := raw[bodyStart:]; !strings.Contains(body, "\r\nc=IN IP4 "+advertised.Addr().String()+"\r\n") ||
				!strings.Contains(body, fmt.Sprintf("\r\nm=audio %d ", mediaPort)) {
				t.Fatalf("%s: offer SDP did not advertise the new WAN address on the original RTP port", phase)
			}
			offerCSeq, offerSeen = cseq, true
		case msg["direction"] == "received" && msg["messageType"] == "response" && msg["responseCode"] == sip.StatusOK:
			if offerSeen && hasCSeq && msg["callId"] == callID && cseq == offerCSeq {
				return cseq
			}
		}
	}
	t.Fatalf("%s: missing a wire offer and 200 on the original dialog", phase)
	return 0
}

func requireNoStaleNATWANInvite(t *testing.T, parent context.Context, ex *Executor, events *TestEventEmitter, instanceID, oldCallID string, offset int) {
	t.Helper()
	const window = 2 * time.Second
	ctx, cancel := context.WithTimeout(parent, window)
	defer cancel()
	err := ex.executeIncoming(ctx, instanceID, &GraphNode{CallID: "stale-wan-probe"}, window)
	if err == nil {
		t.Fatal("WAN IP change stale originate: unexpected Incoming event")
	}
	if !errors.Is(err, context.DeadlineExceeded) || parent.Err() != nil {
		t.Fatalf("WAN IP change stale originate: did not complete the Incoming observation window: %v", err)
	}
	for _, event := range events.GetEvents()[offset:] {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Name == EventActionLog && event.Data["source"] == "sip" && event.Data["instanceId"] == instanceID &&
			msg["method"] == "INVITE" && msg["direction"] == "received" && msg["messageType"] == "request" && msg["callId"] != oldCallID {
			t.Fatal("WAN IP change stale originate: unexpected new INVITE on the wire")
		}
	}
}

func waitForNATWANMarker(t *testing.T, parent context.Context, marker, phase string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(parent, 6*time.Second)
	defer cancel()
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	for {
		info, err := os.Lstat(marker)
		if err == nil && info.Mode().IsRegular() {
			return
		}
		if !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("%s: could not read a regular runner marker", phase)
		}
		select {
		case <-ctx.Done():
			t.Fatalf("%s: waiting for runner marker: %v", phase, ctx.Err())
		case <-ticker.C:
		}
	}
}
