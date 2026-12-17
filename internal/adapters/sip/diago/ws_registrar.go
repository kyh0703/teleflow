package diago

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/domain"
)

type wsBinding struct {
	conn         *sip.WSConnection
	aor, contact sip.Uri
	callID       string
	cseq         uint32
	expires      time.Time
}

func (b *wsBinding) active() bool {
	return b.conn != nil && !b.conn.IsClosed() && time.Now().Before(b.expires)
}

type wsRegistrar struct {
	server     *sipgo.Server
	tls        *tls.Config
	listener   net.Listener
	cfg        SipInstanceConfig
	incoming   bool
	ready      chan struct{}
	pinned     chan *sip.WSConnection
	mu         sync.Mutex
	binding    wsBinding
	dialogConn *sip.WSConnection
	dialogID   string
	closed     bool
}

func newWSRegistrar(chain *InstanceChain, listenerTLS *tls.Config) *wsRegistrar {
	return &wsRegistrar{
		cfg: chain.Config, tls: listenerTLS,
		incoming: chain.StartNodes[0].Event == string(domain.SIPEventIncoming),
		ready:    make(chan struct{}, 1), pinned: make(chan *sip.WSConnection, 1),
	}
}

func (r *wsRegistrar) serve(ctx context.Context) error {
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(r.cfg.LocalPort))
	ln, err := net.Listen("tcp4", addr)
	if err != nil {
		return err
	}
	serve := r.server.ServeWS
	if r.tls != nil {
		ln = tls.NewListener(ln, r.tls)
		serve = r.server.ServeWSS
	}
	r.listener = ln
	stop := context.AfterFunc(ctx, func() { _ = ln.Close() })
	go func() { defer stop(); _ = serve(ln) }()
	return nil
}

func (r *wsRegistrar) close() {
	if r.listener != nil {
		_ = r.listener.Close()
	}
	r.mu.Lock()
	r.closed = true
	r.binding = wsBinding{}
	r.dialogConn = nil
	r.mu.Unlock()
}

func wsRequestSocket(tx sip.ServerTransaction) *sip.WSConnection {
	if server, ok := tx.(*sip.ServerTx); ok {
		conn, _ := server.Connection().(*sip.WSConnection)
		return conn
	}
	return nil
}

func validWSAddress(uri *sip.Uri, secure bool) bool {
	return (uri.Scheme == "sip" || secure && uri.Scheme == "sips") && !uri.Wildcard && uri.Host != "" && !uri.HierarhicalSlashes && uri.Password == "" && len(uri.Headers) == 0 && uri.Port >= 0 && uri.Port <= 65535 && !strings.ContainsAny(uri.Host, " \t@/\\")
}

func validWSContact(contact *sip.ContactHeader, secure bool) bool {
	if contact == nil || !validWSAddress(&contact.Address, secure) {
		return false
	}
	for _, p := range contact.Address.UriParams {
		if strings.EqualFold(p.K, "transport") && !strings.EqualFold(p.V, "ws") && !(secure && strings.EqualFold(p.V, "wss")) {
			return false
		}
	}
	return true
}

func wsExpiry(req *sip.Request, contact *sip.ContactHeader) (uint32, error) {
	var seconds uint64 = 300
	invalid := errors.New("invalid REGISTER expiration")
	if hdr := req.GetHeaders("Expires"); len(hdr) > 1 {
		return 0, invalid
	} else if len(hdr) == 1 {
		value, err := strconv.ParseUint(hdr[0].Value(), 10, 32)
		if err != nil {
			return 0, invalid
		}
		seconds = value
	}
	if contact.Address.Wildcard {
		if seconds != 0 || len(contact.Params) != 0 {
			return 0, invalid
		}
		return 0, nil
	}
	seen := false
	for _, p := range contact.Params {
		if !strings.EqualFold(p.K, "expires") {
			continue
		}
		value, err := strconv.ParseUint(p.V, 10, 32)
		if err != nil || seen {
			return 0, invalid
		}
		seconds, seen = value, true
	}
	return uint32(seconds), nil
}

