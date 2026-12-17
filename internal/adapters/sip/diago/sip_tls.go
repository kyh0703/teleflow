package diago

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

var errUnverifiedSIPTLSPeer = errors.New("SIP TLS connection does not have a verified peer certificate")

func configuredSIPTransport(config SipInstanceConfig) (string, error) {
	transport := normalizeTransport(config.PBXTransport)
	switch transport {
	case "udp", "tcp", "tls", "ws", "wss":
	default:
		return "", fmt.Errorf("unsupported transport %q", config.PBXTransport)
	}
	if config.SRTP && !secureSIPTransport(transport) {
		return "", fmt.Errorf("SRTP requires TLS or WSS signaling")
	}
	if transport == "ws" && (config.TLSServerName != "" || config.TLSCAFile != "" || config.TLSCertFile != "" || config.TLSKeyFile != "") {
		return "", errors.New("WS cannot use TLS settings; use WSS")
	}
	return transport, nil
}

func preflightSIPTransport(config SipInstanceConfig) error {
	transport, err := configuredSIPTransport(config)
	if err != nil {
		return err
	}
	if secureSIPTransport(transport) && (strings.TrimSpace(config.TLSCertFile) == "" || strings.TrimSpace(config.TLSKeyFile) == "") {
		return fmt.Errorf("%s requires tlsCertFile and tlsKeyFile for the SIP listener", strings.ToUpper(transport))
	}
	if domain.IsWebSocketTransport(transport) {
		_, err := domain.NormalizeWebSocketPath(config.WSPath)
		return err
	}
	return nil
}

func loadSIPTLSConfigs(config SipInstanceConfig) (outbound, listener *tls.Config, err error) {
	certificate, err := tls.LoadX509KeyPair(strings.TrimSpace(config.TLSCertFile), strings.TrimSpace(config.TLSKeyFile))
	if err != nil {
		return nil, nil, fmt.Errorf("load SIP TLS listener certificate and key: %w", err)
	}
	outbound = &tls.Config{
		MinVersion: tls.VersionTLS12,
		ServerName: sipTLSServerName(config),
	}
	if caFile := strings.TrimSpace(config.TLSCAFile); caFile != "" {
		contents, err := os.ReadFile(caFile)
		if err != nil {
			return nil, nil, fmt.Errorf("read SIP TLS CA file: %w", err)
		}
		outbound.RootCAs = x509.NewCertPool()
		if !outbound.RootCAs.AppendCertsFromPEM(contents) {
			return nil, nil, fmt.Errorf("SIP TLS CA file contains no PEM certificates")
		}
	}
	listener = &tls.Config{
		MinVersion:   tls.VersionTLS12,
		Certificates: []tls.Certificate{certificate},
	}
	return outbound, listener, nil
}

func sipTLSServerName(config SipInstanceConfig) string {
	if name := strings.TrimSpace(config.TLSServerName); name != "" {
		return name
	}
	return strings.Trim(strings.TrimSpace(config.PBXHost), "[]")
}

func sipProfileClientAddress(transport, bindHost string, listenerPort int) sipgo.ClientOption {
	if ip := net.ParseIP(bindHost); ip == nil || ip.IsUnspecified() {
		return nil
	}
	if isSIPStreamTransport(transport) {
		listenerPort = 0
	}
	return sipgo.WithClientConnectionAddr(net.JoinHostPort(bindHost, strconv.Itoa(listenerPort)))
}

func withSIPTLSRequests(config SipInstanceConfig, listenerPort int) sipgo.ClientOption {
	name := sipTLSServerName(config)
	return func(client *sipgo.Client) error {
		client.TxRequester = sipTLSRequester{
			layer: client.TransactionLayer(), transport: client.TransportLayer(),
			serverName: name, listenerPort: listenerPort, instanceID: config.ID,
			network: normalizeTransport(config.PBXTransport),
		}
		return nil
	}
}

type sipTLSRequester struct {
	network      string
	instanceID   string
	layer        *sip.TransactionLayer
	transport    *sip.TransportLayer
	serverName   string
	listenerPort int
}

func (r sipTLSRequester) Request(ctx context.Context, req *sip.Request) (sip.ClientTransaction, error) {
	if !strings.EqualFold(req.Transport(), r.network) {
		return nil, fmt.Errorf("%s instance cannot send a SIP request over %s", strings.ToUpper(r.network), req.Transport())
	}
	if req.IsAck() {
		return nil, r.transport.WriteMsg(req)
	}
	tx, err := r.layer.NewClientTransaction(ctx, req)
	if err != nil {
		return nil, err
	}
	to := req.To()
	initialDialog := (req.IsInvite() || req.Method == sip.REFER) && (to == nil || !to.Params.Has("tag"))
	if req.Method == sip.REGISTER || req.Method == sip.OPTIONS || initialDialog {
		if err := r.verifyPeer(tx.Connection(), req); err != nil {
			tx.Terminate()
			return nil, err
		}
	}
	if err := tx.Init(); err != nil {
		tx.Terminate()
		return nil, err
	}
	if connections := ports.TLSConnectionsFrom(ctx); connections != nil && (req.Method == sip.REGISTER || initialDialog && req.IsInvite()) {
		expires := req.GetHeader("Expires")
		if req.Method != sip.REGISTER || expires == nil || expires.Value() != "0" {
			stream := tx.Connection().(interface {
				ports.TLSStream
				RemoteAddr() net.Addr
			})
			if peer, ok := stream.RemoteAddr().(*net.TCPAddr); ok {
				connections.Observe(r.instanceID, peer.AddrPort(), stream)
			}
		}
	}
	return tx, nil
}

