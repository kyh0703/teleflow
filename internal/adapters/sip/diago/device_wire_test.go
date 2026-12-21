package diago

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/gobwas/ws"
	"github.com/icholy/digest"
)

func receiveDeviceRegister(t *testing.T, pbx *net.UDPConn) *sip.Request {
	t.Helper()
	if err := pbx.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var buf [2048]byte
	n, peer, err := pbx.ReadFromUDP(buf[:])
	if err != nil {
		t.Fatal(err)
	}
	msg, err := sipWireParser.ParseSIP(buf[:n])
	if err != nil {
		t.Fatal(err)
	}
	req, ok := msg.(*sip.Request)
	if !ok || req.Method != sip.REGISTER || req.Contact() == nil {
		t.Fatal("expected REGISTER with Contact")
	}
	req.SetSource(peer.String())
	return req
}

func respondDeviceRegister(t *testing.T, pbx *net.UDPConn, req *sip.Request, code int, headers ...sip.Header) {
	t.Helper()
	addr, err := net.ResolveUDPAddr("udp", req.Source())
	if err != nil {
		t.Fatal(err)
	}
	res := sip.NewResponseFromRequest(req, code, "untrusted-reason", nil)
	for _, header := range headers {
		res.AppendHeader(header)
	}
	if _, err := pbx.WriteToUDP([]byte(res.String()), addr); err != nil {
		t.Fatal(err)
	}
}

func awaitDevicePhase(t *testing.T, registry *DeviceRegistry, id, phase string) DeviceStatus {
	t.Helper()
	deadline := time.NewTimer(2 * time.Second)
	defer deadline.Stop()
	poll := time.NewTicker(time.Millisecond)
	defer poll.Stop()
	for {
		status := registry.Snapshot()[id]
		if status.Phase == phase {
			return status
		}
		select {
		case <-poll.C:
		case <-deadline.C:
			t.Fatalf("expected %s, got %+v", phase, status)
		}
	}
}

func TestDeviceRegistryDigestRefreshAndStop(t *testing.T) {
	pbx, profile := probePacketConn(t)
	var registry DeviceRegistry
	t.Cleanup(registry.Close)
	request := DeviceRequest{Profile: profile, DeviceID: "trunk-10", AuthID: "private-user", Password: "private-pass", Interval: 300, NATSIPIP: "203.0.113.12", NATSIPPort: "6000"}
	if err := registry.Start(t.Context(), "pbx", request); err != nil {
		t.Fatal(err)
	}
	first := receiveDeviceRegister(t, pbx)
	if first.To().Address.User != "trunk-10" || first.Contact().Address.String() != "sip:trunk-10@203.0.113.12:6000" || first.Via().Port != 6000 || headerValue(first.GetHeader("Expires")) != "300" {
		t.Fatalf("wrong REGISTER identity %s / %s / %s", first.To(), first.Contact(), first.Via())
	}
	respondDeviceRegister(t, pbx, first, 401, sip.NewHeader("WWW-Authenticate", `Digest realm="pbx",nonce="private-nonce",algorithm=MD5`))
	auth := receiveDeviceRegister(t, pbx)
	credentials, err := digest.ParseCredentials(headerValue(auth.GetHeader("Authorization")))
	if err != nil || credentials.Username != request.AuthID || credentials.Realm != "pbx" || credentials.Nonce != "private-nonce" || first.CallID().Value() != auth.CallID().Value() || auth.CSeq().SeqNo <= first.CSeq().SeqNo {
		t.Fatal("invalid digest retry")
	}
	contact := auth.Contact().Clone()
	contact.Params.Add("expires", "1")
	respondDeviceRegister(t, pbx, auth, 200, contact, sip.NewHeader("Expires", "300"), sip.NewHeader("Authentication-Info", "private-response"))
	registered := awaitDevicePhase(t, &registry, "pbx", "registered")
	if registered.Code != 200 || registered.Error != "" || len(registered.Logs) != 4 || registered.Interval != 1 {
		t.Fatalf("unexpected registration %+v", registered)
	}
	for i, entry := range registered.Logs {
		if _, err := time.Parse(time.RFC3339, entry.Time); err != nil || entry.Direction != []string{"TX", "RX", "TX", "RX"}[i] || entry.Code != []int{0, 401, 0, 200}[i] || !strings.Contains(entry.Message, "REGISTER") {
			t.Fatalf("bad REGISTER entry %+v", entry)
		}
	}
	registered.Logs[0].Message = "private-overwrite"
	refresh := receiveDeviceRegister(t, pbx)
	if refresh.CallID().Value() != first.CallID().Value() || refresh.CSeq().SeqNo <= auth.CSeq().SeqNo || refresh.Source() != first.Source() || headerValue(refresh.GetHeader("Expires")) != "300" {
		t.Fatal("refresh lost the original binding")
	}
	stopped := make(chan error, 1)
	go func() { stopped <- registry.Stop("pbx") }()
	last := receiveDeviceRegister(t, pbx)
	if last.CallID().Value() != first.CallID().Value() || last.CSeq().SeqNo <= refresh.CSeq().SeqNo || last.Contact().Address.String() != first.Contact().Address.String() || headerValue(last.GetHeader("Expires")) != "0" || last.Contact().Params.GetOr("expires", "") != "0" {
		t.Fatal("stop did not remove the specific Contact")
	}
	respondDeviceRegister(t, pbx, last, 200)
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
	status := registry.Snapshot()["pbx"]
	wire, err := json.Marshal(status)
	if err != nil || status.Phase != "stopped" || status.Code != 200 || status.Error != "" || !strings.Contains(string(wire), "Expires: 0") || strings.Contains(string(wire), "private-") || strings.Contains(string(wire), "untrusted-reason") || strings.Contains(string(wire), credentials.Response) {
		t.Fatal("unsafe or incomplete registration history")
	}
}

