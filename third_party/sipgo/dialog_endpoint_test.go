package sipgo

import (
	"context"
	"errors"
	"testing"

	"github.com/emiago/sipgo/sip"
)

func TestDialogLocalEndpointRequests(t *testing.T) {
	type session interface {
		TransactionRequest(context.Context, *sip.Request) (sip.ClientTransaction, error)
		LocalContact() *sip.ContactHeader
		SetLocalEndpoint(*sip.ContactHeader, *Client)
		WriteRequest(*sip.Request) error
	}
	clientRole := func(d *Dialog, ua *DialogUA) session {
		s := &DialogClientSession{UA: ua}
		s.InviteRequest, s.InviteResponse = d.InviteRequest, d.InviteResponse
		s.lastCSeqNo.Store(41)
		return s
	}
	serverRole := func(d *Dialog, ua *DialogUA) session {
		s := &DialogServerSession{ua: ua}
		s.InviteRequest, s.InviteResponse = d.InviteRequest, d.InviteResponse
		s.lastCSeqNo.Store(41)
		return s
	}
	for _, tc := range []struct {
		name      string
		localUser string
		newDialog func(*Dialog, *DialogUA) session
	}{
		{name: "client", localUser: "1001", newDialog: clientRole},
		{name: "server", localUser: "2002", newDialog: serverRole},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			baseErr, nextErr := errors.New("base transport"), errors.New("next transport")
			base := endpointTestClient("192.0.2.1", baseErr)
			next := endpointTestClient("192.0.2.2", nextErr)
			ua := &DialogUA{Client: base, ContactHDR: *endpointTestContact("template", "192.0.2.1")}
			d := tc.newDialog(endpointTestInvite(t), ua)
			other := tc.newDialog(endpointTestInvite(t), ua)
			initial := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", Host: "192.0.2.50"})
			_, err := d.TransactionRequest(ctx, initial)
			assertEndpointRequest(t, initial, err, baseErr, "template", "192.0.2.1", "192.0.2.1", 42)
			scopedContact := endpointTestContact(tc.localUser, "192.0.2.4")
			scoped := WithDialogEndpoint(ctx, scopedContact, endpointTestClient("192.0.2.4", nil))
			scopedContact.Address.Host = "192.0.2.99"
			migration := sip.NewRequest(sip.INVITE, initial.Recipient)
			_, err = d.TransactionRequest(scoped, migration)
			assertEndpointRequest(t, migration, err, nil, tc.localUser, "192.0.2.4", "192.0.2.4", 43)
			notify := sip.NewRequest(sip.NOTIFY, initial.Recipient)
			_, err = d.TransactionRequest(ctx, notify)
			assertEndpointRequest(t, notify, err, baseErr, "template", "192.0.2.1", "192.0.2.1", 44)
			ack := sip.NewRequest(sip.ACK, initial.Recipient)
			ack.AppendHeader(&sip.CSeqHeader{SeqNo: 43, MethodName: sip.ACK})
			switch s := d.(type) {
			case *DialogClientSession:
				s.state.Store(int32(sip.DialogStateEnded))
				err = s.WriteAck(scoped, ack)
				if s.LoadState() != sip.DialogStateEnded {
					t.Fatalf("re-INVITE ACK changed ended state to %v", s.LoadState())
				}
			case *DialogServerSession:
				err = s.WriteRequestContext(scoped, ack)
			}
			assertEndpointRequest(t, ack, err, nil, tc.localUser, "192.0.2.4", "192.0.2.4", 43)
			contact := d.LocalContact()
			if got := contact.Address.User; got != tc.localUser {
				t.Fatalf("local Contact user = %q, want %q", got, tc.localUser)
			}
			contact.Address.Host = "192.0.2.2"
			contact.Address.UriParams.Add("transport", "udp")
			d.SetLocalEndpoint(contact, next)
			contact.Address.Host = "192.0.2.99"
			contact.Address.UriParams.Add("transport", "tls")
			d.LocalContact().Address.UriParams.Add("transport", "tcp")

			updated := sip.NewRequest(sip.INVITE, initial.Recipient)
			_, err = d.TransactionRequest(ctx, updated)
			assertEndpointRequest(t, updated, err, nextErr, tc.localUser, "192.0.2.2", "192.0.2.2", 45)
			if got := updated.Contact().Address.UriParams.GetOr("transport", ""); got != "udp" {
				t.Fatalf("published Contact transport = %q, want udp", got)
			}
			updated.Contact().Address.UriParams.Add("transport", "tcp")
			replace := sip.NewRequest(sip.INVITE, initial.Recipient)
			_, err = d.TransactionRequest(scoped, replace)
			assertEndpointRequest(t, replace, err, nil, tc.localUser, "192.0.2.4", "192.0.2.4", 46)

			explicit := sip.NewRequest(sip.OPTIONS, initial.Recipient)
			explicit.AppendHeader(endpointTestContact("explicit", "192.0.2.3"))
			assertEndpointRequest(t, explicit, d.WriteRequest(explicit), nextErr, "explicit", "192.0.2.3", "192.0.2.2", 47)
			if got := d.LocalContact().Address.UriParams.GetOr("transport", ""); got != "udp" {
				t.Fatalf("request mutated committed Contact transport to %q", got)
			}

			unrelated := sip.NewRequest(sip.INVITE, initial.Recipient)
			_, err = other.TransactionRequest(ctx, unrelated)
			assertEndpointRequest(t, unrelated, err, baseErr, "template", "192.0.2.1", "192.0.2.1", 42)
		})
	}
}