func (r sipTLSRequester) verifyPeer(conn sip.Connection, req *sip.Request) error {
	if local, ok := conn.LocalAddr().(*net.TCPAddr); ok && local.Port == r.listenerPort {
		return errUnverifiedSIPTLSPeer
	}
	var raw net.Conn
	switch stream := conn.(type) {
	case *sip.TCPConnection:
		raw = stream.Conn
	case *sip.WSConnection:
		raw = stream.Conn
	}
	secure, ok := raw.(*tls.Conn)
	if !ok {
		return errUnverifiedSIPTLSPeer
	}
	state := secure.ConnectionState()
	if len(state.VerifiedChains) == 0 {
		return errUnverifiedSIPTLSPeer
	}
	name := r.serverName
	if name == "" {
		host, _, err := net.SplitHostPort(req.Destination())
		if err != nil {
			return fmt.Errorf("determine SIP TLS peer name: %w", err)
		}
		name = host
	}
	if err := state.PeerCertificates[0].VerifyHostname(name); err != nil {
		return fmt.Errorf("verify SIP TLS peer name: %w", err)
	}
	return nil
}

func prepareOutboundRecipient(recipient *sip.Uri, config SipInstanceConfig) (string, error) {
	transport, err := configuredSIPTransport(config)
	if err != nil {
		return "", err
	}
	if (recipient.Scheme != "sip" && recipient.Scheme != "sips") || recipient.Host == "" || recipient.Wildcard {
		return "", fmt.Errorf("target must be a SIP or SIPS URI with a host")
	}
	if recipient.Port < 0 || recipient.Port > 65535 {
		return "", fmt.Errorf("target port is out of range: %d", recipient.Port)
	}
	if recipient.IsEncrypted() && !secureSIPTransport(transport) {
		return "", fmt.Errorf("SIPS target requires a TLS or WSS instance")
	}
	for _, param := range recipient.UriParams {
		if !strings.EqualFold(param.K, "transport") {
			continue
		}
		requested := strings.ToLower(param.V)
		if recipient.IsEncrypted() {
			switch requested {
			case "tcp":
				requested = "tls"
			case "ws":
				requested = "wss"
			}
		}
		if requested != transport {
			return "", fmt.Errorf("target transport %q conflicts with instance transport %s", param.V, transport)
		}
	}
	if transport == "tls" || domain.IsWebSocketTransport(transport) {
		recipient.Scheme = sipURIScheme(transport)
		if recipient.Port == 0 {
			recipient.Port = sip.DefaultPort(transport)
		}
		params := recipient.UriParams[:0]
		for _, param := range recipient.UriParams {
			if !strings.EqualFold(param.K, "transport") {
				params = append(params, param)
			}
		}
		recipient.UriParams = params
		recipient.UriParams.Add("transport", sipURITransport(transport))
	}
	return transport, nil
}

func secureSIPTransport(transport string) bool {
	return transport == "tls" || transport == "wss"
}

func sipURITransport(transport string) string {
	if transport == "wss" {
		return "ws"
	}
	return transport
}

func sipURIScheme(transport string) string {
	if secureSIPTransport(transport) {
		return "sips"
	}
	return "sip"
}

func sipTargetPort(port, transport string) string {
	if port == "" && (transport == "tls" || domain.IsWebSocketTransport(transport)) {
		return strconv.Itoa(sip.DefaultPort(transport))
	}
	return port
}

func sipContactURI(user, host string, port int, transport string) sip.Uri {
	uri := sip.Uri{Scheme: sipURIScheme(transport), User: user, Host: host, Port: port}
	if isSIPStreamTransport(transport) {
		uri.UriParams.Add("transport", sipURITransport(transport))
	}
	return uri
}

func addSIPContactTransport(contact *sip.ContactHeader, host, transport string) {
	if contact != nil && contact.Address.Host == host && !contact.Address.UriParams.Has("transport") {
		contact.Address.UriParams.Add("transport", sipURITransport(transport))
	}
}

type advertisedContactTransaction struct {
	sip.ServerTransaction
	host, transport string
}

func (tx advertisedContactTransaction) Respond(res *sip.Response) error {
	if contact := res.Contact(); contact != nil && contact.Address.Host == tx.host && !contact.Address.UriParams.Has("transport") {
		contact = contact.Clone()
		contact.Address.UriParams.Add("transport", sipURITransport(tx.transport))
		res.ReplaceHeader(contact)
	}
	return tx.ServerTransaction.Respond(res)
}

func sipSocketTransport(transport string) string {
	if isSIPStreamTransport(transport) {
		return "tcp"
	}
	return transport
}

func isSIPStreamTransport(transport string) bool {
	return strings.EqualFold(transport, "tcp") || strings.EqualFold(transport, "tls") || domain.IsWebSocketTransport(transport)
}
