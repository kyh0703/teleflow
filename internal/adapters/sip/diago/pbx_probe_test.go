package diago

import (
	"bufio"
	"context"
	"crypto/tls"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
)

func startPBXProbe(t *testing.T, profile PBXProbeProfile) (<-chan PBXProbeResult, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	t.Cleanup(cancel)
	result := make(chan PBXProbeResult, 1)
	go func() { result <- ProbePBX(ctx, profile) }()
	return result, cancel
}

func checkPBXOptions(t *testing.T, wire []byte, profile PBXProbeProfile) *sip.Request {
	t.Helper()
	msg, n, err := sip.NewParser().Parse(wire, false)
	if err != nil || n != len(wire) {
		t.Fatalf("expected exactly one SIP message: parsed %d of %d bytes, err=%v", n, len(wire), err)
	}
	req, ok := msg.(*sip.Request)
	if !ok || req.Method != sip.OPTIONS || req.Recipient.Host != profile.Host || req.Recipient.Port != profile.Port || req.Recipient.User != "" || req.Recipient.Password != "" {
		t.Fatalf("unexpected PBX request: %s", wire)
	}
	if req.Via() == nil || !strings.EqualFold(req.Via().Transport, profile.Transport) || req.Via().Params.GetOr("branch", "") == "" || req.CallID() == nil || req.CSeq() == nil || req.CSeq().MethodName != sip.OPTIONS || req.From() == nil || req.To() == nil {
		t.Fatalf("missing SIP request identifiers: %s", wire)
	}
	hops := req.GetHeader("Max-Forwards")
	if req.GetHeader("Authorization") != nil || req.GetHeader("Proxy-Authorization") != nil || len(req.Body()) != 0 || hops == nil || hops.Value() != "0" {
		t.Fatalf("expected a single-hop, unauthenticated request: %s", wire)
	}
	return req
}

func probePacketConn(t *testing.T) (*net.UDPConn, PBXProbeProfile) {
	t.Helper()
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := conn.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	return conn, PBXProbeProfile{Host: "127.0.0.1", Port: conn.LocalAddr().(*net.UDPAddr).Port, Transport: "UDP", NATBindIP: "127.0.0.1"}
}

func TestPBXProbeUDPMatchesOnlyFinalOptionsResponse(t *testing.T) {
	conn, profile := probePacketConn(t)
	result, _ := startPBXProbe(t, profile)
	buf := make([]byte, 2048)
	n, peer, err := conn.ReadFromUDP(buf)
	if err != nil {
		t.Fatal(err)
	}
	req := checkPBXOptions(t, buf[:n], profile)
	req.SetSource(peer.String())
	for _, modify := range []func(*sip.Response){
		func(res *sip.Response) { res.StatusCode = 100 },
		func(res *sip.Response) { res.Via().Params.Add("branch", "z9hG4bK-other") },
		func(res *sip.Response) { res.ReplaceHeader(sip.NewHeader("Call-ID", "other")) },
		func(res *sip.Response) { res.CSeq().SeqNo++ },
		func(res *sip.Response) { res.CSeq().MethodName = sip.INVITE },
		func(res *sip.Response) { res.StatusCode = 700 },
	} {
		res := sip.NewResponseFromRequest(req, 200, "OK", nil)
		modify(res)
		if _, err := conn.WriteToUDP([]byte(res.String()), peer); err != nil {
			t.Fatal(err)
		}
	}
	challenge := sip.NewResponseFromRequest(req, 401, "Unauthorized", nil)
	challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx",nonce="test"`))
	if _, err := conn.WriteToUDP([]byte(challenge.String()), peer); err != nil {
		t.Fatal(err)
	}
	if got := <-result; got.Status != "responded" || got.Code != 401 {
		t.Fatalf("expected matching challenge, got %+v", got)
	}
}

