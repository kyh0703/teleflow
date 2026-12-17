package diago

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/netip"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

type sipNATEchoResult struct {
	Transport        string                     `json:"transport"`
	ClientIP         string                     `json:"clientIp"`
	PBXIP            string                     `json:"pbxIp"`
	AdvertisedSIP    string                     `json:"advertisedSip,omitempty"`
	AdvertisedRTP    string                     `json:"advertisedRtpIp"`
	RegisterMapped   string                     `json:"registerMapped,omitempty"`
	LocalRTPPort     int                        `json:"localRtpPort"`
	RemoteRTPPort    int                        `json:"remoteRtpPort"`
	EchoFrames       int                        `json:"echoFrames"`
	WarmupEchoFrames int                        `json:"warmupEchoFrames"`
	SRTP             bool                       `json:"srtp"`
	Rebind           *sipNATRebindResult        `json:"rebind,omitempty"`
	TLSDisconnect    *sipNATTLSDisconnectResult `json:"tlsDisconnect,omitempty"`
}

type sipNATTLSDisconnectResult struct {
	ActiveEchoFrames      int  `json:"activeEchoFrames"`
	ActiveDialogReleased  bool `json:"activeDialogReleased"`
	RegisterRefreshed     bool `json:"registerRefreshed"`
	NewIncomingEchoFrames int  `json:"newIncomingEchoFrames"`
	NewIncomingReleased   bool `json:"newIncomingReleased"`
}

func TestAsteriskEchoAcrossLinuxNAT(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_LINUX_NAT") != "1" {
		t.Skip("run with task test:sip:nat")
	}
	runAsteriskEchoAcrossLinuxNAT(t, false)
}

func TestAsteriskEchoRebindAcrossLinuxNAT(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_LINUX_NAT") != "1" {
		t.Skip("run with task test:sip:nat:rebind")
	}
	runAsteriskEchoAcrossLinuxNAT(t, true)
}

func runAsteriskEchoAcrossLinuxNAT(t *testing.T, rebind bool) {
	t.Helper()
	client := sipNATPrivateAddr(t, "TELEFLOW_NAT_CLIENT_IP")
	pbx := sipNATPrivateAddr(t, "TELEFLOW_NAT_PBX_IP")
	wan := sipNATPrivateAddr(t, "TELEFLOW_NAT_WAN_IP")
	if client == pbx || client == wan || pbx == wan {
		t.Fatal("client, PBX and WAN SNAT addresses must be distinct")
	}
	for _, tc := range []struct {
		transport, dn, pbxPort string
		localPort              int
	}{
		{"udp", "1000", "5060", 15060},
		{"tls", "9900", "5061", 15061},
	} {
		t.Run(tc.transport, func(t *testing.T) {
			const caller = "caller"
			secure := tc.transport == "tls"
			config := SipInstanceConfig{
				ID: caller, DN: tc.dn, Register: true, Codecs: []string{"PCMU"},
				PBXHost: pbx.String(), PBXPort: tc.pbxPort, PBXTransport: tc.transport,
				UseCustomLocalEndpoint: true, LocalIP: client.String(), LocalPort: tc.localPort,
				NATBindIP: client.String(), NATMediaIP: wan.String(), NATSymmetricRTP: true,
			}
			if secure {
				config.TLSCertFile, config.TLSKeyFile = newSIPTLSFixture(t)
				config.TLSCAFile, config.TLSServerName = "/tmp/echo-tls/cert.pem", "localhost"
				config.SRTP = true
			}
			timeout := 7 * time.Second
			if rebind {
				timeout = 12 * time.Second
				if os.Getenv("TELEFLOW_TEST_NAT_REBIND_LOCK") == "1" {
					timeout = 20 * time.Second
				}
			}
			ctx, cancel := context.WithTimeout(ports.WithNATChecks(t.Context()), timeout)
			defer cancel()
			engine, events := NewEngine(nil), &TestEventEmitter{}
			engine.SetContext(ctx)
			engine.SetEventEmitter(events)
			ex := NewExecutor(engine, engine.im)
			defer func() {
				ex.sessions.CloseAll()
				if err := engine.im.Cleanup(); err != nil {
					t.Errorf("unregister and close NAT caller: %v", err)
				}
			}()
			if err := engine.im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{caller: {Config: config}}}); err != nil {
				t.Fatal(err)
			}
			if err := engine.im.StartServing(ctx); err != nil {
				t.Fatal(err)
			}
			if _, err := engine.im.StartRegistration(ctx, caller, false); err != nil {
				t.Fatalf("REGISTER through NAT: %v", err)
			}
			res := sipNATEchoResult{
				Transport: tc.transport, ClientIP: client.String(), PBXIP: pbx.String(),
				AdvertisedRTP: wan.String(), SRTP: secure,
			}
			if !secure {
				mapped := netip.AddrPortFrom(wan, 25060)
				requireNATMappedUDPRegister(t, events, mapped)
				res.RegisterMapped = mapped.String()
			}
			if err := ex.executeMakeCall(ctx, caller, &GraphNode{Number: "600"}); err != nil {
				t.Fatalf("INVITE through NAT: %v", err)
			}
			if err := ex.executeConnected(ctx, caller, &GraphNode{}, 2*time.Second); err != nil {
				t.Fatalf("waiting for INVITE/200/ACK through NAT: %v", err)
			}
			requireNATMediaOffer(t, events, wan)
			m := ex.sessions.dialogMedia(caller, callIDOrDefault(&GraphNode{}))
			if m == nil {
				t.Fatal("no negotiated media after ACK")
			}
			session := m.RTPSession().Sess
			if !session.Laddr.IP.Equal(net.IP(client.AsSlice())) || !session.Raddr.IP.Equal(net.IP(pbx.AsSlice())) || session.Raddr.Port < 10000 || session.Raddr.Port > 10099 {
				t.Fatalf("RTP sockets don't belong to the isolated endpoints: local=%s remote=%s", &session.Laddr, &session.Raddr)
			}
			res.LocalRTPPort, res.RemoteRTPPort = session.Laddr.Port, session.Raddr.Port
			res.WarmupEchoFrames = warmUpNATAsteriskEcho(t, ctx, m)
			path, want := writeAsteriskEchoSignal(t, 310)
			res.EchoFrames = measureAsteriskEcho(t, ctx, m, path, want, secure)
			from, ok := session.ReadRTPFromAddr.(*net.UDPAddr)
			if !ok || !from.IP.Equal(session.Raddr.IP) || from.Port != session.Raddr.Port {
				t.Fatalf("echo did not return from the PBX RTP endpoint: got %v, want %s", session.ReadRTPFromAddr, &session.Raddr)
			}
			if rebind {
				result := probeAsteriskNATRebind(t, ctx, ex, events, m, "caller", tc.transport)
				res.Rebind = &result
			}
			releaseAsteriskEcho(t, ctx, ex, events, secure)
			encoded, err := json.Marshal(res)
			if err != nil {
				t.Fatal(err)
			}
			fmt.Printf("SIP_NAT_RESULT %s\n", encoded)
		})
	}
}

