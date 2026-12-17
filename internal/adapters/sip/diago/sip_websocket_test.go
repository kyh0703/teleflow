package diago

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"

	"teleflow/internal/core/execution/ports"
)

func TestSIPWebSocketRecipient(t *testing.T) {
	for _, tc := range []struct{ transport, target, want string }{
		{"ws", "sip:100@pbx.example", "sip:100@pbx.example:80;transport=ws"},
		{"WsS", "sips:100@pbx.example;Transport=WS", "sips:100@pbx.example:443;transport=ws"},
		{"wss", "sip:100@pbx.example:8443", "sips:100@pbx.example:8443;transport=ws"},
		{"WS", "sips:100@pbx.example;transport=ws", ""},
		{"WSS", "sips:100@pbx.example;transport=tcp", ""},
		{"WSS", "sip:100@pbx.example;transport=ws", ""},
	} {
		t.Run(tc.transport+"/"+tc.target, func(t *testing.T) {
			var recipient sip.Uri
			if err := sip.ParseUri(tc.target, &recipient); err != nil {
				t.Fatal(err)
			}
			transport, err := prepareOutboundRecipient(&recipient, SipInstanceConfig{PBXTransport: tc.transport})
			if tc.want == "" {
				if err == nil {
					t.Fatal("accepted conflicting transport")
				}
				return
			}
			if err != nil || recipient.String() != tc.want || !strings.EqualFold(transport, tc.transport) {
				t.Fatalf("target %s via %q, error %v; want %s via %s", recipient.String(), transport, err, tc.want, tc.transport)
			}
		})
	}
}

func TestSIPWebSocketPreflight(t *testing.T) {
	for _, cfg := range []SipInstanceConfig{
		{PBXTransport: "ws", SRTP: true},
		{PBXTransport: "WS", TLSCAFile: "ca.pem"},
		{PBXTransport: "WS", WSPath: "//example.org"},
		{PBXTransport: "WSS"},
	} {
		if err := preflightSIPTransport(cfg); err == nil || strings.Contains(err.Error(), "unsupported transport") {
			t.Errorf("expected configuration rejection for %+v, got %v", cfg, err)
		}
	}
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
		"tcp": {Config: SipInstanceConfig{PBXTransport: "tcp", UseCustomLocalEndpoint: true, LocalPort: 16000}},
		"ws":  {Config: SipInstanceConfig{PBXTransport: "ws", UseCustomLocalEndpoint: true, LocalPort: 16000}},
	}}
	if _, err := reserveCustomLocalEndpoints(t.Context(), graph); err == nil || !strings.Contains(err.Error(), "already reserved") {
		t.Fatalf("expected a shared TCP port conflict, got %v", err)
	}
}

