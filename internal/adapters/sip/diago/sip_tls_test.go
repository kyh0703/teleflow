package diago

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func TestSIPTLSManagedDial(t *testing.T) {
	certFile, keyFile := newSIPTLSFixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	listener := newSIPTLSManagedInstance(t, SipInstanceConfig{
		PBXTransport: "TLS", TLSCertFile: certFile, TLSKeyFile: keyFile,
	}, ctx)

	for _, tt := range []struct {
		name       string
		host       string
		caFile     string
		serverName string
		errKind    string
	}{
		{name: "trusted DNS name", host: "localhost", caFile: certFile},
		{name: "trusted IPv4 address", host: "127.0.0.1", caFile: certFile},
		{name: "name override", host: "127.0.0.1", caFile: certFile, serverName: "localhost"},
		{name: "untrusted certificate", host: "localhost", errKind: "authority"},
		{name: "mismatched certificate", host: "localhost", caFile: certFile, serverName: "wrong.example", errKind: "hostname"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			config := SipInstanceConfig{
				PBXTransport: "TLS", TLSCertFile: certFile, TLSKeyFile: keyFile,
				TLSCAFile: tt.caFile, TLSServerName: tt.serverName,
			}
			dialer := newSIPTLSManagedInstance(t, config, nil)
			client, err := sipgo.NewClient(dialer.SIPUA)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = client.Close() })
			var recipient sip.Uri
			if err := sip.ParseUri(fmt.Sprintf("sips:100@%s:%d", tt.host, listener.Port), &recipient); err != nil {
				t.Fatal(err)
			}
			transport, err := prepareOutboundRecipient(&recipient, config)
			if err != nil {
				t.Fatal(err)
			}
			req := sip.NewRequest(sip.OPTIONS, recipient)
			req.SetTransport(strings.ToUpper(transport))
			res, err := client.Do(ctx, req)
			switch tt.errKind {
			case "authority":
				if !errors.As(err, new(x509.UnknownAuthorityError)) {
					t.Fatalf("expected unknown authority error, got %v", err)
				}
			case "hostname":
				if !errors.As(err, new(x509.HostnameError)) {
					t.Fatalf("expected hostname verification error, got %v", err)
				}
			default:
				if err != nil {
					t.Fatal(err)
				}
				if res.StatusCode != sip.StatusOK || res.Transport() != "TLS" {
					t.Fatalf("expected TLS OPTIONS response, got %s over %s", res.StartLine(), res.Transport())
				}
			}
		})
	}
}

func TestSIPTLSRejectsReusedConnectionWithWrongName(t *testing.T) {
	certFile, keyFile := writeSIPTLSFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	config := SipInstanceConfig{
		PBXTransport: "TLS", TLSCertFile: certFile, TLSKeyFile: keyFile, TLSCAFile: certFile,
		Codecs: []string{"PCMU"},
	}
	listener := newSIPTLSManagedInstance(t, config, ctx)
	dialer := newSIPTLSManagedInstance(t, config, nil)
	client, err := sipgo.NewClient(dialer.SIPUA)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })

	target := sip.Uri{Scheme: "sips", User: "100", Host: "localhost", Port: listener.Port}
	req := sip.NewRequest(sip.OPTIONS, target)
	req.SetTransport("TLS")
	if res, err := client.Do(ctx, req); err != nil || res.StatusCode != sip.StatusOK {
		t.Fatalf("establish reusable TLS connection with a verified DNS name: %v", err)
	}

	target.Host = "127.0.0.1"
	dialog, err := dialer.UA.NewDialog(target, diago.NewDialogOptions{Transport: "tls"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dialog.Close() })
	if _, err := dialog.Invite(ctx, diago.InviteClientOptions{}); !errors.As(err, new(x509.HostnameError)) {
		t.Fatalf("expected hostname verification on a reused connection, got %v", err)
	}
	if err := sendTLSStandaloneRefer(ctx, dialer, target); !errors.As(err, new(x509.HostnameError)) {
		t.Fatalf("standalone REFER must reject the reused connection's certificate name before sending: %v", err)
	}
}

func TestSIPTLSRejectsReusedIncomingConnection(t *testing.T) {
	certFile, keyFile := newSIPTLSFixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	config := SipInstanceConfig{
		PBXTransport: "TLS", TLSCertFile: certFile, TLSKeyFile: keyFile, TLSCAFile: certFile,
		Codecs: []string{"PCMU"},
	}
	listener := newSIPTLSManagedInstance(t, config, ctx)
	dialer := newSIPTLSManagedInstance(t, config, nil)
	client, err := sipgo.NewClient(dialer.SIPUA)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })

	target := sip.Uri{Scheme: "sips", User: "100", Host: "127.0.0.1", Port: listener.Port}
	req := sip.NewRequest(sip.OPTIONS, target)
	req.SetTransport("TLS")
	if res, err := client.Do(ctx, req); err != nil || res.StatusCode != sip.StatusOK {
		t.Fatalf("establish an incoming TLS connection: %v", err)
	}

	target.Port = req.Via().Port
	dialog, err := listener.UA.NewDialog(target, diago.NewDialogOptions{Transport: "tls"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dialog.Close() })
	if _, err := dialog.Invite(ctx, diago.InviteClientOptions{}); !errors.Is(err, errUnverifiedSIPTLSPeer) {
		t.Fatalf("expected initial INVITE to reject the unverified incoming peer, got %v", err)
	}
	if err := sendTLSStandaloneRefer(ctx, listener, target); !errors.Is(err, errUnverifiedSIPTLSPeer) {
		t.Fatalf("standalone REFER must reject reuse of an unverified inbound connection: %v", err)
	}
}

