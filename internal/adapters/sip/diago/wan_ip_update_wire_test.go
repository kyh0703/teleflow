package diago

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestUpdateWANIPRejectedRegistrationKeepsAdvertisements(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	const loopback, peerID = "127.0.0.1", "peer"
	oldContact := netip.MustParseAddrPort("192.0.2.10:26060")
	newContact := netip.MustParseAddrPort("192.0.2.20:26060")
	phone := SipInstanceConfig{
		ID: "phone", DN: "4200", Register: true, PBXTransport: "udp", Codecs: []string{"PCMU"},
		NATBindIP: loopback, NATSIPIP: oldContact.Addr().String(), NATSIPPort: int(oldContact.Port()),
		NATMediaIP: oldContact.Addr().String(),
	}
	registrar, requests := startWANFaultRegistrar(t, phone, oldContact, newContact)
	ex, events := newCorrelationWireExecutor(t, ctx, registrar, phone,
		SipInstanceConfig{ID: peerID, DN: "4201", Codecs: []string{"PCMU"}})
	defer ex.sessions.CloseAll()
	if _, err := ex.im.StartRegistration(ctx, phone.ID, false); err != nil {
		t.Fatalf("initial REGISTER: %v", err)
	}
	initial := receiveNATProfileMessage(t, ctx, requests)
	if active, _ := matchWANRegisterContacts(initial, phone, oldContact, newContact); !active {
		t.Fatalf("initial REGISTER did not advertise %s: %v", oldContact, initial.GetHeaders("contact"))
	}

	connect := func(callID string) *sip.Request {
		t.Helper()
		connectTransferWireCall(t, ctx, ex, phone.ID, peerID, callID)
		dialog, ok := ex.sessions.GetDialog(peerID, callID)
		if !ok {
			t.Fatalf("peer has no dialog for %q", callID)
		}
		invite := dialog.DialogSIP().InviteRequest
		assertNATProfileContact(t, invite, "udp", oldContact.Addr().String(), int(oldContact.Port()))
		assertNATProfileSDP(t, invite, oldContact.Addr().String())
		return invite
	}
	const existingSlot = "before-update"
	existing := connect(existingSlot)

	update := &GraphNode{Command: "UpdateWANIP", Data: map[string]any{"wanIp": newContact.Addr().String()}}
	err := ex.executeCommand(ctx, phone.ID, update)
	var forbidden *diago.RegisterResponseError
	if !errors.As(err, &forbidden) || forbidden.StatusCode() != sip.StatusForbidden {
		t.Fatalf("UpdateWANIP = %v, want the registrar's SIP 403 for replacing %s with %s", err, oldContact, newContact)
	}
	rejected := receiveNATProfileMessage(t, ctx, requests)
	if _, replace := matchWANRegisterContacts(rejected, phone, oldContact, newContact); !replace {
		t.Fatalf("rejected REGISTER did not expire A and add B in one transaction: %v", rejected.GetHeaders("contact"))
	}

	inst, err := ex.im.GetInstance(phone.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := inst.registerTx.Qualify(ctx); err != nil {
		t.Fatalf("REGISTER after rejection: %v", err)
	}
	refreshed := receiveNATProfileMessage(t, ctx, requests)
	if active, _ := matchWANRegisterContacts(refreshed, phone, oldContact, newContact); !active {
		t.Fatalf("REGISTER after rejection did not retain %s: %v", oldContact, refreshed.GetHeaders("contact"))
	}
	requireWANRegisterProgress(t, initial, rejected)
	requireWANRegisterProgress(t, rejected, refreshed)

	if err := ex.executeHold(ctx, phone.ID, &GraphNode{CallID: existingSlot}); err != nil {
		t.Fatalf("hold the original dialog after rejection: %v", err)
	}
	var reinvite *sip.Request
	for _, event := range events.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Data["instanceId"] != peerID || event.Data["source"] != "sip" || msg["direction"] != "received" ||
			msg["method"] != "INVITE" || msg["callId"] != existing.CallID().Value() || msg["cseq"] == existing.CSeq().SeqNo {
			continue
		}
		raw, _ := msg["raw"].(string)
		parsed, err := sip.ParseMessage([]byte(raw))
		if err != nil {
			t.Fatalf("parse received re-INVITE: %v", err)
		}
		reinvite, _ = parsed.(*sip.Request)
		break
	}
	if reinvite == nil {
		t.Fatal("peer did not receive the original dialog's re-INVITE after rejection")
	}
	assertNATProfileContact(t, reinvite, "udp", oldContact.Addr().String(), int(oldContact.Port()))
	assertNATProfileSDP(t, reinvite, oldContact.Addr().String())
	if fresh := connect("after-rejection"); fresh.CallID().Value() == existing.CallID().Value() {
		t.Fatal("new call reused the original dialog")
	}
}

