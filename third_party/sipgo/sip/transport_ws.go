package sip

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"
)

const webSocketHandshakeTimeout = 10 * time.Second

var (
	errPlainWebSocketSIPS        = errors.New("SIPS requires a secure WebSocket")
	errWebSocketLoopbackRequired = errors.New("WebSocket listener requires a loopback address")
	// WebSocketProtocols is used in setting websocket header
	// By default clients must accept protocol sip
	WebSocketProtocols = []string{"sip"}
)

// WS transport implementation
type TransportWS struct {
	parser     *Parser
	log        *slog.Logger
	transport  string
	readFilter TransportReadFilter

	// ReadTimeout limits how long a WS or WSS connection may block waiting for
	// a frame. It is copied when the connection is created. A non-positive
	// value disables the timeout.
	ReadTimeout time.Duration

	// WriteTimeout limits how long a WS or WSS connection may block writing a
	// frame. It is copied when the connection is created. A non-positive value
	// disables the timeout.
	WriteTimeout time.Duration

	connectionReuse bool

	pool     *ConnectionPool
	dialer   ws.Dialer
	lifetime context.Context
	cancel   context.CancelFunc

	ListenPath string

	DialerCreate func(laddr net.Addr) ws.Dialer

	// DialURI sets default path to use for connecting
	// Experimental
	DialURI func(host string) string

	onConnClose func(conn Connection)
}

func (t *TransportWS) newConnection(conn net.Conn, refcount int, clientSide bool) *WSConnection {
	return &WSConnection{
		Conn:         conn,
		transport:    t.transport,
		clientSide:   clientSide,
		readTimeout:  t.ReadTimeout,
		writeTimeout: t.WriteTimeout,
		refcount:     refcount,
	}
}

func (t *TransportWS) init(par *Parser) {
	t.parser = par
	t.pool = newConnectionPool()
	t.lifetime, t.cancel = context.WithCancel(context.Background())
	t.transport = "WS"
	t.dialer = ws.DefaultDialer
	t.dialer.Protocols = WebSocketProtocols

	if t.log == nil {
		t.log = DefaultLogger()
	}

	if t.DialerCreate == nil {
		t.DialerCreate = t.dialerCreate
	}

	if t.DialURI == nil {
		t.DialURI = func(addr string) string { return "ws://" + addr }
	}
}

func (t *TransportWS) dialerCreate(laddr net.Addr) ws.Dialer {
	netDialer := net.Dialer{LocalAddr: laddr}
	dialer := t.dialer
	dialer.NetDial = netDialer.DialContext
	return dialer
}

func (t *TransportWS) String() string {
	return "transport<WS>"
}

func (t *TransportWS) Network() string {
	return t.transport
}

func (t *TransportWS) Close() error {
	t.cancel()
	return t.pool.Clear()
}

// Serve is direct way to provide conn on which this worker will listen
func (t *TransportWS) Serve(l net.Listener, handler MessageHandler) error {
	if t.ListenPath != "" {
		if addr, ok := l.Addr().(*net.TCPAddr); !ok || !addr.IP.IsLoopback() {
			return errWebSocketLoopbackRequired
		}
	}
	ctx, cancel := context.WithCancel(t.lifetime)
	defer cancel()
	for {
		conn, err := l.Accept()
		if err != nil {
			return err
		}
		go t.acceptWebSocket(ctx, conn, handler)
	}
}

func localWebSocketOrigin(origin string) bool {
	scheme, authority, ok := strings.Cut(origin, "://")
	if !ok || (scheme != "http" && scheme != "https") {
		return false
	}
	if i := strings.LastIndexByte(authority, ':'); i >= 0 && !strings.HasSuffix(authority, "]") {
		port, err := strconv.ParseUint(authority[i+1:], 10, 16)
		if err != nil || port == 0 {
			return false
		}
		authority = authority[:i]
	}
	return authority == "localhost" || authority == "127.0.0.1" || authority == "[::1]"
}

