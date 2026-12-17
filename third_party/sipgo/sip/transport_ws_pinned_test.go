package sip

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
)

func browserRequest(method RequestMethod) *Request {
	params := NewParams()
	params.Add("transport", "ws")
	req := NewRequest(method, Uri{Scheme: "sip", User: "200", Host: "phone.invalid", UriParams: params})
	via := &ViaHeader{ProtocolName: "SIP", ProtocolVersion: "2.0", Transport: "WS"}
	via.Params.Add("branch", "z9hG4bKrequest")
	req.AppendHeader(via)
	req.AppendHeader(&CSeqHeader{SeqNo: 2, MethodName: method})
	req.SetBody(nil)
	return req
}

func TestWebSocketPinnedRequests(t *testing.T) {
	for _, network := range []string{"WS", "WSS"} {
		t.Run(network, func(t *testing.T) {
			resolver := &net.Resolver{PreferGo: true, Dial: func(context.Context, string, string) (net.Conn, error) {
				t.Error("attempted DNS for pinned request")
				return nil, errors.New("unexpected DNS")
			}}
			var selected *WSConnection
			layer := NewTransportLayer(resolver, NewParser(), nil,
				WithTransportLayerTransports(TransportsConfig{
					WS:  &TransportWS{ListenPath: "/sip"},
					WSS: &TransportWSS{TransportWS: &TransportWS{ListenPath: "/sip"}},
				}),
				WithWebSocketRequestConnection(func(*Request) (*WSConnection, error) { return selected, nil }))
			t.Cleanup(func() { layer.Close() })
			txl := NewTransactionLayer(layer)
			t.Cleanup(txl.Close)
			accepted := make(chan *ServerTx, 1)
			txl.OnRequest(func(_ *Request, tx *ServerTx) { accepted <- tx })
			base, dialer := serveLocalWebSocket(t, network == "WSS", layer)
			peer, reader, _, err := dialer.Dial(context.Background(), base+"/sip")
			if err != nil {
				t.Fatal(err)
			}
			defer peer.Close()
			if reader != nil {
				defer ws.PutReader(reader)
			}
			if err := peer.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
				t.Fatal(err)
			}
			register := "REGISTER sip:localhost SIP/2.0\r\nVia: SIP/2.0/" + network + " phone.invalid;branch=z9hG4bKreg\r\nCSeq: 1 REGISTER\r\nCall-ID: reg\r\nContent-Length: 0\r\n\r\n"
			if err := wsutil.WriteClientText(peer, []byte(register)); err != nil {
				t.Fatal(err)
			}
			select {
			case tx := <-accepted:
				selected = tx.Connection().(*WSConnection)
				tx.Terminate()
			case <-time.After(time.Second):
				t.Fatal("REGISTER not received")
			}
			initial := selected.Ref(0)
			for _, method := range []RequestMethod{INVITE, ACK, CANCEL, BYE} {
				req := browserRequest(method)
				if method == INVITE {
					tx, err := txl.Request(context.Background(), req)
					if err != nil {
						t.Fatal(err)
					}
					if tx.Connection() != selected || selected.Ref(0) != initial+1 {
						t.Fatal("INVITE did not retain the registered socket")
					}
					tx.Terminate()
				} else if err := layer.WriteMsgTo(req, "other.invalid:8080", "ws"); err != nil {
					t.Fatal(err)
				}
				wire, err := wsutil.ReadServerText(peer)
				if err != nil {
					t.Fatal(err)
				}
				want := string(method) + " sip:200@phone.invalid;transport=ws SIP/2.0\r\nVia: SIP/2.0/" + network + " " + peer.RemoteAddr().String() + ";branch=z9hG4bKrequest\r\n"
				if !strings.HasPrefix(string(wire), want) || req.Transport() != network || req.Destination() != peer.LocalAddr().String() {
					t.Fatalf("unexpected pinned routing (%s, %s): %s", req.Transport(), req.Destination(), wire)
				}
				if selected.Ref(0) != initial {
					t.Fatalf("%s did not release its socket reference", method)
				}
			}
			if network == "WS" {
				req := browserRequest(BYE)
				req.Recipient.Scheme = "sips"
				if err := layer.WriteMsg(req); !errors.Is(err, errPlainWebSocketSIPS) {
					t.Fatalf("downgrade: %v", err)
				}
			}
			if err := selected.Close(); err != nil {
				t.Fatal(err)
			}
			if err := layer.WriteMsg(browserRequest(BYE)); !errors.Is(err, net.ErrClosed) {
				t.Fatalf("closed socket: %v", err)
			}
		})
	}
}