func TestSIPWebSocketCall(t *testing.T) {
	for _, transport := range []string{"WS", "WSS"} {
		t.Run(transport, func(t *testing.T) {
			ln, err := net.Listen("tcp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			port := strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
			if err := ln.Close(); err != nil {
				t.Fatal(err)
			}
			scheme := "sip"
			endpoint := func(dn string) map[string]any {
				return map[string]any{"dn": dn, "register": false, "pbxTransport": transport, "pbxHost": "127.0.0.1", "codecs": []string{"PCMU"}}
			}
			caller, receiver := endpoint("100"), endpoint("200")
			if transport == "WSS" {
				scheme = "sips"
				cert, key := newSIPTLSFixture(t)
				for _, cfg := range []map[string]any{caller, receiver} {
					cfg["tlsCertFile"], cfg["tlsKeyFile"], cfg["tlsCaFile"], cfg["srtp"] = cert, key, cert, true
				}
			}
			caller["pbxPort"] = port
			receiver["useCustomLocalEndpoint"], receiver["localIp"], receiver["localPort"] = true, "127.0.0.1", port
			nodes := []FlowNode{
				{ID: "caller", Type: "sipInstance", Data: caller},
				{ID: "receiver", Type: "sipInstance", Data: receiver},
				{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "200"}},
				{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 2000}},
				{ID: "send", Type: "command", Data: map[string]any{"command": "SendDTMF", "digits": "51"}},
				{ID: "release", Type: "command", Data: map[string]any{"command": "Release"}},
				{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "timeout": 2000}},
				{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer"}},
				{ID: "digit", Type: "event", Data: map[string]any{"event": "DtmfReceived", "expectedDigit": "1", "timeout": 2000}},
				{ID: "bye", Type: "event", Data: map[string]any{"event": "Disconnected", "timeout": 2000}},
			}
			var edges []FlowEdge
			for _, chain := range [][]string{{"caller", "dial", "connected", "send", "release"}, {"receiver", "incoming", "answer", "digit", "bye"}} {
				for i := 1; i < len(chain); i++ {
					edges = append(edges, FlowEdge{ID: chain[i], Source: chain[i-1], Target: chain[i], SourceHandle: "success"})
				}
			}
			eng, repo, events := newTestEngine(t, 19000)
			scn, err := repo.CreateScenario(t.Context(), "default", transport)
			if err != nil {
				t.Fatal(err)
			}
			if err := repo.SaveScenario(t.Context(), scn.ID, buildTestFlowData(t, nodes, edges)); err != nil {
				t.Fatal(err)
			}
			if err := eng.StartScenario(scn.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if eng.IsRunning() {
					_ = eng.StopScenario()
				}
			})
			if !waitForEvent(t, events, EventCompleted, 4*time.Second) || !waitForNodeState(t, events, "digit", NodeStateCompleted, time.Millisecond) {
				t.Fatalf("missing successful call and RTP digit: %+v", events.GetEventsByName(EventFailed))
			}
			want := map[string]bool{"INVITE": true, "200 INVITE": true, "ACK": true, "BYE": true, "200 BYE": true}
			for _, event := range events.GetEventsByName(EventActionLog) {
				msg, _ := event.Data["sipMessage"].(map[string]any)
				raw, _ := msg["raw"].(string)
				if event.Data["source"] != "sip" || msg["direction"] != "received" || !strings.Contains(raw, "SIP/2.0/"+transport+" ") {
					continue
				}
				method, _ := msg["method"].(string)
				if code, _ := msg["responseCode"].(int); code > 0 {
					method = fmt.Sprintf("%d %s", code, method)
				}
				if method == "INVITE" && !strings.HasPrefix(raw, "INVITE "+scheme+":200@127.0.0.1:"+port+";transport=ws ") {
					t.Errorf("wrong request URI: %s", strings.SplitN(raw, "\r\n", 2)[0])
				}
				if method == "INVITE" || method == "200 INVITE" {
					dn := "100"
					if method == "200 INVITE" {
						dn = "200"
					}
					if strings.Count(raw, "\r\nContact: ") != 1 || !strings.Contains(raw, "Contact: <"+scheme+":"+dn+"@127.0.0.1:") || !strings.Contains(raw, ";transport=ws>") {
						t.Errorf("expected a single WebSocket Contact for %s in %s", dn, method)
					}
					if strings.Contains(raw, "inline:") || strings.Contains(raw, "RTP/SAVP") != (transport == "WSS") {
						t.Errorf("invalid media profile or SDES redaction in %s", method)
					}
				}
				delete(want, method)
			}
			if len(want) != 0 {
				t.Fatalf("missing received %s wire traces: %v", transport, want)
			}
		})
	}
}

