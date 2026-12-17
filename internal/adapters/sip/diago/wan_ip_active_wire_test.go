package diago

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestMigrateWANRejectedOfferRetainsOriginalDialogAdvertisements(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	const (
		loopback, oldWAN, newWAN = "127.0.0.1", "192.0.2.10", "192.0.2.20"
		phone, dn, publicPort    = "phone", "4200", 26060
	)
	peer, rtp := newNATLoopbackSocket(t), newNATLoopbackSocket(t)
	server, err := sipgo.NewServer(newSIPInfoTestUA(t))
	if err != nil {
		t.Fatal(err)
	}
	port := peer.LocalAddr().(*net.UDPAddr).Port
	target := sipContactURI("4201", loopback, port, "udp")
	invites := make(chan *sip.Request, 3)
	server.OnInvite(func(req *sip.Request, tx sip.ServerTransaction) {
		select {
		case invites <- req.Clone():
		default:
			t.Error("peer received an extra INVITE")
		}
		var res *sip.Response
		if contact := req.Contact(); contact != nil && contact.Address.Host == newWAN {
			res = sip.NewResponseFromRequest(req, sip.StatusNotAcceptableHere, "Not Acceptable Here", nil)
		} else {
			mode := "sendrecv"
			if bytes.Contains(req.Body(), []byte("\r\na=sendonly\r\n")) {
				mode = "recvonly"
			}
			body := fmt.Appendf(nil, "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=loopback\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=%s\r\n", rtp.LocalAddr().(*net.UDPAddr).Port, mode)
			res = sip.NewResponseFromRequest(req, sip.StatusOK, "OK", body)
			res.AppendHeader(&sip.ContactHeader{Address: target})
			res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		}
		if err := tx.Respond(res); err != nil && ctx.Err() == nil {
			t.Errorf("write peer INVITE response: %v", err)
		}
	})
	server.OnAck(func(*sip.Request, sip.ServerTransaction) {})
	done := make(chan error, 1)
	go func() { done <- server.ServeUDP(peer) }()
	t.Cleanup(func() {
		_ = peer.Close()
		select {
		case err := <-done:
			if err != nil && !errors.Is(err, net.ErrClosed) {
				t.Errorf("serve WAN re-INVITE peer: %v", err)
			}
		case <-time.After(time.Second):
			t.Error("WAN re-INVITE peer did not stop")
		}
	})

	ex, events := newCorrelationWireExecutor(t, ctx, port, SipInstanceConfig{
		ID: phone, DN: dn, Codecs: []string{"PCMU"}, NATBindIP: loopback,
		NATSIPIP: oldWAN, NATSIPPort: publicPort, NATMediaIP: oldWAN,
	})
	defer ex.sessions.CloseAll()
	node := &GraphNode{TargetURI: target.String()}
	if err := ex.executeMakeCall(ctx, phone, node); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeConnected(ctx, phone, node, time.Second); err != nil {
		t.Fatal(err)
	}
	initial := receiveNATProfileMessage(t, ctx, invites)
	assertNATProfileContact(t, initial, "udp", oldWAN, publicPort)
	initialRTPPort := assertNATProfileSDP(t, initial, oldWAN)
	dialog, _ := ex.sessions.GetDialog(phone, callIDOrDefault(node))
	out, ok := dialog.(*diago.DialogClientSession)
	if !ok {
		t.Fatal("expected a confirmed outbound dialog")
	}
	inst, err := ex.im.GetInstance(phone)
	if err != nil {
		t.Fatal(err)
	}
	client, err := inst.newRequestClient("udp", sipContactURI(dn, newWAN, publicPort, "udp"))
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	err = out.MigrateWAN(ctx, diago.DialogAdvertisement{SIPHost: newWAN, MediaIP: net.ParseIP(newWAN), Client: client})
	var rejected sipgo.ErrDialogResponse
	if !errors.As(err, &rejected) || rejected.Res.StatusCode != sip.StatusNotAcceptableHere {
		t.Fatalf("migration should return the peer's SIP 488, got %v", err)
	}
	audio := negotiatedAudioLogs(t, events)
	if len(audio) != 1 || audio[0]["negotiatedAudio"].(map[string]any)["cseq"] != initial.CSeq().SeqNo {
		t.Fatalf("rejected re-INVITE should retain only the original codec selection: %v", audio)
	}
	offer := receiveNATProfileMessage(t, ctx, invites)
	assertNATProfileContact(t, offer, "udp", newWAN, publicPort)
	if got := assertNATProfileSDP(t, offer, newWAN); got != initialRTPPort {
		t.Fatalf("migration offer changed the original RTP port to %d", got)
	}
	if err := ex.executeHold(ctx, phone, node); err != nil {
		t.Fatalf("hold the original dialog after the rejected migration: %v", err)
	}
	held := receiveNATProfileMessage(t, ctx, invites)
	if offer.CallID().Value() != initial.CallID().Value() || held.CallID().Value() != initial.CallID().Value() {
		t.Fatal("migration and hold must target the original dialog")
	}
	assertNATProfileContact(t, held, "udp", oldWAN, publicPort)
	if got := assertNATProfileSDP(t, held, oldWAN); got != initialRTPPort {
		t.Fatalf("rejected migration changed the original RTP port to %d", got)
	}
}

