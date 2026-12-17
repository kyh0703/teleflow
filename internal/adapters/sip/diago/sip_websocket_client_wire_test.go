package diago

import (
	"crypto/md5"
	"crypto/tls"
	"fmt"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
	"github.com/icholy/digest"
)

type wsWirePeer struct {
	t                  *testing.T
	conn               net.Conn
	client             bool
	transport, contact string
}

func (p wsWirePeer) send(data string) {
	p.t.Helper()
	write := wsutil.WriteServerText
	if p.client {
		write = wsutil.WriteClientText
	}
	if err := write(p.conn, []byte(data)); err != nil {
		p.t.Fatal(err)
	}
}

func (p wsWirePeer) receive(method sip.RequestMethod, status int) sip.Message {
	p.t.Helper()
	read := wsutil.ReadClientData
	if p.client {
		read = wsutil.ReadServerData
	}
	for {
		data, op, err := read(p.conn)
		if err != nil || op != ws.OpText {
			p.t.Fatalf("reading %s %d: %v, %v", method, status, op, err)
		}
		msg, err := sipWireParser.ParseSIP(data)
		if err != nil {
			p.t.Fatal(err)
		}
		code := 0
		if r, ok := msg.(*sip.Response); ok {
			code = r.StatusCode
			if code == 100 {
				continue
			}
		}
		if msg.CSeq().MethodName != method || code != status || msg.Via().Transport != p.transport || msg.CallID().Value() == "" {
			p.t.Fatalf("want %s %d on %s, got %s status %d", method, status, p.transport, msg.CSeq(), code)
		}
		return msg
	}
}

const wsAudioSDP = "v=0\r\no=peer 123 123 IN IP4 127.0.0.1\r\ns=call\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 30200 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=sendrecv\r\n"

func (p wsWirePeer) invite(target string) {
	p.t.Helper()
	p.send(fmt.Sprintf("INVITE %s SIP/2.0\r\nVia: SIP/2.0/%s peer.invalid;branch=z9hG4bK-%s;rport\r\nFrom: <sip:200@localhost>;tag=caller\r\nTo: <sip:100@localhost>\r\nCall-ID: peer-call\r\nCSeq: 1 INVITE\r\nContact: <%s>\r\nMax-Forwards: 70\r\nContent-Type: application/sdp\r\nContent-Length: %d\r\n\r\n%s", target, p.transport, sip.GenerateTagN(12), p.contact, len(wsAudioSDP), wsAudioSDP))
}

func (p wsWirePeer) call(incoming bool, target string) string {
	p.t.Helper()
	id := "peer-call"
	if incoming {
		p.invite(target)
		ring := p.receive(sip.INVITE, 180)
		ok := p.receive(sip.INVITE, 200).(*sip.Response)
		if ring.CallID().Value() != id || ok.CallID().Value() != id || !strings.Contains(string(ok.Body()), "RTP/AVP 0") {
			p.t.Fatal("wrong dialog or SDP")
		}
		p.send(fmt.Sprintf("ACK %s SIP/2.0\r\nVia: SIP/2.0/%s peer.invalid;branch=z9hG4bK-ack;rport\r\n%s\r\n%s\r\nCall-ID: %s\r\nCSeq: 1 ACK\r\nMax-Forwards: 70\r\nContent-Length: 0\r\n\r\n", ok.Contact().Address.String(), p.transport, ok.From(), ok.To(), id))
	} else {
		req := p.receive(sip.INVITE, 0).(*sip.Request)
		id = req.CallID().Value()
		if req.Recipient.String() != p.contact || req.To().Address.User != "200" || !strings.Contains(string(req.Body()), "RTP/AVP 0") {
			p.t.Fatalf("unexpected INVITE %s to %s", req.Recipient.String(), req.To())
		}
		p.answer(req)
	}
	bye := p.receive(sip.BYE, 0).(*sip.Request)
	if bye.CallID().Value() != id {
		p.t.Fatal("BYE on wrong dialog")
	}
	p.send(sip.NewResponseFromRequest(bye, 200, "OK", nil).String())
	return id
}

func (p wsWirePeer) answer(req *sip.Request) {
	p.t.Helper()
	for _, code := range []int{180, 200} {
		res := sip.NewResponseFromRequest(req, code, sipResponseReasonPhrase(code), nil)
		res.To().Params.Add("tag", "callee")
		res.AppendHeader(sip.NewHeader("Contact", "<"+p.contact+">"))
		if code == 200 {
			res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
			res.SetBody([]byte(wsAudioSDP))
		}
		p.send(res.String())
	}
	if p.receive(sip.ACK, 0).CallID().Value() != req.CallID().Value() {
		p.t.Fatal("ACK on wrong dialog")
	}
}

func wsClientFlow(t *testing.T, data map[string]any, incoming bool) string {
	nodes := []FlowNode{{ID: "phone", Type: "phone", Data: data}}
	var edges []FlowEdge
	add := func(id, kind string, data map[string]any) {
		edges = append(edges, FlowEdge{ID: id, Source: nodes[len(nodes)-1].ID, Target: id, SourceHandle: "success"})
		nodes = append(nodes, FlowNode{ID: id, Type: kind, Data: data})
	}
	if incoming {
		add("incoming", "event", map[string]any{"event": "Incoming", "timeout": 3000})
		add("ring", "command", map[string]any{"command": "Ringing"})
		add("answer", "command", map[string]any{"command": "Answer"})
	} else {
		add("dial", "command", map[string]any{"command": "MakeCall", "number": "200"})
		add("connected", "event", map[string]any{"event": "Connected", "timeout": 3000})
	}
	add("release", "command", map[string]any{"command": "Release"})
	return buildTestFlowData(t, nodes, edges)
}

