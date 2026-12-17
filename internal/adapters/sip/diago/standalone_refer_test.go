package diago

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"testing"
	"time"

	stack "github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestStandaloneReferCallUsesFinalSipfragWithoutAnActiveCall(t *testing.T) {
	type notice struct {
		code              int
		state             string
		wrongID, wrongTag bool
		response          int
	}
	for _, tc := range []struct {
		name                 string
		early                bool
		accept               int
		auth, noSubscription bool
		notices              []notice
		failed               bool
		tls                  bool
	}{
		{name: "accepted with early final", early: true, accept: 202, notices: []notice{{200, "terminated", false, false, 200}}},
		{name: "accepted with progress and final", accept: 200, notices: []notice{{100, "active", false, false, 200}, {200, "terminated", false, false, 200}}},
		{name: "verified TLS with final notification", tls: true, accept: 202, notices: []notice{{200, "terminated", false, false, 200}}},
		{name: "proxy challenge is retried on the same subscription", accept: 202, auth: true, notices: []notice{{200, "terminated", false, false, 200}}},
		{name: "no subscription is not success", accept: 202, noSubscription: true, failed: true},
		{name: "ignores wrong subscription ID and wrong dialog tag", accept: 202, notices: []notice{{200, "terminated", true, false, 481}, {200, "terminated", false, true, 481}, {486, "terminated", false, false, 200}}, failed: true},
		{name: "acceptance alone times out", accept: 202, notices: []notice{{180, "active", false, false, 200}}, failed: true},
		{name: "rejected REFER", accept: 403, failed: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var port int
			var serve func(*sipgo.Server) error
			var uaOpts []sipgo.UserAgentOption
			phone := map[string]any{"dn": "100", "register": false, "registerAuth": tc.auth, "authId": "controller", "authPassword": "lab-password", "pbxHost": "127.0.0.1"}
			if tc.tls {
				crt, key := newSIPTLSFixture(t)
				outbound, inbound, err := loadSIPTLSConfigs(SipInstanceConfig{TLSCAFile: crt, TLSCertFile: crt, TLSKeyFile: key})
				if err != nil {
					t.Fatal(err)
				}
				ln, err := tls.Listen("tcp4", "127.0.0.1:0", inbound)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = ln.Close() })
				port = ln.Addr().(*net.TCPAddr).Port
				serve = func(server *sipgo.Server) error { return server.ServeTLS(ln) }
				uaOpts = append(uaOpts, sipgo.WithUserAgenTLSConfig(outbound))
				phone["pbxTransport"], phone["tlsCertFile"], phone["tlsKeyFile"], phone["tlsCaFile"] = "tls", crt, key, crt
				phone["register"] = true
			} else {
				requireUDPNetworking(t)
				conn, err := net.ListenPacket("udp4", "127.0.0.1:0")
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = conn.Close() })
				port = conn.LocalAddr().(*net.UDPAddr).Port
				serve = func(server *sipgo.Server) error { return server.ServeUDP(conn) }
			}
			phone["pbxPort"] = fmt.Sprint(port)
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			ua, err := sipgo.NewUA(uaOpts...)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = ua.Close() })
			srv, err := sipgo.NewServer(ua)
			if err != nil {
				t.Fatal(err)
			}
			if tc.tls {
				srv.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
					_ = tx.Respond(sip.NewResponseFromRequest(req, 200, "OK", nil))
				})
			}
			client, err := sipgo.NewClient(ua)
			if err != nil {
				t.Fatal(err)
			}
			peerResult := make(chan error, 1)
			srv.OnRefer(func(req *sip.Request, tx sip.ServerTransaction) {
				if tc.auth && req.GetHeader("Proxy-Authorization") == nil {
					challenge := sip.NewResponseFromRequest(req, 407, "Proxy Authentication Required", nil)
					challenge.AppendHeader(sip.NewHeader("Proxy-Authenticate", `Digest realm="lab", nonce="lab-nonce", algorithm=MD5`))
					if err := tx.Respond(challenge); err != nil {
						peerResult <- err
					}
					return
				}
				peerResult <- func() error {
					to := req.To()
					if to == nil || to.Params.Has("tag") || req.Contact() == nil || req.From() == nil || req.CallID() == nil || req.CSeq() == nil || req.Recipient.User != "200" {
						return fmt.Errorf("expected standalone REFER to 200 with contact and fresh dialog headers: %s", req.StartLine())
					}
					target, err := stack.ReferToURI(req)
					if err != nil || target.User != "300" || target.Host != "127.0.0.1" || target.Port != port {
						return fmt.Errorf("unexpected Refer-To %s: %v", target.String(), err)
					}
					res := sip.NewResponseFromRequest(req, tc.accept, "Test response", nil)
					res.To().Params.Add("tag", "test-remote-tag")
					if tc.noSubscription {
						res.AppendHeader(sip.NewHeader("Refer-Sub", "false"))
					}
					if !tc.early {
						if err := tx.Respond(res); err != nil {
							return err
						}
					}
					for i, n := range tc.notices {
						notify := sip.NewRequest(sip.NOTIFY, req.Contact().Address)
						notify.SetTransport(req.Transport())
						notify.AppendHeader(sip.NewHeader("From", "<sip:200@127.0.0.1>;tag=test-remote-tag"))
						to := req.From().Value()
						if n.wrongTag {
							to = "<sip:100@127.0.0.1>;tag=wrong-local-tag"
						}
						notify.AppendHeader(sip.NewHeader("To", to))
						notify.AppendHeader(sip.HeaderClone(req.CallID()))
						notify.AppendHeader(&sip.CSeqHeader{SeqNo: uint32(i + 1), MethodName: sip.NOTIFY})
						id := req.CSeq().SeqNo
						if n.wrongID {
							id++
						}
						notify.AppendHeader(sip.NewHeader("Event", fmt.Sprintf("refer;id=%d", id)))
						notify.AppendHeader(sip.NewHeader("Subscription-State", n.state))
						notify.AppendHeader(sip.NewHeader("Content-Type", "message/sipfrag;version=2.0"))
						notify.SetBody([]byte(fmt.Sprintf("SIP/2.0 %d Test status\r\n", n.code)))
						response, err := client.Do(ctx, notify)
						if err != nil {
							return err
						}
						if response.StatusCode != n.response {
							return fmt.Errorf("NOTIFY received %d; want %d", response.StatusCode, n.response)
						}
					}
					if tc.early {
						return tx.Respond(res)
					}
					return nil
				}()
			})
			go func() { _ = serve(srv) }()
			engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
			nodes := []FlowNode{
				{ID: "controller", Type: "sipInstance", Data: phone},
				{ID: "remote", Type: "command", Data: map[string]any{"command": "ReferCall", "referRecipient": "200", "number": "300", "timeout": 400}},
			}
			scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", tc.name, buildTestFlowData(t, nodes, []FlowEdge{{ID: "start", Source: "controller", Target: "remote"}}))
			if err != nil {
				t.Fatal(err)
			}
			if err := engine.StartScenario(scenario.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			})
			select {
			case err := <-peerResult:
				if err != nil {
					t.Fatal(err)
				}
			case <-ctx.Done():
				t.Fatal("peer received no standalone REFER")
			}
			state := NodeStateCompleted
			if tc.failed {
				state = NodeStateFailed
			}
			if !waitForNodeState(t, events, "remote", state, time.Second) {
				t.Fatalf("node did not become %s: %+v", state, events.GetEventsByName(EventFailed))
			}
		})
	}
}