func TestUpdateWANIPMigratesHealthyCallWhileAnotherIsSilent(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	const loopback, silent, rejecting, healthy = "127.0.0.1", "4201", "4202", "4203"
	oldContact := netip.MustParseAddrPort("192.0.2.10:26060")
	newContact := netip.MustParseAddrPort("192.0.2.20:26060")
	phone := SipInstanceConfig{
		ID: "phone", DN: "4200", Register: true, PBXTransport: "udp", Codecs: []string{"PCMU"},
		NATBindIP: loopback, NATSIPIP: oldContact.Addr().String(), NATSIPPort: int(oldContact.Port()),
		NATMediaIP: oldContact.Addr().String(),
	}
	peer, rtp := newNATLoopbackSocket(t), newNATLoopbackSocket(t)
	port := peer.LocalAddr().(*net.UDPAddr).Port
	server, err := sipgo.NewServer(newSIPInfoTestUA(t))
	if err != nil {
		t.Fatal(err)
	}
	silentOffers, healthyAcks := make(chan *sip.Request, 1), make(chan *sip.Request, 8)
	replacements := make(chan *sip.Request, 1)
	respond := func(tx sip.ServerTransaction, res *sip.Response) {
		if err := tx.Respond(res); err != nil && ctx.Err() == nil {
			t.Errorf("reply to %s: %v", res.CSeq().MethodName, err)
		}
	}
	server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		if _, replace := matchWANRegisterContacts(req, phone, oldContact, newContact); replace {
			select {
			case replacements <- req.Clone():
			default:
				t.Error("more than one Contact replacement")
			}
		}
		respond(tx, sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil))
	})
	body := fmt.Appendf(nil, "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=loopback\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=sendrecv\r\n", rtp.LocalAddr().(*net.UDPAddr).Port)
	server.OnInvite(func(req *sip.Request, tx sip.ServerTransaction) {
		user := req.Recipient.User
		if req.To().Params.GetOr("tag", "") != "" {
			switch user {
			case silent:
				select {
				case silentOffers <- req.Clone():
				default:
				}
				return
			case rejecting:
				respond(tx, sip.NewResponseFromRequest(req, sip.StatusNotAcceptableHere, "Not Acceptable Here", nil))
				return
			}
		}
		res := sip.NewResponseFromRequest(req, sip.StatusOK, "OK", body)
		res.AppendHeader(&sip.ContactHeader{Address: sipContactURI(user, loopback, port, "udp")})
		res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		respond(tx, res)
	})
	server.OnAck(func(req *sip.Request, _ sip.ServerTransaction) {
		if req.Recipient.User == healthy {
			healthyAcks <- req.Clone()
		}
	})
	server.OnBye(func(req *sip.Request, tx sip.ServerTransaction) {
		respond(tx, sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil))
	})
	serving := make(chan error, 1)
	go func() { serving <- server.ServeUDP(peer) }()
	t.Cleanup(func() {
		_ = peer.Close()
		if err := <-serving; err != nil && !errors.Is(err, net.ErrClosed) {
			t.Errorf("serve WAN peer: %v", err)
		}
	})
	ex, _ := newCorrelationWireExecutor(t, ctx, port, phone)
	defer ex.sessions.CloseAll()
	if _, err := ex.im.StartRegistration(ctx, phone.ID, false); err != nil {
		t.Fatalf("initial REGISTER: %v", err)
	}
	open := func(id, user string) *diago.DialogClientSession {
		t.Helper()
		target := sipContactURI(user, loopback, port, "udp")
		node := &GraphNode{CallID: id, TargetURI: target.String()}
		if err := ex.executeMakeCall(ctx, phone.ID, node); err != nil {
			t.Fatalf("start call %s: %v", id, err)
		}
		if err := ex.executeConnected(ctx, phone.ID, node, time.Second); err != nil {
			t.Fatalf("connect call %s: %v", id, err)
		}
		dialog, _ := ex.sessions.GetDialog(phone.ID, id)
		out, ok := dialog.(*diago.DialogClientSession)
		if !ok {
			t.Fatalf("call %s: expected a confirmed outgoing dialog", id)
		}
		return out
	}
	waiting := open("01-silent", silent)
	rejected := open("02-rejected", rejecting)
	working := open("03-healthy", healthy)
	_, workingMediaChanged := ex.sessions.dialogMedia(phone.ID, "03-healthy").WatchRTPSession()
	initialACK := receiveNATProfileMessage(t, ctx, healthyAcks)
	result := make(chan error, 1)
	update := &GraphNode{Command: "UpdateWANIP", Data: map[string]any{"wanIp": newContact.Addr().String()}, Timeout: 1500 * time.Millisecond}
	updateCtx, cancelUpdate := context.WithCancel(ctx)
	finished := make(chan struct{})
	defer func() {
		cancelUpdate()
		<-finished
	}()
	go func() {
		defer close(finished)
		result <- ex.executeCommand(updateCtx, phone.ID, update)
	}()
	receiveNATProfileMessage(t, ctx, replacements)
	silentOffer := receiveNATProfileMessage(t, ctx, silentOffers)
	if silentOffer.CallID().Value() != waiting.DialogSIP().InviteRequest.CallID().Value() {
		t.Fatal("silent peer did not receive the original dialog's migration")
	}
	select {
	case ack := <-healthyAcks:
		if ack.CallID().Value() != initialACK.CallID().Value() || ack.CSeq().SeqNo <= initialACK.CSeq().SeqNo {
			t.Fatal("healthy peer did not receive a re-INVITE ACK on its existing dialog")
		}
		assertNATProfileContact(t, ack, "udp", newContact.Addr().String(), int(newContact.Port()))
	case err := <-result:
		t.Fatalf("WAN update finished before the healthy peer could migrate while the first peer was silent: %v", err)
	case <-ctx.Done():
		t.Fatal("healthy peer did not migrate while the first peer was silent")
	}
	select {
	case <-workingMediaChanged.Done():
	case err := <-result:
		t.Fatalf("WAN update finished before the healthy call applied its new media address: %v", err)
	case <-ctx.Done():
		t.Fatal("healthy call did not apply the new media address")
	}
	err = receiveNATProfileMessage(t, ctx, result)
	var reject sipgo.ErrDialogResponse
	if !errors.Is(err, context.DeadlineExceeded) || !errors.As(err, &reject) || reject.Res.StatusCode != sip.StatusNotAcceptableHere ||
		!strings.Contains(err.Error(), "call 01-silent") || !strings.Contains(err.Error(), "call 02-rejected") ||
		strings.Contains(err.Error(), "call 03-healthy") {
		t.Fatalf("expected per-call timeout and 488, without a healthy-call failure: %v", err)
	}
	fresh := open("04-new", "4204")
	for _, tc := range []struct {
		slot   string
		dialog *diago.DialogClientSession
		want   netip.AddrPort
	}{{"01-silent", waiting, oldContact}, {"02-rejected", rejected, oldContact}, {"03-healthy", working, newContact}, {"04-new", fresh, newContact}} {
		media := ex.sessions.dialogMedia(phone.ID, tc.slot)
		contact := tc.dialog.LocalContact()
		if tc.dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed {
			t.Errorf("dialog %s is no longer confirmed", tc.slot)
		}
		if contact == nil || contact.Address.Host != tc.want.Addr().String() || contact.Address.Port != int(tc.want.Port()) {
			t.Errorf("dialog %s: Contact not at %s", tc.slot, tc.want)
		}
		if media == nil || !media.RTPSession().Sess.ExternalIP.Equal(tc.want.Addr().AsSlice()) {
			t.Errorf("dialog %s: media address not at %s", tc.slot, tc.want.Addr())
		}
	}
}
