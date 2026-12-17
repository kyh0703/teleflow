package sip

import (
	"context"
	"errors"
	"net"
	"testing"
)

func TestWebSocketResponseRequiresOriginalConnection(t *testing.T) {
	layer := NewTransportLayer(net.DefaultResolver, NewParser(), nil)
	defer layer.Close()
	for _, network := range []string{"WS", "WSS"} {
		local, remote := net.Pipe()
		defer remote.Close()
		layer.Pool(network).Add("127.0.0.1:8080", &WSConnection{Conn: local})
		req := NewRequest(OPTIONS, Uri{Scheme: "sip", Host: "localhost"})
		req.SetTransport(network)
		req.SetSource("127.0.0.1:55555")
		req.AppendHeader(&ViaHeader{Transport: network, Host: "127.0.0.1", Port: 8080})
		if conn, err := layer.serverRequestConnection(context.Background(), req); conn != nil || !errors.Is(err, errTransportConnectionDoesNotExists) {
			t.Errorf("%s response fell back to Via instead of rejecting the missing connection: %v, %v", network, conn, err)
		}
	}
}

func TestWebSocketRejectsPlainSIPS(t *testing.T) {
	layer := NewTransportLayer(net.DefaultResolver, NewParser(), nil)
	defer layer.Close()
	local, remote := net.Pipe()
	defer remote.Close()
	layer.Pool("ws").Add("127.0.0.1:8080", &WSConnection{Conn: local})
	req := NewRequest(OPTIONS, Uri{Scheme: "sips", Host: "127.0.0.1", Port: 8080})
	req.SetTransport("WS")
	req.AppendHeader(&ViaHeader{Transport: "WS", Host: "localhost", Port: 8080})
	if conn, err := layer.ClientRequestConnection(context.Background(), req); conn != nil || err == nil {
		t.Fatalf("selected a plain WebSocket for an encrypted target: %v, %v", conn, err)
	}
}

func TestWebSocketRejectsInvalidSIPEnvelope(t *testing.T) {
	transport := &TransportWS{}
	transport.init(NewParser())
	defer transport.Close()
	const start = "OPTIONS sip:100@localhost SIP/2.0\r\n"
	const secure = "OPTIONS sips:100@localhost SIP/2.0\r\n"
	const headers = "Via: SIP/2.0/WS localhost;branch=z9hG4bKrequest\r\nContent-Length: 0\r\n\r\n"
	for _, wire := range []string{secure + headers, start + headers + start + headers, start + "Via: SIP/2.0/WSS localhost\r\n\r\n"} {
		err := transport.parseMessage([]byte(wire), "127.0.0.1:5060", "127.0.0.1:8080", nil, func(Message) { t.Errorf("accepted %q", wire) })
		if err == nil {
			t.Errorf("expected WebSocket message rejection for %q", wire)
		}
	}
}
