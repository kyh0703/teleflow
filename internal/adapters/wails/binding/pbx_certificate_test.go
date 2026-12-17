package binding

import (
	"errors"
	"net"
	"os"
	"testing"
	"time"

	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/version"
)

func TestCheckPbxCertificateDeniesUnlicensedNetworkAccess(t *testing.T) {
	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Cleanup(func() { version.LicensePublicKey, version.ReleaseDate = key, date })
	version.LicensePublicKey, version.ReleaseDate = "", "2026-01-01"
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	engine := EngineBinding{ctx: t.Context()}
	result, err := engine.CheckPbxCertificate(diago.PBXProbeProfile{Host: "127.0.0.1", Port: listener.Addr().(*net.TCPAddr).Port, Transport: "TLS"})
	if err != nil || result.Status != "license" || result.CertificateExpiresAt != 0 {
		t.Fatalf("unlicensed certificate check = %+v, %v", result, err)
	}
	if err := listener.SetDeadline(time.Now().Add(25 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if conn, err := listener.Accept(); !errors.Is(err, os.ErrDeadlineExceeded) {
		if conn != nil {
			conn.Close()
		}
		t.Fatalf("unexpected network access after denial: %v", err)
	}
}