func (r *wsRegistrar) register(req *sip.Request, tx sip.ServerTransaction) {
	reject := func(code int, reason string) { _ = tx.Respond(sip.NewResponseFromRequest(req, code, reason, nil)) }
	conn := wsRequestSocket(tx)
	from, to, contact, id, seq := req.From(), req.To(), req.Contact(), req.CallID(), req.CSeq()
	secure := r.tls != nil
	if conn == nil || from == nil || to == nil || id == nil || contact == nil || seq == nil ||
		strings.TrimSpace(id.Value()) == "" || seq.MethodName != sip.REGISTER || seq.SeqNo >= 1<<31 ||
		len(req.GetHeaders("Contact")) != 1 || len(req.GetHeaders("Call-ID")) != 1 || len(req.GetHeaders("CSeq")) != 1 ||
		len(req.GetHeaders("From")) != 1 || len(req.GetHeaders("To")) != 1 ||
		!validWSAddress(&from.Address, secure) || !validWSAddress(&to.Address, secure) ||
		!contact.Address.Wildcard && !validWSContact(contact, secure) {
		reject(400, "Bad Request")
		return
	}
	if from.Address.User != r.cfg.WSPeerDN || to.Address.User != r.cfg.WSPeerDN {
		reject(403, "Forbidden")
		return
	}
	seconds, err := wsExpiry(req, contact)
	if err != nil {
		reject(400, "Invalid Expiration")
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || conn.IsClosed() {
		return
	}
	old := &r.binding
	if old.active() && (old.conn != conn || seconds == 0 && !contact.Address.Wildcard && old.contact.String() != contact.Address.String()) {
		reject(403, "Forbidden")
		return
	}
	if old.callID == id.Value() && old.conn == conn && seq.SeqNo <= old.cseq || id.Value() == r.dialogID {
		reject(400, "Invalid REGISTER sequence")
		return
	}
	res := sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil)
	if seconds > 0 {
		bound := contact.Clone()
		bound.Params = nil
		bound.Params.Add("expires", strconv.FormatUint(uint64(seconds), 10))
		res.AppendHeader(bound)
	}
	expiry := sip.ExpiresHeader(seconds)
	res.AppendHeader(&expiry)
	if err := tx.Respond(res); err != nil {
		return
	}
	r.binding = wsBinding{conn: conn, callID: id.Value(), cseq: seq.SeqNo, expires: time.Now().Add(time.Duration(seconds) * time.Second), aor: *to.Address.Clone(), contact: *contact.Address.Clone()}
	if seconds > 0 {
		select {
		case r.ready <- struct{}{}:
		default:
		}
	}
}

func (r *wsRegistrar) wait(ctx context.Context) error {
	for {
		select {
		case <-ctx.Done():
			return fmt.Errorf("REGISTER for %s: %w", r.cfg.WSPeerDN, ctx.Err())
		case <-r.ready:
			r.mu.Lock()
			active := r.binding.active() || r.dialogConn != nil
			r.mu.Unlock()
			if active {
				return nil
			}
		}
	}
}

func (r *wsRegistrar) pin(id string, conn *sip.WSConnection) {
	r.dialogID, r.dialogConn = id, conn
	r.pinned <- conn
}

func (r *wsRegistrar) accept(req *sip.Request, tx sip.ServerTransaction) bool {
	conn := wsRequestSocket(tx)
	if conn == nil || req.CallID() == nil || req.From() == nil || req.To() == nil || req.Method == sip.REFER {
		return false
	}
	id := req.CallID().Value()
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return false
	}
	if !req.IsInvite() || req.To().Params.Has("tag") {
		return r.dialogConn == conn && id == r.dialogID
	}
	if !r.incoming || r.dialogConn != nil || !r.binding.active() || r.binding.conn != conn ||
		id == r.binding.callID || id == "" || req.From().Address.User != r.cfg.WSPeerDN ||
		req.To().Address.User != r.cfg.DN || req.Recipient.User != r.cfg.DN ||
		!validWSContact(req.Contact(), r.tls != nil) || len(req.GetHeaders("Contact")) != 1 || req.GetHeader("Replaces") != nil {
		return false
	}
	r.pin(id, conn)
	return true
}

func (r *wsRegistrar) outbound(number, callID string) (sip.Uri, *sip.ToHeader, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.incoming || number != r.cfg.WSPeerDN || r.dialogConn != nil || !r.binding.active() {
		return sip.Uri{}, nil, errors.New("WebSocket handset is not registered for this call")
	}
	r.pin(callID, r.binding.conn)
	return *r.binding.contact.Clone(), &sip.ToHeader{Address: *r.binding.aor.Clone()}, nil
}

func (r *wsRegistrar) requestConnection(req *sip.Request) (*sip.WSConnection, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dialogConn == nil || r.dialogConn.IsClosed() || req.CallID() == nil || req.CallID().Value() != r.dialogID {
		return nil, errors.New("WebSocket dialog connection unavailable")
	}
	if req.IsInvite() && (req.To() == nil || !req.To().Params.Has("tag")) && (!r.binding.active() || r.binding.conn != r.dialogConn) {
		return nil, errors.New("WebSocket registration expired")
	}
	return r.dialogConn, nil
}
