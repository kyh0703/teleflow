package diago

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/gobwas/ws"
	"github.com/gobwas/ws/wsutil"

	"teleflow/internal/core/execution/domain"
)

type PBXProbeProfile struct {
	Host          string `json:"host"`
	Port          int    `json:"port"`
	Transport     string `json:"transport"`
	WSPath        string `json:"wsPath,omitempty"`
	TLSServerName string `json:"tlsServerName,omitempty"`
	TLSCAFile     string `json:"tlsCaFile,omitempty"`
	TLSCertFile   string `json:"tlsCertFile,omitempty"`
	TLSKeyFile    string `json:"tlsKeyFile,omitempty"`
	NATBindIP     string `json:"natBindIp,omitempty"`
}

type PBXProbeResult struct {
	Status    string `json:"status"`
	Code      int    `json:"code"`
	ElapsedMS int64  `json:"elapsedMs"`
}

func ProbePBX(ctx context.Context, profile PBXProbeProfile) PBXProbeResult {
	start := time.Now()
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	status, code := profile.exchange(ctx)
	return PBXProbeResult{Status: status, Code: code, ElapsedMS: time.Since(start).Milliseconds()}
}

func (p *PBXProbeProfile) exchange(ctx context.Context) (string, int) {
	host := strings.TrimSpace(p.Host)
	if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") && strings.Contains(host, ":") {
		host = host[1 : len(host)-1]
	}
	if !validPBXHost(host) || p.Port < 1 || p.Port > 65535 || strings.TrimSpace(p.Transport) == "" {
		return "invalid", 0
	}
	config := SipInstanceConfig{
		PBXHost:       host,
		PBXTransport:  p.Transport,
		WSPath:        p.WSPath,
		TLSServerName: strings.TrimSpace(p.TLSServerName),
		TLSCAFile:     strings.TrimSpace(p.TLSCAFile),
		TLSCertFile:   strings.TrimSpace(p.TLSCertFile),
		TLSKeyFile:    strings.TrimSpace(p.TLSKeyFile),
	}
	transport, err := configuredSIPTransport(config)
	if err != nil {
		return "invalid", 0
	}
	var endpoint *url.URL
	if domain.IsWebSocketTransport(transport) {
		path, err := domain.NormalizeWebSocketPath(config.WSPath)
		if err != nil {
			return "invalid", 0
		}
		endpoint = &url.URL{Scheme: transport, Host: net.JoinHostPort(host, strconv.Itoa(p.Port)), Path: path}
	} else if config.WSPath != "" {
		return "invalid", 0
	}
	var bind netip.Addr
	if local := strings.TrimSpace(p.NATBindIP); local != "" {
		bind, err = netip.ParseAddr(local)
		if err != nil || !validPBXIP(bind) {
			return "invalid", 0
		}
		bind = bind.Unmap()
	}
	var secure *tls.Config
	if secureSIPTransport(transport) {
		if (config.TLSCertFile == "") != (config.TLSKeyFile == "") || !validPBXHost(sipTLSServerName(config)) {
			return "invalid", 0
		}
		secure, err = probeTLSConfig(config)
		if err != nil {
			return "tls", 0
		}
	}
	remote, err := resolvePBXHost(ctx, host, bind)
	if err != nil {
		return probeFailure(ctx, err, "dns"), 0
	}
	if !remote.IsValid() {
		return "invalid", 0
	}
	dialer := net.Dialer{}
	if bind.IsValid() {
		if transport == "udp" {
			dialer.LocalAddr = &net.UDPAddr{IP: bind.AsSlice()}
		} else {
			dialer.LocalAddr = &net.TCPAddr{IP: bind.AsSlice()}
		}
	}
	addr := netip.AddrPortFrom(remote, uint16(p.Port))
	conn, err := dialer.DialContext(ctx, sipSocketTransport(transport), addr.String())
	if err != nil {
		return probeFailure(ctx, err, "network"), 0
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return probeFailure(ctx, err, "network"), 0
	}
	wire := conn
	if secure != nil {
		stream := tls.Client(conn, secure)
		if err := stream.HandshakeContext(ctx); err != nil {
			return probeFailure(ctx, err, "tls"), 0
		}
		defer stream.Close()
		wire = stream
	}
	uri := sipContactURI("", host, p.Port, transport)
	code, err := probeOptions(wire, uri, transport, endpoint)
	if err != nil {
		return probeFailure(ctx, err, "network"), 0
	}
	return "responded", code
}

func probeFailure(ctx context.Context, err error, status string) string {
	var netErr net.Error
	if ctx.Err() != nil || errors.As(err, &netErr) && netErr.Timeout() {
		return "timeout"
	}
	return status
}

