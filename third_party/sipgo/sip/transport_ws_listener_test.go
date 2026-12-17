package sip

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
)

func serveLocalWebSocket(t *testing.T, secure bool, layer *TransportLayer) (string, ws.Dialer) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	dialer := ws.Dialer{Protocols: []string{"sip"}, Timeout: 2 * time.Second}
	serve, scheme := layer.ServeWS, "ws"
	if secure {
		fixture := httptest.NewTLSServer(nil)
		fixture.Close()
		listener = tls.NewListener(listener, &tls.Config{Certificates: fixture.TLS.Certificates})
		dialer.TLSConfig = fixture.Client().Transport.(*http.Transport).TLSClientConfig
		serve, scheme = layer.ServeWSS, "wss"
	}
	done := make(chan error, 1)
	go func() { done <- serve(listener) }()
	t.Cleanup(func() {
		listener.Close()
		if err := <-done; !errors.Is(err, net.ErrClosed) {
			t.Errorf("listener exit: %v", err)
		}
	})
	return scheme + "://" + listener.Addr().String(), dialer
}

func TestWebSocketListenerUpgrade(t *testing.T) {
	layer := NewTransportLayer(net.DefaultResolver, NewParser(), nil,
		WithTransportLayerTransports(TransportsConfig{WS: &TransportWS{ListenPath: "/sip"}}))
	t.Cleanup(func() { layer.Close() })
	base, dialer := serveLocalWebSocket(t, false, layer)
	for _, tc := range []struct {
		name, path, protocol string
		origins              []string
		want                 ws.StatusError
	}{
		{"native", "/sip", "sip", nil, 0},
		{"http", "/sip", "sip", []string{"http://localhost"}, 0},
		{"https", "/sip", "sip", []string{"https://127.0.0.1:443"}, 0},
		{"ipv6", "/sip", "sip", []string{"http://[::1]:65535"}, 0},
		{"other path", "/other", "sip", nil, 404},
		{"query", "/sip?token", "sip", nil, 404},
		{"encoding", "/%73ip", "sip", nil, 404},
		{"subprotocol", "/sip", "chat", nil, 400},
		{"external", "/sip", "sip", []string{"https://localhost.example"}, 403},
		{"duplicate", "/sip", "sip", []string{"http://localhost", "http://localhost"}, 403},
		{"empty", "/sip", "sip", []string{""}, 403},
		{"opaque", "/sip", "sip", []string{"null"}, 403},
		{"scheme", "/sip", "sip", []string{"wss://localhost"}, 403},
		{"user", "/sip", "sip", []string{"http://user@localhost"}, 403},
		{"origin path", "/sip", "sip", []string{"http://localhost/"}, 403},
		{"fragment", "/sip", "sip", []string{"http://localhost#"}, 403},
		{"empty port", "/sip", "sip", []string{"http://localhost:"}, 403},
		{"zero port", "/sip", "sip", []string{"http://localhost:0"}, 403},
		{"invalid port", "/sip", "sip", []string{"http://localhost:65536"}, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d := dialer
			d.Protocols = []string{tc.protocol}
			d.Header = ws.HandshakeHeaderHTTP(http.Header{"Origin": tc.origins})
			conn, reader, hs, err := d.Dial(context.Background(), base+tc.path)
			if reader != nil {
				ws.PutReader(reader)
			}
			if conn != nil {
				defer conn.Close()
			}
			if tc.want != 0 {
				if !errors.Is(err, tc.want) {
					t.Fatalf("upgrade: got %v, want %v", err, tc.want)
				}
			} else if err != nil || hs.Protocol != "sip" {
				t.Fatalf("SIP upgrade: protocol=%q err=%v", hs.Protocol, err)
			}
		})
	}
}

func TestWebSocketRejectsWildcardListener(t *testing.T) {
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if err := listener.SetDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	transport := &TransportWS{ListenPath: "/sip"}
	transport.init(NewParser())
	defer transport.Close()
	if err := transport.Serve(listener, nil); !errors.Is(err, errWebSocketLoopbackRequired) {
		t.Fatalf("unexpected listener result: %v", err)
	}
}

func TestWebSocketTransactionUsesReceivingSocket(t *testing.T) {
	layer := NewTransportLayer(net.DefaultResolver, NewParser(), nil, WithWebSocketRequestConnection(nil))
	t.Cleanup(func() { layer.Close() })
	layer.OnMessage(func(msg Message) { layer.Pool("ws").Delete(msg.Source()) })
	txl := NewTransactionLayer(layer)
	t.Cleanup(txl.Close)
	accepted := make(chan Connection, 1)
	txl.OnRequest(func(req *Request, tx *ServerTx) { accepted <- tx.Connection() })
	base, dialer := serveLocalWebSocket(t, false, layer)
	peer, reader, _, err := dialer.Dial(context.Background(), base+"/sip")
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	if reader != nil {
		defer ws.PutReader(reader)
	}
	const register = "REGISTER sip:localhost SIP/2.0\r\nVia: SIP/2.0/WS phone.invalid;branch=z9hG4bKregister\r\nCSeq: 1 REGISTER\r\nCall-ID: reg\r\nContent-Length: 0\r\n\r\n"
	if err := wsutil.WriteClientText(peer, []byte(register)); err != nil {
		t.Fatal(err)
	}
	select {
	case conn := <-accepted:
		actual, ok := conn.(*WSConnection)
		if !ok || actual.RemoteAddr().String() != peer.LocalAddr().String() {
			t.Fatalf("transaction did not retain the receiving connection: %v", conn)
		}
		done := actual.Done()
		if err := peer.Close(); err != nil {
			t.Fatal(err)
		}
		select {
		case <-done:
			if !actual.IsClosed() {
				t.Fatal("peer disconnected but connection remains reusable")
			}
		case <-time.After(time.Second):
			t.Fatal("peer disconnect did not close Done")
		}
	case <-time.After(time.Second):
		t.Fatal("receiving socket lost when pool entry changed")
	}
}
