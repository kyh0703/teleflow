package binding

import (
	"errors"
	"net"
	"os"
	"testing"
	"time"

	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/app/entitlement"
	"teleflow/internal/version"
)

func TestCheckPbxConnectionDeniesUnlicensedNetworkAccess(t *testing.T) {
	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Cleanup(func() { version.LicensePublicKey, version.ReleaseDate = key, date })
	version.LicensePublicKey, version.ReleaseDate = "", "2026-01-01"
	listener, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	engine := EngineBinding{ctx: t.Context()}
	profile := diago.PBXProbeProfile{Host: "127.0.0.1", Port: listener.LocalAddr().(*net.UDPAddr).Port, Transport: "UDP"}
	result, err := engine.CheckPbxConnection(profile)
	if err != nil || result.Status != "license" || result.Code != 0 {
		t.Fatalf("unlicensed probe = %+v, %v", result, err)
	}
	device := NewEngineBinding(nil)
	device.ctx = t.Context()
	request := diago.DeviceRequest{Profile: profile, DeviceID: "gw01", AuthID: "trunk", Password: "secret", Interval: 300}
	if err := device.StartDeviceRegistration("hq", request); !errors.Is(err, entitlement.ErrProLicenseRequired) {
		t.Fatalf("unlicensed device registration: %v", err)
	}
	if len(device.DeviceRegistrations()) != 0 {
		t.Fatal("license denial created a registration")
	}
	if err := listener.SetReadDeadline(time.Now().Add(25 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := listener.ReadFromUDP(make([]byte, 1)); !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("expected no SIP traffic on denial; read error = %v", err)
	}
}