func TestSIPWebSocketRegister(t *testing.T) {
	for _, transport := range []string{"WS", "WSS"} {
		t.Run(transport, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			config := SipInstanceConfig{PBXHost: "localhost", PBXTransport: transport, WSPath: "/pbx/sip"}
			ln, err := net.Listen("tcp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer ln.Close()
			config.PBXPort = strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
			scheme := "sip"
			if transport == "WSS" {
				scheme = "sips"
				config.TLSCertFile, config.TLSKeyFile = newSIPTLSFixture(t)
				config.TLSCAFile = config.TLSCertFile
				_, serverTLS, err := loadSIPTLSConfigs(config)
				if err != nil {
					t.Fatal(err)
				}
				ln = tls.NewListener(ln, serverTLS)
			}
			inst := newSIPTLSManagedInstance(t, config, nil)
			ctx = ports.WithTLSConnections(ctx, new(ports.TLSConnections))
			result := make(chan error, 1)
			go func() { result <- serveWebSocketRegistrar(ctx, ln, scheme, inst) }()
			tx := webSocketRegistration(t, ctx, inst)
			if err := tx.Register(ctx); err != nil {
				t.Errorf("register: %v", err)
			} else if err := tx.Unregister(ctx); err != nil {
				t.Errorf("unregister: %v", err)
			}
			_ = ln.Close()
			if err := <-result; err != nil {
				t.Fatal(err)
			}
			if transport == "WSS" {
				if n, observed := ports.TLSConnectionsFrom(ctx).Reconnects(); !observed || n != 0 {
					t.Fatalf("expected a tracked WSS stream without reconnects, got %d, %v", n, observed)
				}
			}
		})
	}
}

func webSocketRegistration(t *testing.T, ctx context.Context, inst *ManagedInstance) registerTransaction {
	t.Helper()
	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := newManagedRegisterTransaction(ctx, inst, recipient, opts)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Close() })
	return tx
}

func serveWebSocketRegistrar(ctx context.Context, ln net.Listener, scheme string, inst *ManagedInstance) error {
	conn, err := ln.Accept()
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}
	u := ws.Upgrader{
		Protocol: func(p []byte) bool { return string(p) == "sip" },
		OnRequest: func(path []byte) error {
			if string(path) != "/pbx/sip" {
				return fmt.Errorf("wrong remote path %q", path)
			}
			return nil
		},
		OnHost: func(host []byte) error {
			if string(host) != "localhost:"+inst.Config.PBXPort {
				return fmt.Errorf("wrong Host header %q", host)
			}
			return nil
		},
	}
	if hs, err := u.Upgrade(conn); err != nil || hs.Protocol != "sip" {
		return fmt.Errorf("SIP WebSocket upgrade: %v, %q", err, hs.Protocol)
	}
	for _, expiry := range []string{"300", "0"} {
		data, op, err := wsutil.ReadClientData(conn)
		if err != nil || op != ws.OpText {
			return fmt.Errorf("expected a text REGISTER, got %v, %v", op, err)
		}
		msg, err := sipWireParser.ParseSIP(data)
		if err != nil {
			return err
		}
		req, ok := msg.(*sip.Request)
		if !ok || req.Method != sip.REGISTER || req.Recipient.String() != scheme+":localhost:"+inst.Config.PBXPort+";transport=ws" || req.Via().Transport != inst.Config.PBXTransport || req.Contact().Address.String() != fmt.Sprintf("%s:100@127.0.0.1:%d;transport=ws", scheme, inst.Port) || req.GetHeader("Expires").Value() != expiry {
			return fmt.Errorf("incorrect REGISTER: %s", data)
		}
		response := []byte(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil).String())
		for _, frame := range []ws.Frame{ws.NewFrame(ws.OpBinary, false, response[:12]), ws.NewPingFrame([]byte("probe")), ws.NewFrame(ws.OpContinuation, true, response[12:])} {
			if err := ws.WriteFrame(conn, frame); err != nil {
				return err
			}
		}
		pong, err := ws.ReadFrame(conn)
		if err != nil || pong.Header.OpCode != ws.OpPong || !pong.Header.Masked || string(ws.UnmaskFrameInPlace(pong).Payload) != "probe" {
			return fmt.Errorf("expected masked pong, got %v, %v", pong.Header, err)
		}
	}
	return nil
}