func TestDeviceRegistryIndependentPBXsAndClose(t *testing.T) {
	pbx, profile := probePacketConn(t)
	var registry DeviceRegistry
	t.Cleanup(registry.Close)
	request := DeviceRequest{Profile: profile, DeviceID: "4200", Interval: 60}
	if err := registry.Start(t.Context(), "a", request); err != nil {
		t.Fatal(err)
	}
	first := receiveDeviceRegister(t, pbx)
	if err := registry.Start(t.Context(), "a", request); err == nil || err.Error() != "active" {
		t.Fatalf("duplicate start: %v", err)
	}
	if err := registry.Start(t.Context(), "b", request); err != nil {
		t.Fatal(err)
	}
	second := receiveDeviceRegister(t, pbx)
	if first.Source() == second.Source() || first.Contact().Address.Port == second.Contact().Address.Port || first.CallID().Value() == second.CallID().Value() {
		t.Fatal("shared binding across PBX profiles")
	}
	respondDeviceRegister(t, pbx, second, 403)
	failed := awaitDevicePhase(t, &registry, "b", "failed")
	if failed.Error != "rejected" || failed.Code != 403 || registry.Snapshot()["a"].Phase != "registering" {
		t.Fatalf("unexpected rejection state %+v", registry.Snapshot())
	}
	respondDeviceRegister(t, pbx, first, 200)
	awaitDevicePhase(t, &registry, "a", "registered")
	if err := registry.Start(t.Context(), "b", request); err != nil {
		t.Fatal(err)
	}
	_ = receiveDeviceRegister(t, pbx)
	done := make(chan struct{})
	go func() {
		registry.Close()
		close(done)
	}()
	last := receiveDeviceRegister(t, pbx)
	if last.CallID().Value() != first.CallID().Value() || headerValue(last.GetHeader("Expires")) != "0" {
		t.Fatal("wrong binding removed on shutdown")
	}
	respondDeviceRegister(t, pbx, last, 200)
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("shutdown left a registration running")
	}
	if err := registry.Start(t.Context(), "c", request); err == nil || err.Error() != "canceled" {
		t.Fatalf("closed registry started a session: %v", err)
	}
}

func TestDeviceRegistryWSSRefreshRejection(t *testing.T) {
	certFile, keyFile := newSIPTLSFixture(t)
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	deadline := time.Now().Add(4 * time.Second)
	if err := listener.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	profile := PBXProbeProfile{Host: "127.0.0.1", Port: listener.Addr().(*net.TCPAddr).Port, Transport: "WSS", TLSCAFile: certFile, WSPath: "/pbx/sip"}
	var registry DeviceRegistry
	t.Cleanup(registry.Close)
	if err := registry.Start(t.Context(), "pbx", DeviceRequest{Profile: profile, DeviceID: "4200", Interval: 90}); err != nil {
		t.Fatal(err)
	}
	raw, err := listener.Accept()
	if err != nil {
		t.Fatalf("%v: %+v", err, registry.Snapshot())
	}
	defer raw.Close()
	if err := raw.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	conn := tls.Server(raw, &tls.Config{Certificates: []tls.Certificate{cert}})
	upgrader := ws.Upgrader{Protocol: func(v []byte) bool { return string(v) == "sip" }, OnRequest: func(path []byte) error {
		if string(path) != "/pbx/sip" {
			t.Fatalf("wrong path %s", path)
		}
		return nil
	}}
	if hs, err := upgrader.Upgrade(conn); err != nil || hs.Protocol != "sip" {
		t.Fatalf("upgrade: %v %s", err, hs.Protocol)
	}
	peer := wsWirePeer{t: t, conn: conn, transport: "WSS"}
	first := peer.receive(sip.REGISTER, 0).(*sip.Request)
	ok := sip.NewResponseFromRequest(first, 200, "OK", nil)
	ok.AppendHeader(sip.NewHeader("Expires", "1"))
	peer.send(ok.String())
	refresh := peer.receive(sip.REGISTER, 0).(*sip.Request)
	peer.send(sip.NewResponseFromRequest(refresh, 403, "Forbidden", nil).String())
	last := peer.receive(sip.REGISTER, 0).(*sip.Request)
	if last.CallID().Value() != first.CallID().Value() || headerValue(last.GetHeader("Expires")) != "0" {
		t.Fatal("failed refresh did not release its binding")
	}
	peer.send(sip.NewResponseFromRequest(last, 200, "OK", nil).String())
	status := awaitDevicePhase(t, &registry, "pbx", "failed")
	if status.Code != 403 || status.Error != "refresh" || len(status.Logs) != 6 {
		t.Fatalf("cleanup masked failed refresh: %+v", status)
	}
}