func (t *TransportWS) acceptWebSocket(ctx context.Context, conn net.Conn, handler MessageHandler) {
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	if err := conn.SetDeadline(time.Now().Add(webSocketHandshakeTimeout)); err != nil {
		_ = conn.Close()
		return
	}
	var sipOffered bool
	upgrader := ws.Upgrader{
		Protocol: func(protocol []byte) bool {
			sipOffered = string(protocol) == "sip"
			return sipOffered
		},
		OnBeforeUpgrade: func() (ws.HandshakeHeader, error) {
			if !sipOffered {
				return nil, ws.RejectConnectionError(ws.RejectionStatus(http.StatusBadRequest), ws.RejectionReason("SIP subprotocol required"))
			}
			return nil, nil
		},
	}
	if t.ListenPath != "" {
		var originSeen bool
		upgrader.OnRequest = func(uri []byte) error {
			if string(uri) != t.ListenPath {
				return ws.RejectConnectionError(ws.RejectionStatus(http.StatusNotFound))
			}
			return nil
		}
		upgrader.OnHeader = func(key, value []byte) error {
			if bytes.EqualFold(key, []byte("Origin")) {
				if originSeen || !localWebSocketOrigin(string(value)) {
					return ws.RejectConnectionError(ws.RejectionStatus(http.StatusForbidden))
				}
				originSeen = true
			}
			return nil
		}
	}
	if _, err := upgrader.Upgrade(conn); err != nil || conn.SetDeadline(time.Time{}) != nil {
		_ = conn.Close()
		return
	}
	c := t.initConnection(conn, conn.RemoteAddr().String(), false, handler)
	if ctx.Err() != nil {
		_ = c.Close()
	}
}

func (t *TransportWS) initConnection(conn net.Conn, raddr string, clientSide bool, handler MessageHandler) Connection {
	laddr := conn.LocalAddr().String()
	t.log.Debug("New WS connection", "raddr", raddr)
	c := t.newConnection(conn, 1+TransportIdleConnection, clientSide)
	t.pool.Add(laddr, c)
	t.pool.Add(raddr, c)
	go t.readConnection(c, laddr, raddr, handler)
	return c
}

func (t *TransportWS) readConnection(conn *WSConnection, laddr string, raddr string, handler MessageHandler) {
	log := t.log
	buf := make([]byte, t.parser.MaxMessageLength)
	if conn.buffered != nil {
		defer ws.PutReader(conn.buffered)
	}
	defer t.pool.deleteExact(laddr, conn)
	defer func() {
		if err := t.pool.CloseAndDelete(conn, raddr); err != nil {
			t.log.Warn("connection pool not clean cleanup", "error", err)
		}
	}()
	defer func() {
		if t.onConnClose != nil {
			t.onConnClose(conn)
		}
	}()
	defer log.Debug("Websocket read connection stopped", "raddr", raddr)
	defer conn.Close()

	for {
		num, err := conn.Read(buf)
		if err != nil {
			if errors.Is(err, net.ErrClosed) || errors.Is(err, io.EOF) {
				t.log.Debug("Read connection closed", "error", err)
				return
			}

			t.log.Debug("WebSocket read stopped", "error", err)
			return
		}

		data := buf[:num]

		if len(bytes.Trim(data, "\x00")) == 0 {
			continue
		}

		if t.readFilter != nil {
			filtered, err := t.readFilter(TransportReadProps{
				Transport:  t.Network(),
				LocalAddr:  conn.LocalAddr(),
				RemoteAddr: conn.RemoteAddr(),
			}, data)
			if err != nil {
				t.log.Error("Read filter error", "laddr", laddr, "raddr", raddr, "error", err)
				return
			}
			if len(filtered) == 0 {
				continue
			}
			data = filtered
		}

		// Check is keep alive
		if len(data) <= 4 {
			// One or 2 CRLF (RFC 5626, section 3.5.1).
			if len(bytes.Trim(data, "\r\n")) == 0 {
				log.Debug("Keep alive CRLF received")
				if bytes.Equal(data, []byte("\r\n\r\n")) {
					if _, err := conn.Write(data[:2]); err != nil {
						log.Error("Failed to pong keep alive", "error", err)
						return
					}
				}
				continue
			}
		}

		if err := t.parseMessage(data, laddr, raddr, conn, handler); err != nil {
			return
		}
	}

}