func startWANFaultRegistrar(t *testing.T, config SipInstanceConfig, oldContact, newContact netip.AddrPort) (int, <-chan *sip.Request) {
	t.Helper()
	conn := newNATLoopbackSocket(t)
	server, err := sipgo.NewServer(newSIPInfoTestUA(t))
	if err != nil {
		t.Fatal(err)
	}
	requests := make(chan *sip.Request, 8)
	server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		active, replace := matchWANRegisterContacts(req, config, oldContact, newContact)
		status, reason := sip.StatusBadRequest, "Unexpected Contact"
		switch {
		case replace:
			status, reason = sip.StatusForbidden, "Forbidden"
		case active:
			status, reason = sip.StatusOK, "OK"
		case len(req.GetHeaders("contact")) == 1 && matchWANRegisterContact(req.Contact(), config, oldContact) && wanRegisterExpiry(req, req.Contact()) == 0:
			status, reason = sip.StatusOK, "OK"
		}
		select {
		case requests <- req.Clone():
		default:
			t.Error("registrar received too many REGISTER requests")
		}
		if err := tx.Respond(sip.NewResponseFromRequest(req, status, reason, nil)); err != nil {
			t.Errorf("send REGISTER response: %v", err)
		}
	})
	done := make(chan error, 1)
	go func() { done <- server.ServeUDP(conn) }()
	t.Cleanup(func() {
		_ = conn.Close()
		select {
		case err := <-done:
			if err != nil && !errors.Is(err, net.ErrClosed) {
				t.Errorf("serve WAN registrar: %v", err)
			}
		case <-time.After(time.Second):
			t.Error("WAN registrar did not stop")
		}
	})
	return conn.LocalAddr().(*net.UDPAddr).Port, requests
}

func matchWANRegisterContacts(req *sip.Request, config SipInstanceConfig, oldContact, newContact netip.AddrPort) (active, replace bool) {
	if req.Method != sip.REGISTER || req.To() == nil || req.To().Address.User != config.DN ||
		!strings.EqualFold(req.Transport(), config.PBXTransport) {
		return false, false
	}
	headers := req.GetHeaders("contact")
	switch len(headers) {
	case 1:
		contact := req.Contact()
		return matchWANRegisterContact(contact, config, oldContact) && wanRegisterExpiry(req, contact) > 0, false
	case 2:
		var expired, added bool
		for _, header := range headers {
			contact, ok := header.(*sip.ContactHeader)
			if !ok {
				return false, false
			}
			expiry := wanRegisterExpiry(req, contact)
			expired = expired || expiry == 0 && matchWANRegisterContact(contact, config, oldContact)
			added = added || expiry > 0 && matchWANRegisterContact(contact, config, newContact)
		}
		return false, expired && added
	default:
		return false, false
	}
}

func matchWANRegisterContact(contact *sip.ContactHeader, config SipInstanceConfig, advertised netip.AddrPort) bool {
	if contact == nil {
		return false
	}
	uri := contact.Address
	transport, _ := uri.UriParams.Get("transport")
	return uri.User == config.DN && uri.Host == advertised.Addr().String() && uri.Port == int(advertised.Port()) &&
		uri.IsEncrypted() == (config.PBXTransport == "tls") &&
		(strings.EqualFold(transport, config.PBXTransport) || transport == "" && config.PBXTransport == "udp")
}

func wanRegisterExpiry(req *sip.Request, contact *sip.ContactHeader) int {
	value, ok := contact.Params.Get("expires")
	if !ok {
		value = headerValue(req.GetHeader("Expires"))
	}
	if expiry, err := strconv.Atoi(value); err == nil {
		return expiry
	}
	return -1
}

func requireWANRegisterProgress(t *testing.T, previous, current *sip.Request) {
	t.Helper()
	if previous.CallID() == nil || current.CallID() == nil || previous.CSeq() == nil || current.CSeq() == nil ||
		previous.Via() == nil || current.Via() == nil || previous.To().Address.String() != current.To().Address.String() ||
		previous.CallID().Value() != current.CallID().Value() || current.CSeq().SeqNo <= previous.CSeq().SeqNo {
		t.Fatalf("REGISTER did not use the same binding identity with increasing CSeq: %v -> %v", previous.CSeq(), current.CSeq())
	}
	before, _ := previous.Via().Params.Get("branch")
	after, _ := current.Via().Params.Get("branch")
	if before == "" || after == "" || before == after {
		t.Fatalf("REGISTER did not open a new transaction: Via branch %q -> %q", before, after)
	}
}