func TestDeviceRegistryRejectsMismatchedResponse(t *testing.T) {
	pbx, profile := probePacketConn(t)
	var registry DeviceRegistry
	t.Cleanup(registry.Close)
	request := DeviceRequest{Profile: profile, DeviceID: "4200", Interval: 60}
	if err := registry.Start(t.Context(), "pbx", request); err != nil {
		t.Fatal(err)
	}
	first := receiveDeviceRegister(t, pbx)
	*first.CallID() = "unrelated"
	respondDeviceRegister(t, pbx, first, 200)
	status := awaitDevicePhase(t, &registry, "pbx", "failed")
	if status.Error != "network" || status.Code != 0 {
		t.Fatalf("accepted another transaction's response: %+v", status)
	}
}

func TestDeviceRegistryReportsUnregisterRejection(t *testing.T) {
	pbx, profile := probePacketConn(t)
	var registry DeviceRegistry
	t.Cleanup(registry.Close)
	request := DeviceRequest{Profile: profile, DeviceID: "4200", Interval: 60}
	if err := registry.Start(t.Context(), "pbx", request); err != nil {
		t.Fatal(err)
	}
	first := receiveDeviceRegister(t, pbx)
	respondDeviceRegister(t, pbx, first, 200)
	awaitDevicePhase(t, &registry, "pbx", "registered")
	stopped := make(chan error, 1)
	go func() { stopped <- registry.Stop("pbx") }()
	last := receiveDeviceRegister(t, pbx)
	respondDeviceRegister(t, pbx, last, 401, sip.NewHeader("WWW-Authenticate", `Digest realm="pbx",nonce="secret",algorithm=MD5`))
	if err := <-stopped; err == nil || err.Error() != "unregister" {
		t.Fatalf("unregister error: %v", err)
	}
	status := registry.Snapshot()["pbx"]
	if status.Phase != "failed" || status.Code != 401 || status.Error != "unregister" || len(status.Logs) != 4 {
		t.Fatalf("unexpected unregister status: %+v", status)
	}
}

func TestDeviceRegistryCancellationAndValidation(t *testing.T) {
	pbx, profile := probePacketConn(t)
	var registry DeviceRegistry
	t.Cleanup(registry.Close)
	for _, invalid := range []DeviceRequest{
		{Profile: profile, DeviceID: "4200\r\nX: value", Interval: 60},
		{Profile: profile, DeviceID: "4200", Interval: -1},
		{Profile: profile, DeviceID: "4200", Interval: 60, AuthID: `bad"username`, Password: "secret"},
		{Profile: profile, DeviceID: "4200", Interval: 60, NATSIPPort: "5060"},
		{Profile: profile, DeviceID: "4200", Interval: 60, NATSIPIP: "127.0.0.1", NATSIPPort: "65536"},
		{Profile: PBXProbeProfile{Host: "user:password@example.org", Transport: "UDP", Port: 5060}, DeviceID: "4200", Interval: 60},
	} {
		if err := registry.Start(t.Context(), "pbx", invalid); err == nil || err.Error() != "invalid" {
			t.Fatalf("unsafe registration accepted or exposed input: %v", err)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	if err := registry.Start(ctx, "pbx", DeviceRequest{Profile: profile, DeviceID: "4200", Interval: 60}); err != nil {
		t.Fatal(err)
	}
	_ = receiveDeviceRegister(t, pbx)
	cancel()
	if got := awaitDevicePhase(t, &registry, "pbx", "stopped"); got.Error != "" || got.Code != 0 {
		t.Fatalf("cancellation was reported as a rejection: %+v", got)
	}
}