func (t *TransportWS) parseMessage(data []byte, local, src string, conn *WSConnection, handler MessageHandler) error {
	msg, n, err := t.parser.Parse(data, false)
	if err != nil {
		return err
	}
	if n != len(data) {
		return errors.New("expected one SIP message per WebSocket message")
	}
	if via := msg.Via(); via == nil || !strings.EqualFold(via.Transport, t.transport) {
		return errors.New("SIP Via does not match WebSocket transport")
	}
	switch m := msg.(type) {
	case *Request:
		if t.transport == "WS" && requiresSecureWebSocket(m) {
			return errPlainWebSocketSIPS
		}
		m.inboundWS = conn
	case *Response:
		m.inboundWS = conn
	}

	msg.setReceivedOn(t.transport, local, src)
	handler(msg)
	return nil
}

func requiresSecureWebSocket(req *Request) bool {
	route := req.Route()
	return req.Recipient.IsEncrypted() || route != nil && route.Address.IsEncrypted()
}

func (t *TransportWS) ResolveAddr(addr string) (net.Addr, error) {
	return net.ResolveTCPAddr("tcp", addr)
}

func (t *TransportWS) GetConnection(addr string) Connection {
	return t.pool.Get(addr)
}

func (t *TransportWS) CreateConnection(ctx context.Context, laddr Addr, raddr Addr, handler MessageHandler) (Connection, error) {
	if raddr.IP == nil {
		return nil, errors.New("WebSocket peer address not resolved")
	}
	if raddr.Port == 0 {
		raddr.Port = DefaultPort(t.transport)
	}
	var created *WSConnection
	conn, err := t.pool.addSingleflight(raddr, laddr, t.connectionReuse, func() (Connection, error) {
		hostname := raddr.Hostname
		if hostname == "" {
			hostname = raddr.IP.String()
		}
		uri := t.DialURI(net.JoinHostPort(hostname, strconv.Itoa(raddr.Port)))
		if !strings.HasPrefix(uri, NetworkToLower(t.transport)+"://") {
			return nil, fmt.Errorf("invalid WebSocket scheme for %s", t.transport)
		}
		var local net.Addr
		if laddr.IP != nil {
			local = &net.TCPAddr{IP: laddr.IP, Port: laddr.Port, Zone: laddr.Zone}
		}
		dialer := t.DialerCreate(local)
		dial := dialer.NetDial
		if dial == nil {
			dial = (&net.Dialer{LocalAddr: local}).DialContext
		}
		dialer.NetDial = func(ctx context.Context, network, _ string) (net.Conn, error) {
			return dial(ctx, network, raddr.String())
		}
		dialCtx, cancel := context.WithTimeout(ctx, webSocketHandshakeTimeout)
		defer cancel()
		stop := context.AfterFunc(t.lifetime, cancel)
		defer stop()
		raw, buffered, hs, err := dialer.Dial(dialCtx, uri)
		if err != nil {
			return nil, fmt.Errorf("%s handshake: %w", t.transport, err)
		}
		if hs.Protocol != "sip" {
			if buffered != nil {
				ws.PutReader(buffered)
			}
			_ = raw.Close()
			return nil, ws.ErrHandshakeBadSubProtocol
		}
		created = t.newConnection(raw, 2+TransportIdleConnection, true)
		created.buffered = buffered
		return created, nil
	})
	if err != nil {
		return nil, err
	}
	if created != nil {
		go t.readConnection(created, created.LocalAddr().String(), created.RemoteAddr().String(), handler)
		if t.lifetime.Err() != nil {
			_ = created.Close()
			return nil, net.ErrClosed
		}
	}
	return conn, nil
}

type WSConnection struct {
	net.Conn

	transport    string
	buffered     *bufio.Reader
	clientSide   bool
	readTimeout  time.Duration
	writeTimeout time.Duration

	mu       sync.RWMutex
	refcount int
	closed   bool
	done     chan struct{}
	writeMu  sync.Mutex
}

func (c *WSConnection) Ref(i int) int {
	c.mu.Lock()
	c.refcount += i
	ref := c.refcount
	c.mu.Unlock()
	DefaultLogger().Debug("WS reference increment", "ip", c.RemoteAddr().String(), "ref", ref)
	return ref

}

func (c *WSConnection) acquire() (Connection, error) {
	if c == nil {
		return nil, errTransportConnectionDoesNotExists
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return nil, net.ErrClosed
	}
	c.refcount++
	return c, nil
}