func sendTLSStandaloneRefer(ctx context.Context, inst *ManagedInstance, recipient sip.Uri) error {
	contact := sipContactURI(inst.Config.DN, "127.0.0.1", inst.Port, "tls")
	client, err := inst.newRequestClient("tls", contact)
	if err != nil {
		return err
	}
	defer client.Close()
	req := sip.NewRequest(sip.REFER, recipient)
	req.SetTransport("TLS")
	req.AppendHeader(&sip.ContactHeader{Address: contact})
	req.AppendHeader(sip.NewHeader("Refer-To", "<sips:300@127.0.0.1>"))
	_, err = client.Do(ctx, req)
	return err
}

func TestSIPTLSOutboundRecipient(t *testing.T) {
	for _, tt := range []struct {
		target    string
		profile   string
		transport string
		scheme    string
		port      int
	}{
		{"sips:42@pbx.example", "TLS", "tls", "sips", 5061},
		{"SIPS:42@pbx.example;Transport=TCP", "TLS", "tls", "sips", 5061},
		{"sip:42@127.0.0.1:6561", "TLS", "tls", "sips", 6561},
		{"sip:42@pbx.example;transport=tls", "TLS", "tls", "sips", 5061},
		{"sip:42@pbx.example;transport=tcp", "TLS", "", "", 0},
		{"sips:42@pbx.example;TRANSPORT=udp", "TLS", "", "", 0},
		{"sips:42@pbx.example;transport=tls;Transport=udp", "TLS", "", "", 0},
		{"sips:42@pbx.example", "UDP", "", "", 0},
		{"sip:42@pbx.example;transport=tls", "TCP", "", "", 0},
		{"sip:42@pbx.example", "UDP", "udp", "sip", 0},
		{"sip:42@pbx.example;transport=tcp", "TCP", "tcp", "sip", 0},
	} {
		t.Run(tt.profile+"/"+tt.target, func(t *testing.T) {
			im := NewInstanceManager()
			raw, err := im.ResolveTarget(tt.target)
			if err != nil {
				t.Fatal(err)
			}
			var uri sip.Uri
			if err := sip.ParseUri(raw, &uri); err != nil {
				t.Fatal(err)
			}
			transport, err := prepareOutboundRecipient(&uri, SipInstanceConfig{PBXTransport: tt.profile})
			if tt.transport == "" {
				if err == nil {
					t.Fatal("expected transport conflict")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if transport != tt.transport || uri.Scheme != tt.scheme || uri.Port != tt.port {
				t.Fatalf("got %s over %s; want scheme %s, port %d, transport %s", uri.String(), transport, tt.scheme, tt.port, tt.transport)
			}
		})
	}
}

func TestSIPTLSDefaultPBXPort(t *testing.T) {
	im := NewInstanceManager()
	cfg := SipInstanceConfig{PBXTransport: "TLS", PBXHost: "pbx.example", DN: "100"}
	im.instances["source"] = &ManagedInstance{Config: cfg}
	outbound, err := im.ResolveOutboundNumber("source", "200")
	if err != nil || outbound != "sips:200@pbx.example:5061;transport=tls" {
		t.Fatalf("outbound target = %q, %v", outbound, err)
	}
	recipient, _, err := buildRegisterRecipient(cfg)
	if err != nil || recipient.String() != "sips:pbx.example:5061;transport=tls" {
		t.Fatalf("REGISTER recipient = %s, %v", recipient.String(), err)
	}
}

func TestSIPTLSPreflightRejectsInsecureSRTP(t *testing.T) {
	im := NewInstanceManager()
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
		"insecure": {Config: SipInstanceConfig{DN: "100", PBXTransport: "TCP", SRTP: true}},
		"valid":    {Config: SipInstanceConfig{DN: "200", PBXTransport: "UDP"}},
	}}
	if err := im.CreateInstances(graph); err == nil || !strings.Contains(err.Error(), "SRTP requires TLS") {
		t.Fatalf("expected SRTP transport error, got %v", err)
	}
	if len(im.instances) != 0 || im.nextPort != im.basePort {
		t.Fatal("invalid graph created an instance or allocated a port")
	}
}

