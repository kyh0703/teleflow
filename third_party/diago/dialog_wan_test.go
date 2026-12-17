package diago

import (
	"bytes"
	"context"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago/media/sdp"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestMigrateWANClientPreservesHeldDialog(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	peer := playbackPeerSocket(t, ctx)
	rtp := playbackPeerSocket(t, ctx)
	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatal(err)
	}
	defer ua.Close()
	const oldHost, newHost = "192.0.2.10", "192.0.2.20"
	client, err := sipgo.NewClient(ua, sipgo.WithClientHostname(newHost))
	if err != nil {
		t.Fatal(err)
	}
	dg := NewDiago(ua, WithTransport(Transport{
		Transport: "udp", BindHost: "127.0.0.1", ExternalHost: oldHost, MediaExternalIP: net.ParseIP(oldHost),
	}))
	addr := peer.LocalAddr().(*net.UDPAddr)
	dialog, err := dg.NewDialog(sip.Uri{Scheme: "sip", User: "peer", Host: addr.IP.String(), Port: addr.Port}, NewDialogOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer dialog.Close()
	adv := DialogAdvertisement{SIPHost: newHost, MediaIP: net.ParseIP(newHost), Client: client}
	if err := dialog.MigrateWAN(ctx, adv); err == nil {
		t.Fatal("WAN migration accepted an unconfirmed dialog")
	}
	port := rtp.LocalAddr().(*net.UDPAddr).Port
	heldAnswer := bytes.Replace(playbackPeerSDP(port, 2, 0, "PCMU"), []byte("a=sendrecv"), []byte("a=recvonly"), 1)
	result := make(chan error, 1)
	go func() {
		_, err := dialog.Invite(ctx, InviteClientOptions{})
		if err == nil {
			err = dialog.Ack(ctx)
		}
		result <- err
	}()
	invite, source := readSessionTimerRequest(t, peer, sip.INVITE)
	sendSessionTimerResponse(t, peer, source, invite, sip.StatusOK, playbackPeerSDP(port, 1, 0, "PCMU"))
	readSessionTimerRequest(t, peer, sip.ACK)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	go func() { result <- dialog.Hold(ctx) }()
	hold, source := readSessionTimerRequest(t, peer, sip.INVITE)
	sendSessionTimerResponse(t, peer, source, hold, sip.StatusOK, heldAnswer)
	readSessionTimerRequest(t, peer, sip.ACK)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	go func() { result <- dialog.MigrateWAN(ctx, adv) }()
	failed, source := readSessionTimerRequest(t, peer, sip.INVITE)
	sendSessionTimerResponse(t, peer, source, failed, sip.StatusOK, nil,
		sip.NewHeader("Contact", "<sip:peer@"+addr.String()+">"))
	readSessionTimerRequest(t, peer, sip.ACK)
	if err := <-result; err == nil {
		t.Fatal("a re-INVITE without an SDP answer committed WAN migration")
	}
	go func() { result <- dialog.ReInvite(ctx) }()
	unchanged, source := readSessionTimerRequest(t, peer, sip.INVITE)
	if unchanged.Contact().Address.Host != oldHost || wanOfferIP(t, unchanged) != oldHost {
		t.Fatalf("failed migration changed local advertisement: %s", unchanged)
	}
	sendSessionTimerResponse(t, peer, source, unchanged, sip.StatusOK, heldAnswer)
	readSessionTimerRequest(t, peer, sip.ACK)
	if err := <-result; err != nil {
		t.Fatal(err)
	}

	go func() { result <- dialog.MigrateWAN(ctx, adv) }()
	migration, source := readSessionTimerRequest(t, peer, sip.INVITE)
	if migration.Contact().Address.Host != newHost || migration.Via().Host != newHost || wanOfferIP(t, migration) != newHost {
		t.Fatalf("migration did not advertise the new WAN endpoint: %s", migration)
	}
	before, after := invite.Contact().Clone(), migration.Contact().Value()
	before.Address.Host = newHost
	if before.Value() != after {
		t.Fatalf("migration changed more than the local Contact host: %s", migration.Contact())
	}
	originalMedia := wanOfferMedia(t, invite)
	migratedMedia := wanOfferMedia(t, migration)
	if originalMedia.Port != migratedMedia.Port || !strings.Contains(string(migration.Body()), "\r\na=sendonly\r\n") {
		t.Fatalf("migration changed the local RTP port or resumed a held call: %s", migration.Body())
	}
	newPeer := playbackPeerSocket(t, ctx)
	answer := sip.NewResponseFromRequest(migration, sip.StatusOK, "Loopback", heldAnswer)
	answer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	answer.AppendHeader(sip.NewHeader("Contact", "<sip:peer@"+newPeer.LocalAddr().String()+">"))
	if _, err := peer.WriteToUDP([]byte(answer.String()), source); err != nil {
		t.Fatal(err)
	}
	ack, _ := readSessionTimerRequest(t, newPeer, sip.ACK)
	if ack.Via().Host != newHost || ack.Contact().Address.Host != newHost || ack.CSeq().SeqNo != migration.CSeq().SeqNo ||
		ack.CallID().Value() != invite.CallID().Value() || ack.From().Value() != invite.From().Value() || ack.To().Value() != answer.To().Value() {
		t.Fatalf("2xx ACK did not use the new endpoint on the original dialog: %s", ack)
	}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	if _, err := peer.WriteToUDP([]byte(answer.String()), source); err != nil {
		t.Fatal(err)
	}
	repeatedACK, _ := readSessionTimerRequest(t, newPeer, sip.ACK)
	if repeatedACK.String() != ack.String() {
		t.Fatal("retransmitted re-INVITE 200 did not receive the same ACK")
	}
	if dialog.InviteRequest.Contact().Address.Host != oldHost {
		t.Fatal("WAN migration mutated the dialog-forming request")
	}
	if err := dialog.MigrateWAN(ctx, adv); err != nil {
		t.Fatalf("repeat migration to the committed address: %v", err)
	}
	go func() { result <- dialog.Unhold(ctx) }()
	unhold, source := readSessionTimerRequest(t, newPeer, sip.INVITE)
	if unhold.Contact().Address.Host != newHost || unhold.Via().Host != newHost || wanOfferIP(t, unhold) != newHost ||
		!strings.Contains(string(unhold.Body()), "\r\na=sendrecv\r\n") {
		t.Fatalf("ordinary re-INVITE did not preserve the migrated endpoint: %s", unhold)
	}
	sendSessionTimerResponse(t, newPeer, source, unhold, sip.StatusOK, playbackPeerSDP(port, 3, 0, "PCMU"))
	readSessionTimerRequest(t, newPeer, sip.ACK)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	if err := dialog.Close(); err != nil {
		t.Fatal(err)
	}
	if err := dialog.MigrateWAN(ctx, adv); err == nil {
		t.Fatal("WAN migration accepted a closed dialog")
	}
}

func wanOfferIP(t *testing.T, req *sip.Request) string {
	t.Helper()
	conn, err := wanOfferSDP(t, req).ConnectionInformation()
	if err != nil {
		t.Fatal(err)
	}
	return conn.IP.String()
}

func wanOfferMedia(t *testing.T, req *sip.Request) sdp.MediaDescription {
	t.Helper()
	media, err := wanOfferSDP(t, req).MediaDescription("audio")
	if err != nil {
		t.Fatal(err)
	}
	return media
}

func wanOfferSDP(t *testing.T, req *sip.Request) sdp.SessionDescription {
	t.Helper()
	parsed := sdp.SessionDescription{}
	if err := sdp.Unmarshal(req.Body(), &parsed); err != nil {
		t.Fatal(err)
	}
	return parsed
}
