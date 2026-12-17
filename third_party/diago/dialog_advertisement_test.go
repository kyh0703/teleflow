package diago

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestOutboundInviteKeepsDialogAdvertisementSnapshot(t *testing.T) {
	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ua.Close() })

	stop := errors.New("stop at SIP send boundary")
	base, err := sipgo.NewClient(ua, sipgo.WithClientHostname("192.0.2.1"))
	if err != nil {
		t.Fatal(err)
	}
	base.TxRequester = advertisementSendBoundary(func(*sip.Request) error { return stop })
	managed, err := sipgo.NewClient(ua, sipgo.WithClientHostname("192.0.2.25"))
	if err != nil {
		t.Fatal(err)
	}
	var wire string
	managed.TxRequester = advertisementSendBoundary(func(req *sip.Request) error {
		wire = req.String()
		return stop
	})

	active := DialogAdvertisement{SIPHost: "192.0.2.25", MediaIP: net.ParseIP("192.0.2.25"), Client: managed}
	resolved, observed := 0, 0
	dg := NewDiago(ua,
		WithTransport(Transport{Transport: "tcp", BindHost: "127.0.0.1", ExternalHost: "192.0.2.1", ExternalPort: 5064}),
		WithClient(base),
		WithDialogAdvertisement(func() DialogAdvertisement {
			resolved++
			return active
		}),
		WithRequestSendObserver(func(*sip.Request) func() {
			return func() { observed++ }
		}),
	)
	target := sip.Uri{Scheme: "sip", User: "peer", Host: "127.0.0.1", Port: 5060}
	dialog, err := dg.NewDialog(target, NewDialogOptions{Transport: "tcp"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dialog.Close() })
	active = DialogAdvertisement{SIPHost: "192.0.2.35", MediaIP: net.ParseIP("192.0.2.35")}

	contact := &sip.ContactHeader{
		Address: sip.Uri{Scheme: "sip", User: "caller", Host: "192.0.2.1", Port: 5099},
	}
	contact.Address.UriParams.Add("custom", "yes")
	contact.Params.Add("q", "0.9")
	original := contact.Value()
	_, err = dialog.Invite(t.Context(), InviteClientOptions{Headers: []sip.Header{contact}})
	if !errors.Is(err, stop) {
		t.Fatalf("INVITE error = %v, want %v", err, stop)
	}
	if wire == "" {
		t.Fatal("dialog did not send through the client selected at creation")
	}
	message, err := sip.ParseMessage([]byte(wire))
	if err != nil {
		t.Fatal(err)
	}
	request := message.(*sip.Request)
	contacts := request.GetHeaders("contact")
	if len(contacts) != 1 || contacts[0].Value() != "<sip:caller@192.0.2.25:5064;custom=yes;transport=tcp>;q=0.9" {
		t.Fatalf("unexpected wire Contact: %v", contacts)
	}
	if !strings.Contains(string(request.Body()), "\r\nc=IN IP4 192.0.2.25\r\n") {
		t.Fatalf("wire SDP did not use the same snapshot: %s", request.Body())
	}
	if contact.Value() != original {
		t.Fatalf("caller Contact was mutated: %s", contact.Value())
	}
	if resolved != 1 || observed != 1 {
		t.Fatalf("resolver called %d times and send observed %d times; want 1 each", resolved, observed)
	}
}

func TestDelayedFirstInviteKeepsInitialContactAndSDP(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	peer := playbackPeerSocket(t, ctx)
	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatal(err)
	}
	defer ua.Close()
	var active DialogAdvertisement
	dg := NewDiago(ua,
		WithTransport(Transport{
			Transport: "udp", BindHost: "127.0.0.1",
			ExternalHost: "192.0.2.10", ExternalPort: 26060, MediaExternalIP: net.ParseIP("192.0.2.10"),
		}),
		WithDialogAdvertisement(func() DialogAdvertisement { return active }),
	)
	dialog, err := dg.NewDialog(sip.Uri{Scheme: "sip", User: "peer", Host: "127.0.0.1", Port: peer.LocalAddr().(*net.UDPAddr).Port}, NewDialogOptions{Transport: "udp"})
	if err != nil {
		t.Fatal(err)
	}
	defer dialog.Close()

	active = DialogAdvertisement{SIPHost: "192.0.2.20", MediaIP: net.ParseIP("192.0.2.20")}
	newContact := &sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: "referred", Host: "192.0.2.20", Port: 26060}}
	done := make(chan error, 1)
	go func() {
		_, err := dialog.Invite(ctx, InviteClientOptions{Headers: []sip.Header{newContact}})
		done <- err
	}()
	invite, addr := readSessionTimerRequest(t, peer, sip.INVITE)
	sendSessionTimerResponse(t, peer, addr, invite, sip.StatusBusyHere, nil)
	readSessionTimerRequest(t, peer, sip.ACK)
	var rejected *sipgo.ErrDialogResponse
	if err := <-done; !errors.As(err, &rejected) || rejected.Res.StatusCode != sip.StatusBusyHere {
		t.Fatalf("INVITE did not receive the peer's Busy Here response: %v", err)
	}
	contacts := invite.GetHeaders("Contact")
	if len(contacts) != 1 || invite.Contact().Address.String() != "sip:referred@192.0.2.10:26060" ||
		!strings.Contains(string(invite.Body()), "\r\nc=IN IP4 192.0.2.10\r\n") {
		t.Fatalf("delayed INVITE did not keep its initial address for both Contact and SDP: Contact=%v, SDP=%q", contacts, invite.Body())
	}
}

type advertisementSendBoundary func(*sip.Request) error

func (send advertisementSendBoundary) Request(_ context.Context, req *sip.Request) (sip.ClientTransaction, error) {
	return nil, send(req)
}