func warmUpNATAsteriskEcho(t *testing.T, ctx context.Context, m *diago.DialogMedia) int {
	t.Helper()
	const frames = 10
	path, _ := writeAsteriskEchoSignalFrames(t, 710, frames)
	if _, err := playAudioFile(ctx, m, path); err != nil {
		t.Fatalf("sending initial NAT RTP probe: %v", err)
	}
	session := m.RTPSession()
	if err := session.Sess.StopRTP(1, 100*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, media.RTPBufSize)
	var packet rtp.Packet
	received := 0
	for {
		n, err := session.ReadRTP(buf, &packet)
		if timeout, ok := err.(net.Error); ok && timeout.Timeout() {
			break
		}
		if err != nil {
			t.Fatalf("reading RTP during initial NAT mapping: %v", err)
		}
		if n > 0 && packet.PayloadType == 0 && len(packet.Payload) > 0 {
			received++
		}
	}
	if received == 0 || received > frames {
		t.Fatalf("NAT RTP warm-up returned %d frames for %d sent", received, frames)
	}
	t.Logf("NAT RTP warm-up returned %d/%d frames before the independent echo check", received, frames)
	return received
}

func sipNATPrivateAddr(t *testing.T, name string) netip.Addr {
	t.Helper()
	addr, err := netip.ParseAddr(os.Getenv(name))
	if err != nil || !addr.Is4() || !addr.IsPrivate() {
		t.Fatalf("%s must be an isolated private IPv4 address", name)
	}
	return addr
}

func requireNATMappedUDPRegister(t *testing.T, events *TestEventEmitter, want netip.AddrPort) {
	t.Helper()
	for _, event := range events.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Data["source"] != "sip" || msg["method"] != "REGISTER" || msg["direction"] != "received" || msg["responseCode"] != 200 {
			continue
		}
		if trace, ok := msg["natRegister"].(ports.NATRegisterTrace); ok && trace.Mapped == want.String() {
			return
		}
	}
	t.Fatalf("REGISTER response did not report mapped source %s", want)
}

func requireNATMediaOffer(t *testing.T, events *TestEventEmitter, wan netip.Addr) {
	t.Helper()
	for _, event := range events.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Data["source"] != "sip" || msg["method"] != "INVITE" || msg["direction"] != "sent" || msg["messageType"] != "request" {
			continue
		}
		raw, _ := msg["raw"].(string)
		if strings.Contains(raw, "\r\nc=IN IP4 "+wan.String()+"\r\n") {
			return
		}
	}
	t.Fatalf("initial INVITE did not advertise the NAT WAN media address %s", wan)
}