func endpointTestContact(user, host string) *sip.ContactHeader {
	return &sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: user, Host: host, Port: 5060}}
}

type endpointTestRequester struct{ err error }

func (r endpointTestRequester) Request(context.Context, *sip.Request) (sip.ClientTransaction, error) {
	return nil, r.err
}

func endpointTestClient(host string, err error) *Client {
	return &Client{host: host, port: 5060, TxRequester: endpointTestRequester{err: err}}
}

func endpointTestInvite(t *testing.T) *Dialog {
	t.Helper()
	msg, err := sip.ParseMessage([]byte("INVITE sip:2002@192.0.2.50 SIP/2.0\r\n" +
		"Via: SIP/2.0/UDP 192.0.2.1:5060;branch=z9hG4bKtest\r\n" +
		"From: <sip:1001@192.0.2.1>;tag=caller\r\nTo: <sip:2002@192.0.2.50>\r\n" +
		"Call-ID: endpoint-test\r\nCSeq: 41 INVITE\r\nContact: <sip:1001@192.0.2.1:5060>\r\nContent-Length: 0\r\n\r\n"))
	if err != nil {
		t.Fatal(err)
	}
	invite := msg.(*sip.Request)
	res := sip.NewResponseFromRequest(invite, sip.StatusOK, "OK", nil)
	res.To().Params.Add("tag", "callee")
	res.AppendHeader(endpointTestContact("2002", "192.0.2.50"))
	return &Dialog{InviteRequest: invite, InviteResponse: res}
}

func assertEndpointRequest(t *testing.T, req *sip.Request, err, wantErr error, user, contactHost, viaHost string, seq uint32) {
	t.Helper()
	if !errors.Is(err, wantErr) {
		t.Fatalf("request result = %v, want %v", err, wantErr)
	}
	if contact := req.Contact(); contact == nil || contact.Address.User != user || contact.Address.Host != contactHost {
		t.Errorf("Contact = %v, want %s@%s", contact, user, contactHost)
	}
	if via := req.Via(); via == nil || via.Host != viaHost {
		t.Errorf("Via = %v, want %s", via, viaHost)
	}
	if req.CSeq().SeqNo != seq || req.CSeq().MethodName != req.Method {
		t.Errorf("CSeq = %v, want %d %s", req.CSeq(), seq, req.Method)
	}
	if req.CallID().Value() != "endpoint-test" || req.Destination() != "192.0.2.50:5060" {
		t.Errorf("request left dialog: %s to %s", req.CallID(), req.Destination())
	}
}