func acceptPBXProbe(t *testing.T, profile *PBXProbeProfile) (net.Conn, <-chan PBXProbeResult, context.CancelFunc) {
	t.Helper()
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	deadline := time.Now().Add(2 * time.Second)
	if err := listener.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	profile.Port = listener.Addr().(*net.TCPAddr).Port
	result, cancel := startPBXProbe(t, *profile)
	conn, err := listener.Accept()
	if err != nil {
		t.Fatalf("accept: %v, probe: %+v", err, <-result)
	}
	t.Cleanup(func() { conn.Close() })
	if err := conn.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	return conn, result, cancel
}

func TestPBXProbeStream(t *testing.T) {
	certFile, keyFile := newSIPTLSFixture(t)
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		name, transport, serverName string
		clientCert                  bool
		code                        int
		status                      string
	}{
		{"TCP unavailable", "TCP", "", false, 503, "responded"},
		{"TCP closed", "TCP", "", false, 0, "network"},
		{"TLS with CA only", "TLS", "localhost", false, 200, "responded"},
		{"TLS with client certificate", "TLS", "localhost", true, 407, "responded"},
		{"TLS wrong name", "TLS", "wrong.invalid", false, 0, "tls"},
		{"WSS wrong name", "WSS", "wrong.invalid", false, 0, "tls"},
		{"WSS untrusted issuer", "WSS", "", false, 0, "tls"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			profile := PBXProbeProfile{Host: "127.0.0.1", Transport: tt.transport, TLSServerName: tt.serverName}
			if tt.serverName != "" {
				profile.TLSCAFile = certFile
			}
			if tt.clientCert {
				profile.TLSCertFile, profile.TLSKeyFile = certFile, keyFile
			}
			conn, result, _ := acceptPBXProbe(t, &profile)
			if tt.transport == "TLS" || tt.transport == "WSS" {
				config := &tls.Config{Certificates: []tls.Certificate{cert}}
				if tt.clientCert {
					config.ClientAuth = tls.RequireAnyClientCert
				}
				secure := tls.Server(conn, config)
				err := secure.HandshakeContext(t.Context())
				if (err != nil) != (tt.status == "tls") {
					t.Fatalf("unexpected handshake result: %v", err)
				}
				conn = secure
			}
			if tt.status == "network" {
				conn.Close()
			} else if tt.code != 0 {
				r := bufio.NewReader(conn)
				var request strings.Builder
				for {
					line, err := r.ReadString('\n')
					if err != nil {
						t.Fatal(err)
					}
					request.WriteString(line)
					if line == "\r\n" {
						break
					}
				}
				req := checkPBXOptions(t, []byte(request.String()), profile)
				req.SetSource(conn.RemoteAddr().String())
				trying := sip.NewResponseFromRequest(req, 100, "Trying", nil).String()
				final := sip.NewResponseFromRequest(req, tt.code, "Final", nil).String()
				for _, part := range []string{trying + final[:12], final[12:]} {
					if _, err := io.WriteString(conn, part); err != nil {
						t.Fatal(err)
					}
				}
				if _, err := r.ReadByte(); !errors.Is(err, io.EOF) {
					t.Fatalf("expected client to close after one OPTIONS, got %v", err)
				}
			}
			if got := <-result; got.Status != tt.status || got.Code != tt.code {
				t.Fatalf("unexpected probe result: %+v", got)
			}
		})
	}
}