var pbxHostLabel = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$`)

func validPBXHost(host string) bool {
	if addr, err := netip.ParseAddr(host); err == nil {
		return validPBXIP(addr)
	}
	host = strings.TrimSuffix(host, ".")
	if len(host) > 253 || strings.Trim(host, "0123456789.") == "" {
		return false
	}
	for label := range strings.SplitSeq(host, ".") {
		if !pbxHostLabel.MatchString(label) {
			return false
		}
	}
	return true
}

func validPBXIP(addr netip.Addr) bool {
	ip := addr.Unmap()
	return addr.Zone() == "" && (ip.IsGlobalUnicast() || ip.IsLoopback())
}

func resolvePBXHost(ctx context.Context, host string, bind netip.Addr) (netip.Addr, error) {
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return netip.Addr{}, err
	}
	var selected netip.Addr
	for _, ip := range ips {
		if !validPBXIP(ip) || bind.IsValid() && bind.Is4() != ip.Unmap().Is4() {
			continue
		}
		if !selected.IsValid() || ip.Unmap().Is4() && strings.EqualFold(host, "localhost") {
			selected = ip.Unmap()
		}
	}
	return selected, nil
}

func probeTLSConfig(config SipInstanceConfig) (*tls.Config, error) {
	for _, path := range []string{config.TLSCAFile, config.TLSCertFile, config.TLSKeyFile} {
		if path == "" {
			continue
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 4<<20 {
			return nil, errors.New("invalid SIP TLS file")
		}
	}
	if config.TLSCertFile != "" {
		outbound, identity, err := loadSIPTLSConfigs(config)
		if err != nil {
			return nil, err
		}
		outbound.Certificates = identity.Certificates
		return outbound, nil
	}
	outbound := &tls.Config{ServerName: sipTLSServerName(config), MinVersion: tls.VersionTLS12}
	if config.TLSCAFile != "" {
		pem, err := os.ReadFile(config.TLSCAFile)
		if err != nil {
			return nil, err
		}
		outbound.RootCAs = x509.NewCertPool()
		if !outbound.RootCAs.AppendCertsFromPEM(pem) {
			return nil, errors.New("invalid SIP CA file")
		}
	}
	return outbound, nil
}

func probeOptions(conn net.Conn, target sip.Uri, transport string, endpoint *url.URL) (int, error) {
	host, port, err := sip.ParseAddr(conn.LocalAddr().String())
	if err != nil {
		return 0, err
	}
	branch := "z9hG4bK" + rand.Text()
	callID := sip.CallIDHeader(rand.Text())
	req := sip.NewRequest(sip.OPTIONS, target)
	req.AppendHeader(&sip.ViaHeader{
		ProtocolName: "SIP", ProtocolVersion: "2.0", Transport: strings.ToUpper(transport),
		Host: host, Port: port, Params: sip.HeaderParams{{K: "branch", V: branch}, {K: "rport"}},
	})
	req.AppendHeader(new(sip.MaxForwardsHeader))
	req.AppendHeader(&sip.FromHeader{
		Address: sip.Uri{Scheme: "sip", User: "anonymous", Host: "anonymous.invalid"},
		Params:  sip.HeaderParams{{K: "tag", V: rand.Text()}},
	})
	req.AppendHeader(&sip.ToHeader{Address: target})
	req.AppendHeader(&callID)
	req.AppendHeader(&sip.CSeqHeader{SeqNo: 1, MethodName: sip.OPTIONS})
	req.SetBody(nil)
	var request bytes.Buffer
	request.Grow(512)
	req.StringWrite(&request)
	match := func(msg sip.Message) int {
		res, ok := msg.(*sip.Response)
		if !ok || res.SipVersion != "SIP/2.0" || res.StatusCode < 200 || res.StatusCode > 699 {
			return 0
		}
		via, id, seq := res.Via(), res.CallID(), res.CSeq()
		if via != nil && via.Params.GetOr("branch", "") == branch &&
			id != nil && *id == callID &&
			seq != nil && seq.MethodName == sip.OPTIONS && seq.SeqNo == 1 {
			return res.StatusCode
		}
		return 0
	}
	if endpoint != nil {
		return probeWebSocketOptions(conn, endpoint, request.Bytes(), match)
	}
	if _, err := conn.Write(request.Bytes()); err != nil {
		return 0, err
	}
	if transport == "udp" {
		buf := make([]byte, 65535)
		for range 16 {
			n, err := conn.Read(buf)
			if err != nil {
				return 0, err
			}
			msg, err := sipWireParser.ParseSIP(buf[:n])
			if err != nil {
				continue
			}
			if code := match(msg); code != 0 {
				return code, nil
			}
		}
		return 0, errors.New("no matching SIP response")
	}
	stream := sipWireParser.NewSIPStream()
	defer stream.Close()
	code := 0
	matchStream := func(msg sip.Message) {
		if code == 0 {
			code = match(msg)
		}
	}
	r := io.LimitReader(conn, 128<<10)
	buf := make([]byte, 4096)
	for {
		n, err := r.Read(buf)
		if n > 0 {
			parseErr := stream.ParseSIPStream(buf[:n], matchStream)
			if code != 0 {
				return code, nil
			}
			if parseErr != nil && !errors.Is(parseErr, sip.ErrParseSipPartial) {
				return 0, parseErr
			}
		}
		if err != nil {
			return 0, err
		}
	}
}

func probeWebSocketOptions(conn net.Conn, endpoint *url.URL, request []byte, match func(sip.Message) int) (int, error) {
	wire := struct {
		io.Reader
		io.Writer
	}{io.LimitReader(conn, 128<<10), conn}
	dialer := ws.Dialer{Protocols: []string{"sip"}}
	buffered, handshake, err := dialer.Upgrade(wire, endpoint)
	if err != nil {
		return 0, err
	}
	if buffered != nil {
		defer ws.PutReader(buffered)
		wire.Reader = buffered
	}
	if handshake.Protocol != "sip" {
		return 0, ws.ErrHandshakeBadSubProtocol
	}
	if err := ws.WriteFrame(conn, ws.MaskFrameInPlace(ws.NewTextFrame(request))); err != nil {
		return 0, err
	}
	for range 16 {
		payload, _, err := wsutil.ReadServerData(&wire)
		if err != nil {
			return 0, err
		}
		msg, n, err := sipWireParser.Parse(payload, false)
		if err != nil || n != len(payload) {
			continue
		}
		if code := match(msg); code != 0 {
			_ = wsutil.WriteClientMessage(conn, ws.OpClose, nil)
			return code, nil
		}
	}
	return 0, errors.New("no matching SIP response")
}
