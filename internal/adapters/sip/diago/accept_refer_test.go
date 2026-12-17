package diago

import (
	"context"
	"fmt"
	"net"
	"sync/atomic"
	"testing"
	"time"

	stack "github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestAcceptReferAuthenticatesAndDialsOnlyConfiguredDestination(t *testing.T) {
	for _, code := range []int{200, 486} {
		t.Run(fmt.Sprint(code), func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			conn, err := net.ListenPacket("udp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			port := conn.LocalAddr().(*net.UDPAddr).Port
			ua := newSIPInfoTestUA(t)
			server, err := sipgo.NewServer(ua)
			if err != nil {
				t.Fatal(err)
			}
			client, err := sipgo.NewClient(ua, sipgo.WithClientConnectionAddr(conn.LocalAddr().String()))
			if err != nil {
				t.Fatal(err)
			}
			notifies := make(chan *sip.Request, 8)
			invites := make(chan *sip.Request, 8)
			acks := make(chan struct{}, 8)
			var dialed atomic.Int32
			server.OnNotify(func(req *sip.Request, tx sip.ServerTransaction) {
				notifies <- req.Clone()
				_ = tx.Respond(sip.NewResponseFromRequest(req, 200, "OK", nil))
			})
			server.OnInvite(func(req *sip.Request, tx sip.ServerTransaction) {
				dialed.Add(1)
				invites <- req.Clone()
				var body []byte
				if code == 200 {
					body = req.Body()
				}
				res := sip.NewResponseFromRequest(req, code, sipResponseReasonPhrase(code), body)
				if code == 200 {
					res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
					res.AppendHeader(&sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: "300", Host: "127.0.0.1", Port: port}})
				}
				_ = tx.Respond(res)
			})
			server.OnAck(func(*sip.Request, sip.ServerTransaction) { acks <- struct{}{} })
			server.OnBye(func(req *sip.Request, tx sip.ServerTransaction) {
				_ = tx.Respond(sip.NewResponseFromRequest(req, 200, "OK", nil))
			})
			go func() { _ = server.ServeUDP(conn) }()

			receiverPort := nextAvailableUDPPort(t)
			engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
			nodes := []FlowNode{
				{ID: "phone", Type: "sipInstance", Data: map[string]any{"dn": "200", "pbxHost": "127.0.0.1", "pbxPort": fmt.Sprint(port), "register": false, "registerAuth": true, "authId": "controller", "authPassword": "lab-secret", "useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "localPort": fmt.Sprint(receiverPort)}},
				{ID: "accept", Type: "command", Data: map[string]any{"command": "AcceptRefer", "number": "300", "timeout": 3000}},
			}
			scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", t.Name(), buildTestFlowData(t, nodes, []FlowEdge{{ID: "start", Source: "phone", Target: "accept"}}))
			if err != nil {
				t.Fatal(err)
			}
			if err := engine.StartScenario(scenario.ID); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			}()
			waitRemoteAnswerLog(t, events, "AcceptRefer: waiting for authenticated REFER", time.Second)
			newRequest := func(target string) *sip.Request {
				req := sip.NewRequest(sip.REFER, sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1", Port: receiverPort})
				req.AppendHeader(sip.NewHeader("From", "<sip:100@127.0.0.1>;tag=controller-tag"))
				req.AppendHeader(&sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: "100", Host: "192.0.2.1", Port: 9}})
				req.AppendHeader(sip.NewHeader("Refer-To", "<"+target+">"))
				return req
			}
			expect := func(res *sip.Response, err error, want int) {
				t.Helper()
				if err != nil || res == nil || res.StatusCode != want {
					t.Fatalf("REFER response %v, error %v; want %d", res, err, want)
				}
			}
			res, err := client.Do(ctx, newRequest(fmt.Sprintf("sip:999@127.0.0.1:%d", port)))
			expect(res, err, 403)
			res, err = client.Do(ctx, newRequest("sip:300@elsewhere.test"))
			expect(res, err, 403)
			req := newRequest(fmt.Sprintf("sip:300@127.0.0.1:%d", port))
			res, err = client.Do(ctx, req)
			expect(res, err, 401)
			res, err = client.DoDigestAuth(ctx, req, res, sipgo.DigestAuth{Username: "controller", Password: "wrong"})
			expect(res, err, 401)
			if dialed.Load() != 0 {
				t.Fatal("an unauthenticated or mismatched REFER caused an INVITE")
			}
			req = newRequest(fmt.Sprintf("sip:300@127.0.0.1:%d", port))
			res, err = client.Do(ctx, req)
			expect(res, err, 401)
			res, err = client.DoDigestAuth(ctx, req, res, sipgo.DigestAuth{Username: "controller", Password: "lab-secret"})
			expect(res, err, 202)
			var final int
			for final == 0 {
				select {
				case msg := <-notifies:
					status, id, done, valid := stack.ReferNotifyStatus(msg)
					if !valid || id == nil || *id != req.CSeq().SeqNo || msg.CallID().Value() != req.CallID().Value() || msg.From().Params.GetOr("tag", "") != res.To().Params.GetOr("tag", "") {
						t.Fatalf("NOTIFY was not in the accepted REFER subscription: %s", msg.StartLine())
					}
					if done {
						final = status
					}
				case <-ctx.Done():
					t.Fatal("no final NOTIFY")
				}
			}
			select {
			case invite := <-invites:
				if invite.Recipient.User != "300" || invite.CallID().Value() == req.CallID().Value() {
					t.Fatalf("REFER did not create a separate INVITE to 300: %s", invite.StartLine())
				}
			case <-ctx.Done():
				t.Fatal("no outbound INVITE")
			}
			if final != code || dialed.Load() != 1 {
				t.Fatalf("final SIP code %d, INVITEs %d; want %d and 1", final, dialed.Load(), code)
			}
			state := NodeStateCompleted
			if code != 200 {
				state = NodeStateFailed
			} else {
				select {
				case <-acks:
				case <-ctx.Done():
					t.Fatal("no ACK for the outbound call")
				}
			}
			if !waitForNodeState(t, events, "accept", state, time.Second) {
				t.Fatalf("AcceptRefer did not reach %s", state)
			}
		})
	}
}