func TestPBXProbeWebSocket(t *testing.T) {
	certFile, keyFile := newSIPTLSFixture(t)
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		transport, path, wantPath, scheme string
	}{
		{"ws", "", "/", "sip"},
		{"WsS", "/pbx/sip", "/pbx/sip", "sips"},
	} {
		t.Run(tt.transport, func(t *testing.T) {
			profile := PBXProbeProfile{Host: "localhost", NATBindIP: "127.0.0.1", Transport: tt.transport, WSPath: tt.path}
			if tt.scheme == "sips" {
				profile.TLSCAFile = certFile
			}
			conn, result, _ := acceptPBXProbe(t, &profile)
			if tt.scheme == "sips" {
				conn = tls.Server(conn, &tls.Config{Certificates: []tls.Certificate{cert}})
			}
			var host, path string
			upgrader := ws.Upgrader{
				Protocol:  func(p []byte) bool { return string(p) == "sip" },
				OnHost:    func(h []byte) error { host = string(h); return nil },
				OnRequest: func(p []byte) error { path = string(p); return nil },
			}
			out := bufio.NewWriter(conn)
			hs, err := upgrader.Upgrade(struct {
				io.Reader
				io.Writer
			}{conn, out})
			if err != nil || hs.Protocol != "sip" || host != "localhost:"+strconv.Itoa(profile.Port) || path != tt.wantPath {
				t.Fatalf("upgrade host=%q path=%q protocol=%q err=%v", host, path, hs.Protocol, err)
			}
			if err := wsutil.WriteServerMessage(out, ws.OpPing, []byte("ready")); err != nil {
				t.Fatal(err)
			}
			if err := out.Flush(); err != nil {
				t.Fatal(err)
			}
			frame, err := ws.ReadFrame(conn)
			if err != nil || !frame.Header.Fin || !frame.Header.Masked || frame.Header.OpCode != ws.OpText {
				t.Fatalf("expected one masked text frame: %+v, %v", frame.Header, err)
			}
			req := checkPBXOptions(t, ws.UnmaskFrameInPlace(frame).Payload, profile)
			if req.Recipient.Scheme != tt.scheme || req.Recipient.UriParams.GetOr("transport", "") != "ws" || req.Via().SentBy() != conn.RemoteAddr().String() {
				t.Fatalf("unexpected WebSocket target or Via: %v", req)
			}
			pong, err := ws.ReadFrame(conn)
			if err != nil || pong.Header.OpCode != ws.OpPong || !pong.Header.Masked || string(ws.UnmaskFrameInPlace(pong).Payload) != "ready" {
				t.Fatalf("missing response to initial ping: %+v, %v", pong, err)
			}
			req.SetSource(conn.RemoteAddr().String())
			batched := sip.NewResponseFromRequest(req, 200, "OK", nil).String()
			if err := wsutil.WriteServerText(conn, []byte(batched+batched)); err != nil {
				t.Fatal(err)
			}
			trying := sip.NewResponseFromRequest(req, 100, "Trying", nil)
			if err := wsutil.WriteServerText(conn, []byte(trying.String())); err != nil {
				t.Fatal(err)
			}
			other := sip.NewResponseFromRequest(req, 403, "Forbidden", nil)
			other.CSeq().SeqNo++
			if err := wsutil.WriteServerText(conn, []byte(other.String())); err != nil {
				t.Fatal(err)
			}
			final := sip.NewResponseFromRequest(req, 401, "Unauthorized", nil)
			if err := wsutil.WriteServerBinary(conn, []byte(final.String())); err != nil {
				t.Fatal(err)
			}
			if got := <-result; got.Status != "responded" || got.Code != 401 {
				t.Fatalf("expected matching final response, got %+v", got)
			}
			if h, err := ws.ReadHeader(conn); err != nil || h.OpCode != ws.OpClose || !h.Masked {
				t.Fatalf("expected close after one OPTIONS: %+v, %v", h, err)
			}
		})
	}
}