func TestWebSocketNoFallback(t *testing.T) {
	denied := errors.New("registration expired")
	layer := NewTransportLayer(net.DefaultResolver, NewParser(), nil,
		WithWebSocketRequestConnection(func(*Request) (*WSConnection, error) { return nil, denied }))
	defer layer.Close()
	local, remote := net.Pipe()
	defer remote.Close()
	layer.Pool("ws").Add("127.0.0.1:8080", &WSConnection{Conn: local})
	for _, network := range []string{"WS", "UDP"} {
		req := browserRequest(ACK)
		req.SetDestination("127.0.0.1:8080")
		req.SetTransport(network)
		req.Via().Host, req.Via().Port = "127.0.0.1", 8080
		if conn, err := layer.ClientRequestConnection(context.Background(), req); conn != nil || !errors.Is(err, denied) {
			t.Fatalf("%s selector error bypassed: %v %v", network, conn, err)
		}
		req.SetSource("127.0.0.1:8080")
		if conn, err := layer.serverRequestConnection(context.Background(), req); conn != nil || !errors.Is(err, errTransportConnectionDoesNotExists) {
			t.Fatalf("%s server accepted unbound request: %v %v", network, conn, err)
		}
	}
}

func TestWebSocketRejectsTransactionFromOtherSocket(t *testing.T) {
	layer := NewTransportLayer(net.DefaultResolver, NewParser(), nil, WithWebSocketRequestConnection(nil))
	defer layer.Close()
	txl := NewTransactionLayer(layer)
	defer txl.Close()
	local, remote := net.Pipe()
	defer remote.Close()
	original := layer.ws.newConnection(local, 1, false)
	defer original.Close()
	if err := local.SetWriteDeadline(time.Now()); err != nil {
		t.Fatal(err)
	}
	invite := browserRequest(INVITE)
	invite.inboundWS = original
	var accepted *ServerTx
	txl.OnRequest(func(_ *Request, tx *ServerTx) { accepted = tx })
	if err := txl.handleRequest(invite); err != nil || accepted == nil {
		t.Fatalf("initial INVITE: %v", err)
	}
	other := layer.ws.newConnection(remote, 1, false)
	for _, method := range []RequestMethod{INVITE, ACK, CANCEL} {
		req := browserRequest(method)
		req.inboundWS = other
		if err := txl.handleRequest(req); !errors.Is(err, errTransportConnectionDoesNotExists) {
			t.Errorf("%s used a transaction on another socket: %v", method, err)
		}
	}
}

func TestWebSocketLastReferenceClosesOnce(t *testing.T) {
	local, remote := net.Pipe()
	defer remote.Close()
	wire := &countedTCPConn{Conn: local}
	conn := &WSConnection{Conn: wire, refcount: 2}
	done := conn.Done()
	if ref, err := conn.TryClose(); ref != 1 || err != nil || conn.IsClosed() {
		t.Fatalf("first release: ref=%d err=%v", ref, err)
	}
	if ref, err := conn.TryClose(); ref != 0 || err != nil || !conn.IsClosed() {
		t.Fatalf("last release: ref=%d err=%v", ref, err)
	}
	select {
	case <-done:
	default:
		t.Fatal("last release did not close Done")
	}
	if err := conn.Close(); err != nil || wire.closes.Load() != 1 || conn.Done() != done {
		t.Fatalf("repeated close: attempts=%d err=%v", wire.closes.Load(), err)
	}
}
