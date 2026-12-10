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
)

var errUnverifiedSIPTLSPeer = errors.New("SIP TLS connection does not have a verified peer certificate")

func configuredSIPTransport(config SipInstanceConfig) (string, error) {
	transport := normalizeTransport(config.PBXTransport)
	switch transport {
	case "udp", "tcp", "tls":
	default:
		return "", fmt.Errorf("unsupported transport %q", config.PBXTransport)
	}
	if config.SRTP && transport != "tls" {
		return "", fmt.Errorf("SRTP requires TLS signaling")
	}
	return transport, nil
}

func preflightSIPTransport(config SipInstanceConfig) error {
	transport, err := configuredSIPTransport(config)
	if err != nil {
		return err
	}
	if transport == "tls" && (strings.TrimSpace(config.TLSCertFile) == "" || strings.TrimSpace(config.TLSKeyFile) == "") {
		return fmt.Errorf("TLS requires tlsCertFile and tlsKeyFile for the SIP listener")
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
		client.TxRequester = sipTLSRequester{layer: client.TransactionLayer(), transport: client.TransportLayer(), serverName: name, listenerPort: listenerPort}
		return nil
	}
}

type sipTLSRequester struct {
	layer        *sip.TransactionLayer
	transport    *sip.TransportLayer
	serverName   string
	listenerPort int
}

func (r sipTLSRequester) Request(ctx context.Context, req *sip.Request) (sip.ClientTransaction, error) {
	if !strings.EqualFold(req.Transport(), "tls") {
		return nil, fmt.Errorf("TLS instance cannot send a SIP request over %s", req.Transport())
	}
	if req.IsAck() {
		return nil, r.transport.WriteMsg(req)
	}
	tx, err := r.layer.NewClientTransaction(ctx, req)
	if err != nil {
		return nil, err
	}
	if to := req.To(); req.Method == sip.REGISTER || (req.IsInvite() && (to == nil || !to.Params.Has("tag"))) {
		if err := r.verifyPeer(tx.Connection(), req); err != nil {
			tx.Terminate()
			return nil, err
		}
	}
	if err := tx.Init(); err != nil {
		tx.Terminate()
		return nil, err
	}
	return tx, nil
}

func (r sipTLSRequester) verifyPeer(conn sip.Connection, req *sip.Request) error {
	if local, ok := conn.LocalAddr().(*net.TCPAddr); ok && local.Port == r.listenerPort {
		return errUnverifiedSIPTLSPeer
	}
	var state tls.ConnectionState
	if stream, ok := conn.(*sip.TCPConnection); ok {
		if secure, ok := stream.Conn.(*tls.Conn); ok {
			state = secure.ConnectionState()
		}
	}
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
	if recipient.IsEncrypted() && transport != "tls" {
		return "", fmt.Errorf("SIPS target requires a TLS instance")
	}
	for _, param := range recipient.UriParams {
		if !strings.EqualFold(param.K, "transport") {
			continue
		}
		requested := strings.ToLower(param.V)
		if recipient.IsEncrypted() && requested == "tcp" {
			requested = "tls"
		}
		if requested != transport {
			return "", fmt.Errorf("target transport %q conflicts with instance transport %s", param.V, transport)
		}
	}
	if transport == "tls" {
		recipient.Scheme = "sips"
		if recipient.Port == 0 {
			recipient.Port = sip.DefaultTlsPort
		}
		params := recipient.UriParams[:0]
		for _, param := range recipient.UriParams {
			if !strings.EqualFold(param.K, "transport") {
				params = append(params, param)
			}
		}
		recipient.UriParams = params
		recipient.UriParams.Add("transport", "tls")
	}
	return transport, nil
}

func sipURIScheme(transport string) string {
	if transport == "tls" {
		return "sips"
	}
	return "sip"
}

func sipTargetPort(port, transport string) string {
	if port == "" && transport == "tls" {
		return "5061"
	}
	return port
}

func sipContactURI(user, host string, port int, transport string) sip.Uri {
	uri := sip.Uri{Scheme: sipURIScheme(transport), User: user, Host: host, Port: port}
	if transport == "tcp" || transport == "tls" {
		uri.UriParams.Add("transport", transport)
	}
	return uri
}

func addSIPContactTransport(contact *sip.ContactHeader, host, transport string) {
	if contact != nil && contact.Address.Host == host && !contact.Address.UriParams.Has("transport") {
		contact.Address.UriParams.Add("transport", transport)
	}
}

type advertisedContactTransaction struct {
	sip.ServerTransaction
	host, transport string
}

func (tx advertisedContactTransaction) Respond(res *sip.Response) error {
	if contact := res.Contact(); contact != nil && contact.Address.Host == tx.host && !contact.Address.UriParams.Has("transport") {
		contact = contact.Clone()
		contact.Address.UriParams.Add("transport", tx.transport)
		res.ReplaceHeader(contact)
	}
	return tx.ServerTransaction.Respond(res)
}

func sipSocketTransport(transport string) string {
	if transport == "tls" {
		return "tcp"
	}
	return transport
}

func isSIPStreamTransport(transport string) bool {
	return strings.EqualFold(transport, "tcp") || strings.EqualFold(transport, "tls")
}