func TestSIPWebSocketCertificateRejection(t *testing.T) {
	cert, key := newSIPTLSFixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	config := SipInstanceConfig{PBXHost: "127.0.0.1", PBXTransport: "WSS", TLSCertFile: cert, TLSKeyFile: key}
	peer := newSIPTLSManagedInstance(t, config, ctx)
	config.PBXPort = strconv.Itoa(peer.Port)
	if err := webSocketRegistration(t, ctx, newSIPTLSManagedInstance(t, config, nil)).Register(ctx); !errors.As(err, new(x509.UnknownAuthorityError)) {
		t.Fatalf("expected untrusted CA error, got %v", err)
	}
	config.TLSCAFile, config.TLSServerName = cert, "wrong.example"
	if err := webSocketRegistration(t, ctx, newSIPTLSManagedInstance(t, config, nil)).Register(ctx); !errors.As(err, new(x509.HostnameError)) {
		t.Fatalf("expected hostname verification failure, got %v", err)
	}
}

func TestSIPWebSocketSubprotocol(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	peer := newSIPTLSManagedInstance(t, SipInstanceConfig{PBXTransport: "WS"}, ctx)
	conn, _, _, err := ws.Dial(ctx, fmt.Sprintf("ws://127.0.0.1:%d/", peer.Port))
	if conn != nil {
		_ = conn.Close()
	}
	if !errors.Is(err, ws.StatusError(http.StatusBadRequest)) {
		t.Fatalf("expected rejection without SIP subprotocol, got %v", err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path != "/" {
			t.Errorf("incorrect default path %q", req.URL.Path)
		}
		conn, _, _, err := ws.UpgradeHTTP(req, w)
		if err == nil {
			defer conn.Close()
			if _, _, err := wsutil.ReadClientData(conn); err == nil {
				t.Error("sent SIP without subprotocol negotiation")
			}
		}
	}))
	defer server.Close()
	config := SipInstanceConfig{PBXHost: "127.0.0.1", PBXTransport: "WS", PBXPort: strconv.Itoa(server.Listener.Addr().(*net.TCPAddr).Port)}
	if err := webSocketRegistration(t, ctx, newSIPTLSManagedInstance(t, config, nil)).Register(ctx); !errors.Is(err, ws.ErrHandshakeBadSubProtocol) {
		t.Fatalf("expected missing SIP subprotocol error, got %v", err)
	}
}

func TestSIPWebSocketRedirectRejected(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path != "/sip" {
			t.Errorf("unexpected redirection to %q", req.URL.Path)
			w.WriteHeader(http.StatusForbidden)
			return
		}
		http.Redirect(w, req, "/elsewhere", http.StatusTemporaryRedirect)
	}))
	defer server.Close()
	config := SipInstanceConfig{PBXHost: "127.0.0.1", PBXTransport: "WS", WSPath: "/sip", PBXPort: strconv.Itoa(server.Listener.Addr().(*net.TCPAddr).Port)}
	if err := webSocketRegistration(t, ctx, newSIPTLSManagedInstance(t, config, nil)).Register(ctx); !errors.Is(err, ws.StatusError(http.StatusTemporaryRedirect)) {
		t.Fatalf("expected HTTP redirect rejection, got %v", err)
	}
}

func TestSIPWebSocketHandshakeCancellation(t *testing.T) {
	ln, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	deadline := time.Now().Add(2 * time.Second)
	if err := ln.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	config := SipInstanceConfig{PBXHost: "127.0.0.1", PBXTransport: "WS", PBXPort: strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)}
	tx := webSocketRegistration(t, ctx, newSIPTLSManagedInstance(t, config, nil))
	result := make(chan error, 1)
	go func() { result <- tx.Register(ctx) }()
	conn, err := ln.Accept()
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := conn.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	var prefix [4]byte
	if _, err := io.ReadFull(conn, prefix[:]); err != nil || string(prefix[:]) != "GET " {
		t.Fatalf("missing HTTP upgrade request: %q, %v", prefix, err)
	}
	cancel()
	if _, err := io.Copy(io.Discard, conn); err != nil {
		t.Fatalf("cancel did not close the connecting socket: %v", err)
	}
	if err := <-result; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected handshake cancellation, got %v", err)
	}
}