func (c *WSConnection) Done() <-chan struct{} {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.done == nil {
		c.done = make(chan struct{})
		if c.closed {
			close(c.done)
		}
	}
	return c.done
}

func (c *WSConnection) IsClosed() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.closed
}

func (c *WSConnection) markClosedLocked() bool {
	if c.closed {
		return false
	}
	c.closed = true
	if c.done != nil {
		close(c.done)
	}
	return true
}

func (c *WSConnection) Close() error {
	c.mu.Lock()
	closeSocket := c.markClosedLocked()
	c.mu.Unlock()
	if closeSocket {
		return c.Conn.Close()
	}
	return nil
}

func (c *WSConnection) TryClose() (int, error) {
	c.mu.Lock()
	if c.refcount > 0 {
		c.refcount--
	}
	ref := c.refcount
	closeSocket := ref == 0 && c.markClosedLocked()
	c.mu.Unlock()
	if closeSocket {
		return 0, c.Conn.Close()
	}
	return ref, nil
}

func (c *WSConnection) Read(b []byte) (n int, err error) {
	if c.readTimeout > 0 {
		if err := c.Conn.SetReadDeadline(time.Now().Add(c.readTimeout)); err != nil {
			return 0, err
		}
	}

	state := ws.StateServerSide
	if c.clientSide {
		state = ws.StateClientSide
	}
	var source io.Reader = c.Conn
	if c.buffered != nil {
		source = c.buffered
	}
	reader := wsutil.NewReader(source, state)
	reader.CheckUTF8 = true
	reader.MaxFrameSize = int64(len(b))
	reader.OnIntermediate = c.control
	for {
		header, err := reader.NextFrame()
		if err != nil {
			return 0, err
		}
		if !header.OpCode.IsControl() {
			break
		}
		if err := c.control(header, reader); err != nil {
			return 0, err
		}
	}
	for {
		read, err := reader.Read(b[n:])
		n += read
		if err == io.EOF {
			break
		}
		if err != nil {
			return 0, err
		}
		if n == len(b) {
			return 0, ErrMessageTooLarge
		}
	}
	if SIPDebug {
		logSIPRead(c.transport, c.Conn.LocalAddr().String(), c.Conn.RemoteAddr().String(), b[:n])
	}
	return n, nil
}

func (c *WSConnection) control(header ws.Header, src io.Reader) error {
	var payload [ws.MaxControlFramePayloadSize]byte
	data := payload[:header.Length]
	if _, err := io.ReadFull(src, data); err != nil {
		return err
	}
	switch header.OpCode {
	case ws.OpPing:
		return c.writeFrame(ws.OpPong, data)
	case ws.OpClose:
		if err := c.writeFrame(ws.OpClose, data); err != nil {
			return err
		}
		return net.ErrClosed
	}
	return nil
}

func (c *WSConnection) Write(b []byte) (int, error) {
	op := ws.OpText
	if !utf8.Valid(b) {
		op = ws.OpBinary
	}
	if SIPDebug {
		logSIPWrite(c.transport, c.Conn.LocalAddr().String(), c.Conn.RemoteAddr().String(), b)
	}
	if err := c.writeFrame(op, b); err != nil {
		return 0, err
	}
	return len(b), nil
}

func (c *WSConnection) writeFrame(op ws.OpCode, b []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()

	if c.writeTimeout > 0 {
		if err := c.Conn.SetWriteDeadline(time.Now().Add(c.writeTimeout)); err != nil {
			return err
		}
	}
	if c.clientSide {
		return wsutil.WriteClientMessage(c.Conn, op, b)
	}
	return wsutil.WriteServerMessage(c.Conn, op, b)
}

func (c *WSConnection) WriteMsg(msg Message) error {
	buf := bufPool.Get().(*bytes.Buffer)
	defer bufPool.Put(buf)
	buf.Reset()
	msg.StringWrite(buf)
	data := buf.Bytes()

	n, err := c.Write(data)
	if err != nil {
		return fmt.Errorf("conn %s write err=%w", c.RemoteAddr().String(), err)
	}

	if n == 0 {
		return fmt.Errorf("wrote 0 bytes")
	}

	if n != len(data) {
		return fmt.Errorf("fail to write full message")
	}
	return nil
}
