package diago

import (
	"context"
	"crypto/tls"
	"net"
	"net/netip"
	"strings"
	"time"
)

type PBXCertificateResult struct {
	Status               string `json:"status"`
	CertificateExpiresAt int64  `json:"certificateExpiresAt,omitempty"`
	CheckedAt            int64  `json:"checkedAt"`
}

func CheckPBXCertificate(ctx context.Context, profile PBXProbeProfile) PBXCertificateResult {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	result := PBXCertificateResult{Status: "invalid", CheckedAt: time.Now().UnixMilli()}
	host := strings.Trim(strings.TrimSpace(profile.Host), "[]")
	transport := strings.ToLower(strings.TrimSpace(profile.Transport))
	config := SipInstanceConfig{
		PBXHost: host, PBXTransport: transport, TLSServerName: strings.TrimSpace(profile.TLSServerName),
		TLSCAFile: strings.TrimSpace(profile.TLSCAFile), TLSCertFile: strings.TrimSpace(profile.TLSCertFile), TLSKeyFile: strings.TrimSpace(profile.TLSKeyFile),
	}
	if !secureSIPTransport(transport) || !validPBXHost(host) || !validPBXHost(sipTLSServerName(config)) || profile.Port < 1 || profile.Port > 65535 || (config.TLSCertFile == "") != (config.TLSKeyFile == "") {
		return result
	}
	var bind netip.Addr
	if value := strings.TrimSpace(profile.NATBindIP); value != "" {
		var err error
		bind, err = netip.ParseAddr(value)
		if err != nil || !validPBXIP(bind) {
			return result
		}
		bind = bind.Unmap()
	}
	secure, err := probeTLSConfig(config)
	if err != nil {
		result.Status = "tls"
		return result
	}
	remote, err := resolvePBXHost(ctx, host, bind)
	if err != nil || !remote.IsValid() {
		result.Status = probeFailure(ctx, err, "dns")
		return result
	}
	dialer := net.Dialer{}
	if bind.IsValid() {
		dialer.LocalAddr = &net.TCPAddr{IP: bind.AsSlice()}
	}
	conn, err := dialer.DialContext(ctx, "tcp", netip.AddrPortFrom(remote, uint16(profile.Port)).String())
	if err != nil {
		result.Status = probeFailure(ctx, err, "network")
		return result
	}
	defer conn.Close()
	stream := tls.Client(conn, secure)
	defer stream.Close()
	if err := stream.HandshakeContext(ctx); err != nil {
		result.Status = probeFailure(ctx, err, "tls")
		return result
	}
	state := stream.ConnectionState()
	if len(state.VerifiedChains) == 0 || len(state.PeerCertificates) == 0 {
		result.Status = "tls"
		return result
	}
	result.Status = "verified"
	result.CertificateExpiresAt = state.PeerCertificates[0].NotAfter.UnixMilli()
	result.CheckedAt = time.Now().UnixMilli()
	return result
}