func TestSIPTLSRegister(t *testing.T) {
	certFile, keyFile := newSIPTLSFixture(t)
	certificate, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{certificate}})
	if err != nil {
		t.Fatal(err)
	}
	ua, err := sipgo.NewUA()
	if err != nil {
		_ = listener.Close()
		t.Fatal(err)
	}
	server, err := sipgo.NewServer(ua)
	if err != nil {
		_ = listener.Close()
		_ = ua.Close()
		t.Fatal(err)
	}
	requests := make(chan *sip.Request, 1)
	server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		requests <- req
		_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil))
	})
	done := make(chan error, 1)
	go func() { done <- server.ServeTLS(listener) }()
	t.Cleanup(func() {
		_ = listener.Close()
		if err := <-done; !errors.Is(err, net.ErrClosed) {
			t.Errorf("registrar listener: %v", err)
		}
		_ = ua.Close()
	})

	inst := newSIPTLSManagedInstance(t, SipInstanceConfig{
		PBXHost: "localhost", PBXPort: strconv.Itoa(listener.Addr().(*net.TCPAddr).Port),
		PBXTransport: "TLS", TLSCertFile: certFile, TLSKeyFile: keyFile, TLSCAFile: certFile,
	}, nil)
	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	connections := new(ports.TLSConnections)
	ctx = ports.WithTLSConnections(ctx, connections)
	tx, err := newManagedRegisterTransaction(ctx, inst, recipient, opts)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Close() })
	if err := tx.Register(ctx); err != nil {
		t.Fatalf("register over TLS: %v", err)
	}
	req := <-requests
	if req.Transport() != "TLS" || !req.Recipient.IsEncrypted() {
		t.Fatalf("expected secure REGISTER, got %s over %s", req.StartLine(), req.Transport())
	}
	contact := req.Contact()
	if contact == nil || !contact.Address.IsEncrypted() || contact.Address.Port != inst.Port {
		t.Fatalf("REGISTER must advertise its TLS listener, got %v", contact)
	}
	for _, tc := range []struct {
		closeStream bool
		want        int
	}{{false, 0}, {true, 1}} {
		if tc.closeStream {
			if err := inst.SIPUA.TransportLayer().Pool("tls").Clear(); err != nil {
				t.Fatal(err)
			}
		}
		if err := tx.Qualify(ctx); err != nil {
			t.Fatal(err)
		}
		refresh := <-requests
		if (refresh.Source() != req.Source()) != tc.closeStream || refresh.Transport() != "TLS" {
			t.Fatalf("unexpected TLS source for refresh: old=%s, new=%s", req.Source(), refresh.Source())
		}
		if got, measured := connections.Reconnects(); !measured || got != tc.want {
			t.Fatalf("TLS recovery count=%d, measured=%v, want %d", got, measured, tc.want)
		}
	}
	if err := inst.SIPUA.TransportLayer().Pool("tls").Clear(); err != nil {
		t.Fatal(err)
	}
	if err := tx.Unregister(ctx); err != nil {
		t.Fatalf("unregister over TLS: %v", err)
	}
	removed := <-requests
	if got, _ := connections.Reconnects(); got != 1 {
		t.Fatalf("unregister counted as a recovery: %d", got)
	}
	if got := removed.Contact(); got == nil || got.Address.String() != contact.Address.String() ||
		got.Params.GetOr("expires", "") != "0" || removed.Transport() != "TLS" {
		t.Fatalf("unregister must expire only the original TLS Contact, got %v over %s", got, removed.Transport())
	}
}

func newSIPTLSManagedInstance(t *testing.T, config SipInstanceConfig, serveContext context.Context) *ManagedInstance {
	t.Helper()
	const id = "endpoint"
	im := NewInstanceManager()
	t.Cleanup(func() {
		if err := im.Cleanup(); err != nil {
			t.Errorf("cleanup SIP endpoint: %v", err)
		}
	})
	config.ID, config.DN = id, "100"
	if err := im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{id: {Config: config}}}); err != nil {
		t.Fatalf("create SIP TLS endpoint: %v", err)
	}
	if serveContext != nil {
		if err := im.StartServing(serveContext); err != nil {
			t.Fatalf("start SIP TLS listener: %v", err)
		}
	}
	inst, err := im.GetInstance(id)
	if err != nil {
		t.Fatal(err)
	}
	return inst
}

func newSIPTLSFixture(t *testing.T) (certFile, keyFile string) {
	return writeSIPTLSFixture(t, []net.IP{net.IPv4(127, 0, 0, 1)})
}

func writeSIPTLSFixture(t *testing.T, addresses []net.IP) (certFile, keyFile string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	cert := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "SIP loopback fixture"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IsCA:         true, BasicConstraintsValid: true,
		DNSNames:    []string{"localhost"},
		IPAddresses: addresses,
	}
	der, err := x509.CreateCertificate(rand.Reader, cert, cert, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	certFile, keyFile = filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem")
	if err := os.WriteFile(certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyFile, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER}), 0o600); err != nil {
		t.Fatal(err)
	}
	return certFile, keyFile
}
