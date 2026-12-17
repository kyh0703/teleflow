package diago

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/netip"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestUpdateWANIPReconcilesLostRegisterResponse(t *testing.T) {
	for _, applied := range []bool{true, false} {
		name := "previous binding remains"
		if applied {
			name = "new binding committed"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
			defer cancel()
			oldContact := netip.MustParseAddrPort("192.0.2.10:26061")
			newContact := netip.MustParseAddrPort("192.0.2.20:26061")
			cert, key := writeSIPTLSFixture(t, []net.IP{net.IPv4(127, 0, 0, 1), oldContact.Addr().AsSlice(), newContact.Addr().AsSlice()})
			config := SipInstanceConfig{
				ID: "phone", DN: "4200", Register: true, PBXTransport: "tls", Codecs: []string{"PCMU"},
				NATBindIP: "127.0.0.1", NATSIPIP: oldContact.Addr().String(), NATSIPPort: int(oldContact.Port()),
				NATMediaIP: oldContact.Addr().String(), PBXHost: "127.0.0.1", TLSServerName: "localhost",
				TLSCertFile: cert, TLSKeyFile: key, TLSCAFile: cert,
			}
			port, requests, invites := startWANRegisterResponseLossPeer(t, config, oldContact, newContact, applied)
			config.PBXPort = strconv.Itoa(port)
			engine := NewEngine(nil)
			engine.SetContext(ctx)
			ex := NewExecutor(engine, engine.im)
			defer func() {
				if err := engine.im.Cleanup(); err != nil {
					t.Error(err)
				}
			}()
			if err := engine.im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{config.ID: {Config: config}}}); err != nil {
				t.Fatal(err)
			}
			if err := engine.im.StartServing(ctx); err != nil {
				t.Fatal(err)
			}
			if _, err := engine.im.StartRegistration(ctx, config.ID, false); err != nil {
				t.Fatal(err)
			}
			initial := receiveNATProfileMessage(t, ctx, requests)
			update := &GraphNode{Command: "UpdateWANIP", Data: map[string]any{"wanIp": newContact.Addr().String()}, Timeout: 6 * time.Second}
			err := ex.executeCommand(ctx, config.ID, update)
			replacement := receiveNATProfileMessage(t, ctx, requests)
			if _, replace := matchWANRegisterContacts(replacement, config, oldContact, newContact); !replace {
				t.Fatal("missing first REGISTER with the old Contact removal and new Contact addition")
			}
			requireWANRegisterProgress(t, initial, replacement)
			select {
			case query := <-requests:
				if query.Contact() != nil || query.GetHeader("Expires") != nil {
					t.Fatal("the next REGISTER changed bindings instead of reading them")
				}
				requireWANRegisterProgress(t, replacement, query)
			default:
				t.Fatalf("missing read-only REGISTER after losing the mutation response: %v", err)
			}

			want := oldContact
			if applied {
				want = newContact
				if err != nil {
					t.Fatalf("expected a confirmed address update after querying the registrar: %v", err)
				}
			} else if err == nil {
				t.Fatal("address update reported success while the registrar still held the old Contact")
			}
			inst, err := engine.im.GetInstance(config.ID)
			if err != nil {
				t.Fatal(err)
			}
			if err := inst.registerTx.Qualify(ctx); err != nil {
				t.Fatal(err)
			}
			refresh := receiveNATProfileMessage(t, ctx, requests)
			if len(refresh.GetHeaders("contact")) != 1 || !matchWANRegisterContact(refresh.Contact(), config, want) {
				t.Fatal("subsequent refresh did not use the confirmed binding")
			}

			target := sipContactURI("echo", "127.0.0.1", port, "tls")
			dialog, err := inst.UA.NewDialog(target, diago.NewDialogOptions{Transport: "tls"})
			if err != nil {
				t.Fatal(err)
			}
			defer dialog.Close()
			if _, err := dialog.Invite(ctx, diago.InviteClientOptions{}); err == nil {
				t.Fatal("probe peer intentionally rejects the INVITE after inspecting its address")
			}
			invite := receiveNATProfileMessage(t, ctx, invites)
			assertNATProfileContact(t, invite, "tls", want.Addr().String(), int(want.Port()))
			assertNATProfileSDP(t, invite, want.Addr().String())
		})
	}
}

func startWANRegisterResponseLossPeer(t *testing.T, config SipInstanceConfig, oldContact, newContact netip.AddrPort, applied bool) (int, <-chan *sip.Request, <-chan *sip.Request) {
	t.Helper()
	_, listenerConfig, err := loadSIPTLSConfigs(config)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := tls.Listen("tcp4", "127.0.0.1:0", listenerConfig)
	if err != nil {
		t.Fatal(err)
	}
	server, err := sipgo.NewServer(newSIPInfoTestUA(t))
	if err != nil {
		_ = listener.Close()
		t.Fatal(err)
	}
	requests, invites := make(chan *sip.Request, 8), make(chan *sip.Request, 1)
	var mu sync.Mutex
	var binding *sip.ContactHeader
	server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		mu.Lock()
		defer mu.Unlock()
		requests <- req.Clone()
		_, replace := matchWANRegisterContacts(req, config, oldContact, newContact)
		if replace {
			if applied {
				for _, header := range req.GetHeaders("contact") {
					contact, _ := header.(*sip.ContactHeader)
					if matchWANRegisterContact(contact, config, newContact) {
						binding = contact.Clone()
					}
				}
			}
			stream := tx.(*sip.ServerTx).Connection().(*sip.TCPConnection)
			socket := stream.Conn.(*tls.Conn).NetConn().(*net.TCPConn)
			if err := socket.SetLinger(0); err != nil {
				t.Error(err)
			}
			if err := socket.Close(); err != nil {
				t.Error(err)
			}
			return
		}
		if contact := req.Contact(); contact != nil {
			if wanRegisterExpiry(req, contact) == 0 {
				binding = nil
			} else {
				binding = contact.Clone()
			}
		}
		res := sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil)
		if binding != nil {
			contact := binding.Clone()
			contact.Params.Add("expires", "300")
			res.AppendHeader(contact)
		}
		if err := tx.Respond(res); err != nil {
			t.Error(err)
		}
	})
	server.OnInvite(func(req *sip.Request, tx sip.ServerTransaction) {
		invites <- req.Clone()
		_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBusyHere, "Busy Here", nil))
	})
	done := make(chan error, 1)
	go func() { done <- server.ServeTLS(listener) }()
	t.Cleanup(func() {
		_ = listener.Close()
		if err := <-done; !errors.Is(err, net.ErrClosed) {
			t.Errorf("WAN registrar TLS listener: %v", err)
		}
	})
	return listener.Addr().(*net.TCPAddr).Port, requests, invites
}
