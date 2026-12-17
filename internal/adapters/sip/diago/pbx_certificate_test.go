package diago

import (
	"crypto/tls"
	"crypto/x509"
	"net"
	"testing"
)

func TestCheckPBXCertificateUsesVerifiedPeerExpiry(t *testing.T) {
	certFile, keyFile := newSIPTLSFixture(t)
	identity, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := x509.ParseCertificate(identity.Certificate[0])
	if err != nil {
		t.Fatal(err)
	}
	listener, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{identity}, MinVersion: tls.VersionTLS12})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			conn.(*tls.Conn).HandshakeContext(t.Context())
			conn.Close()
		}
	}()
	t.Cleanup(func() { listener.Close(); <-done })
	for _, transport := range []string{"TLS", "WSS"} {
		profile := PBXProbeProfile{Host: "127.0.0.1", Port: listener.Addr().(*net.TCPAddr).Port, Transport: transport, TLSCAFile: certFile}
		result := CheckPBXCertificate(t.Context(), profile)
		if result.Status != "verified" || result.CertificateExpiresAt != leaf.NotAfter.UnixMilli() || result.CheckedAt <= 0 {
			t.Fatalf("verified certificate observation = %+v", result)
		}
		profile.TLSCAFile = ""
		if result := CheckPBXCertificate(t.Context(), profile); result.Status != "tls" || result.CertificateExpiresAt != 0 {
			t.Fatalf("untrusted certificate must not appear verified: %+v", result)
		}
		profile.TLSCAFile, profile.TLSServerName = certFile, "wrong.invalid"
		if result := CheckPBXCertificate(t.Context(), profile); result.Status != "tls" || result.CertificateExpiresAt != 0 {
			t.Fatalf("wrong host must not appear verified: %+v", result)
		}
	}
}

func TestCheckPBXCertificateRejectsInsecureTransport(t *testing.T) {
	result := CheckPBXCertificate(t.Context(), PBXProbeProfile{Host: "127.0.0.1", Port: 5060, Transport: "UDP"})
	if result.Status != "invalid" || result.CertificateExpiresAt != 0 {
		t.Fatalf("insecure certificate check = %+v", result)
	}
}