func TestPBXProbeWebSocketUpgradeFailure(t *testing.T) {
	for _, tt := range []struct{ path, status string }{
		{"/wrong", "network"},
		{"/no-protocol", "network"},
		{"/cancel", "timeout"},
	} {
		t.Run(tt.path, func(t *testing.T) {
			profile := PBXProbeProfile{Host: "127.0.0.1", Transport: "WS", WSPath: tt.path}
			conn, result, cancel := acceptPBXProbe(t, &profile)
			if tt.path == "/cancel" {
				if _, err := http.ReadRequest(bufio.NewReader(conn)); err != nil {
					t.Fatal(err)
				}
				cancel()
			} else {
				upgrader := ws.Upgrader{OnRequest: func(path []byte) error {
					if string(path) == "/wrong" {
						return ws.RejectConnectionError(ws.RejectionStatus(http.StatusNotFound))
					}
					return nil
				}}
				if _, err := upgrader.Upgrade(conn); (err != nil) != (tt.path == "/wrong") {
					t.Fatalf("unexpected upgrade result: %v", err)
				}
			}
			select {
			case got := <-result:
				if got.Status != tt.status || got.Code != 0 {
					t.Fatalf("unexpected probe result: %+v", got)
				}
			case <-time.After(time.Second):
				t.Fatal("probe did not stop on failed or cancelled upgrade")
			}
			if h, err := ws.ReadHeader(conn); !errors.Is(err, io.EOF) && (err != nil || h.OpCode != ws.OpClose) {
				t.Fatalf("unexpected data after failed upgrade: %+v, %v", h, err)
			}
		})
	}
}

func TestPBXProbeTimeoutAndCancellation(t *testing.T) {
	conn, profile := probePacketConn(t)
	result, cancel := startPBXProbe(t, profile)
	if _, _, err := conn.ReadFromUDP(make([]byte, 2048)); err != nil {
		t.Fatal(err)
	}
	cancel()
	select {
	case got := <-result:
		if got.Status != "timeout" || got.Code != 0 {
			t.Fatalf("cancelled probe: %+v", got)
		}
	case <-time.After(time.Second):
		t.Fatal("cancellation did not interrupt the pending read")
	}
	ctx, stop := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer stop()
	if got := ProbePBX(ctx, profile); got.Status != "timeout" || got.Code != 0 || got.ElapsedMS <= 0 {
		t.Fatalf("silent PBX: %+v", got)
	}
}

func TestPBXProbeRejectsUnreadableTLSMaterial(t *testing.T) {
	_, profile := probePacketConn(t)
	profile.TLSCAFile = t.TempDir()
	for _, transport := range []string{"TLS", "WSS"} {
		profile.Transport = transport
		if got := ProbePBX(t.Context(), profile); got.Status != "tls" || got.Code != 0 {
			t.Errorf("%s invalid trust source: %+v", transport, got)
		}
	}
}

func TestPBXProbeInvalidEndpoint(t *testing.T) {
	_, profile := probePacketConn(t)
	for _, host := range []string{"", "127.0.0.999", "[localhost]", "sip:user@localhost", "127.0.0.1:5060", "localhost\r\nVia: bad", "0.0.0.0", "::", "224.0.0.1", "255.255.255.255", "[ff02::1]", "::ffff:224.0.0.1"} {
		p := profile
		p.Host = host
		if got := ProbePBX(t.Context(), p); got.Status != "invalid" || got.Code != 0 {
			t.Errorf("host %q: %+v", host, got)
		}
	}
	for _, mutate := range []func(*PBXProbeProfile){
		func(p *PBXProbeProfile) { p.Port = 0 },
		func(p *PBXProbeProfile) { p.Port = 65536 },
		func(p *PBXProbeProfile) { p.Transport = "http" },
		func(p *PBXProbeProfile) { p.WSPath = "/sip" },
		func(p *PBXProbeProfile) { p.Transport, p.WSPath = "ws", "/../other" },
		func(p *PBXProbeProfile) { p.Transport, p.WSPath = "wss", "/sip?secret" },
		func(p *PBXProbeProfile) { p.Transport, p.TLSCAFile = "ws", "ca.pem" },
		func(p *PBXProbeProfile) { p.Transport, p.TLSKeyFile = "wss", "unpaired.key" },
		func(p *PBXProbeProfile) { p.Transport = "" },
		func(p *PBXProbeProfile) { p.NATBindIP = "localhost" },
		func(p *PBXProbeProfile) { p.Transport, p.TLSKeyFile = "tls", "unpaired.key" },
	} {
		p := profile
		mutate(&p)
		if got := ProbePBX(t.Context(), p); got.Status != "invalid" || got.Code != 0 {
			t.Errorf("invalid profile %+v: %+v", p, got)
		}
	}
}