func TestSIPWebSocketClientRegisteredCall(t *testing.T) {
	for _, transport := range []string{"WS", "WSS"} {
		for _, direction := range []string{"incoming", "outgoing"} {
			t.Run(transport+"/"+direction, func(t *testing.T) {
				incoming := direction == "incoming"
				ln, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
				if err != nil {
					t.Fatal(err)
				}
				defer ln.Close()
				deadline := time.Now().Add(5 * time.Second)
				if err := ln.SetDeadline(deadline); err != nil {
					t.Fatal(err)
				}
				cfg := map[string]any{"dn": "100", "register": true, "registerAuth": true, "authId": "alice", "authPassword": "wire-pass", "pbxHost": "127.0.0.1", "pbxPort": strconv.Itoa(ln.Addr().(*net.TCPAddr).Port), "pbxTransport": transport, "wsPath": "/pbx/sip", "codecs": []string{"PCMU"}}
				var serverTLS *tls.Config
				scheme := "sip"
				if transport == "WSS" {
					scheme = "sips"
					cert, key := newSIPTLSFixture(t)
					cfg["tlsCertFile"], cfg["tlsKeyFile"], cfg["tlsCaFile"] = cert, key, cert
					_, serverTLS, err = loadSIPTLSConfigs(SipInstanceConfig{TLSCertFile: cert, TLSKeyFile: key})
					if err != nil {
						t.Fatal(err)
					}
				}
				eng, repo, events := newTestEngine(t, 19100)
				scn, err := repo.CreateScenario(t.Context(), "default", direction)
				if err != nil {
					t.Fatal(err)
				}
				if err := repo.SaveScenario(t.Context(), scn.ID, wsClientFlow(t, cfg, incoming)); err != nil {
					t.Fatal(err)
				}
				started := make(chan error, 1)
				go func() { started <- eng.StartScenario(scn.ID) }()
				defer func() {
					if eng.IsRunning() {
						_ = eng.StopScenario()
					}
				}()
				conn, err := ln.Accept()
				if err != nil {
					select {
					case e := <-started:
						t.Fatal(e)
					default:
						t.Fatal(err)
					}
				}
				defer conn.Close()
				if err := conn.SetDeadline(deadline); err != nil {
					t.Fatal(err)
				}
				if serverTLS != nil {
					conn = tls.Server(conn, serverTLS)
				}
				u := ws.Upgrader{Protocol: func(v []byte) bool { return string(v) == "sip" }, OnRequest: func(path []byte) error {
					if string(path) != "/pbx/sip" {
						return fmt.Errorf("wrong path %q", path)
					}
					return nil
				}}
				if hs, err := u.Upgrade(conn); err != nil || hs.Protocol != "sip" {
					t.Fatalf("upgrade: %v %s", err, hs.Protocol)
				}
				peer := wsWirePeer{t: t, conn: conn, transport: transport, contact: scheme + ":200@" + ln.Addr().String() + ";transport=ws"}
				first := peer.receive(sip.REGISTER, 0).(*sip.Request)
				challenge := sip.NewResponseFromRequest(first, 401, "Unauthorized", nil)
				challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="challenge", algorithm=MD5`))
				peer.send(challenge.String())
				req := peer.receive(sip.REGISTER, 0).(*sip.Request)
				cred, err := digest.ParseCredentials(headerValue(req.GetHeader("Authorization")))
				hash := func(v string) string { return fmt.Sprintf("%x", md5.Sum([]byte(v))) }
				want := hash(hash("alice:pbx:wire-pass") + ":challenge:" + hash("REGISTER:"+req.Recipient.String()))
				if err != nil || cred.Username != "alice" || cred.Nonce != "challenge" || cred.Realm != "pbx" || cred.URI != req.Recipient.String() || cred.Response != want || req.CallID().Value() != first.CallID().Value() || req.CSeq().SeqNo <= first.CSeq().SeqNo {
					t.Fatal("invalid Digest retry")
				}
				peer.send(sip.NewResponseFromRequest(req, 200, "OK", nil).String())
				if err := <-started; err != nil {
					t.Fatal(err)
				}
				id := peer.call(incoming, req.Contact().Address.String())
				last := peer.receive(sip.REGISTER, 0).(*sip.Request)
				if id == req.CallID().Value() || last.CallID().Value() != req.CallID().Value() || last.GetHeader("Expires").Value() != "0" {
					t.Fatal("wrong dialog or deregistration")
				}
				peer.send(sip.NewResponseFromRequest(last, 200, "OK", nil).String())
				if !waitForEvent(t, events, EventCompleted, time.Second) {
					t.Fatalf("call failed: %v", events.GetEventsByName(EventFailed))
				}
				checkWebSocketTrace(t, events, peer, req.CallID().Value(), id, false, incoming, cred.Response)
				if err := ln.SetDeadline(time.Now().Add(10 * time.Millisecond)); err != nil {
					t.Fatal(err)
				}
				if extra, err := ln.Accept(); err == nil {
					extra.Close()
					t.Fatal("opened another connection")
				} else if e, ok := err.(net.Error); !ok || !e.Timeout() {
					t.Fatal(err)
				}
			})
		}
	}
}
