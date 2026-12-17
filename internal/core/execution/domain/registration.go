package domain

import (
	"errors"
	"math"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

var hostLabel = regexp.MustCompile(`^[0-9A-Za-z](?:[0-9A-Za-z-]{0,61}[0-9A-Za-z])?$`)

func ValidPBXHost(host string) bool {
	if addr, err := netip.ParseAddr(host); err == nil {
		return addr.Is4() && (addr.IsGlobalUnicast() || addr.IsLoopback())
	}
	host = strings.TrimSuffix(host, ".")
	if len(host) > 253 || strings.Trim(host, "0123456789.") == "" {
		return false
	}
	for label := range strings.SplitSeq(host, ".") {
		if !hostLabel.MatchString(label) {
			return false
		}
	}
	return true
}

func registrationHost(host string) (string, bool) {
	host = strings.TrimSuffix(host, ".")
	if strings.EqualFold(host, "localhost") {
		return "127.0.0.1", true
	}
	ip, _ := netip.ParseAddr(host)
	return host, ip.IsLoopback()
}

func (c *SipInstanceConfig) HasRedundantRegistration() bool {
	switch c.RegistrationPolicy {
	case "independent", "standby", "dual", "active-active":
		return true
	}
	return false
}

func (c *SipInstanceConfig) NormalizeRegistration() error {
	if c.Kind == "phone" && c.Register {
		if err := c.NormalizePhoneControls(); err != nil {
			return err
		}
	}
	if c.RegistrationPolicy == "" || c.RegistrationPolicy == "single" {
		if c.SecondaryHost != "" || c.SecondaryPort != 0 || c.SecondaryRegisterIntervalSeconds != 0 || c.ManualFailback {
			return errors.New("secondary registration settings require independent, standby, dual or active-active registrationPolicy")
		}
		return nil
	}
	if !c.HasRedundantRegistration() {
		return errors.New("registrationPolicy must be single, independent, standby, dual or active-active")
	}
	if c.RegistrationPolicy == "independent" && c.ManualFailback {
		return errors.New("manualFailback cannot be enabled with independent registration")
	}
	if c.Kind != "phone" || !c.Register || c.LoopbackPeerID != "" || c.WSPeerDN != "" || strings.TrimSpace(c.DN) == "" {
		return errors.New("redundant registration requires a registered phone")
	}
	if !ValidPBXHost(c.PBXHost) || !ValidPBXHost(c.SecondaryHost) {
		return errors.New("pbxHost and secondaryHost must be IPv4 addresses or hostnames without a port or scheme")
	}
	if c.SecondaryPort < 1 || c.SecondaryPort > 65535 {
		return errors.New("secondaryPort must be between 1 and 65535")
	}
	port, err := c.NormalizePBXTransport()
	if err != nil {
		return err
	}
	if c.PBXPort != "" {
		n, err := strconv.ParseUint(c.PBXPort, 10, 16)
		if err != nil || n == 0 {
			return errors.New("pbxPort must be between 1 and 65535")
		}
		port = int(n)
	}
	if c.PBXPort == "" || c.PBXPort[0] == '0' {
		c.PBXPort = strconv.Itoa(port)
	}
	primary, local := registrationHost(c.PBXHost)
	secondary, backupLocal := registrationHost(c.SecondaryHost)
	if strings.EqualFold(primary, secondary) && port == c.SecondaryPort {
		return errors.New("primary and secondary registration endpoints must be distinct")
	}
	bind := c.NATBindIP
	if c.UseCustomLocalEndpoint && strings.TrimSpace(c.LocalIP) != "" {
		bind = strings.TrimSpace(c.LocalIP)
	}
	if local != backupLocal {
		return errors.New("pbxHost and secondaryHost cannot mix loopback and external addresses")
	}
	if bind != "" {
		ip, err := netip.ParseAddr(bind)
		if err != nil || ip.IsLoopback() != local {
			return errors.New("shared registration bind address must match the registrars' loopback scope")
		}
	}
	if c.RegisterIntervalSeconds < 0 || int64(c.RegisterIntervalSeconds) > math.MaxUint32 || c.SecondaryRegisterIntervalSeconds < 0 || int64(c.SecondaryRegisterIntervalSeconds) > math.MaxUint32 {
		return errors.New("registration intervals must be positive 32-bit seconds")
	}
	if c.RegisterIntervalSeconds == 0 {
		c.RegisterIntervalSeconds = 300
	}
	if c.SecondaryRegisterIntervalSeconds == 0 {
		c.SecondaryRegisterIntervalSeconds = c.RegisterIntervalSeconds
	}
	if c.RegisterAuth {
		if c.AuthPassword == "" || strings.ContainsAny(c.AuthID, "\"\\") || strings.ContainsFunc(c.AuthID, unicode.IsControl) || strings.ContainsFunc(c.AuthPassword, unicode.IsControl) {
			return errors.New("redundant registration requires valid shared SIP Digest credentials")
		}
	} else if c.AuthID != "" || c.AuthPassword != "" {
		return errors.New("shared SIP Digest credentials require registerAuth")
	}
	return nil
}

func (c *SipInstanceConfig) NormalizePBXTransport() (defaultPort int, err error) {
	transport := strings.ToLower(strings.TrimSpace(c.PBXTransport))
	switch transport {
	case "", "udp", "tcp":
		defaultPort = 5060
	case "tls":
		defaultPort = 5061
	case "ws", "wss":
		defaultPort = WebSocketPort(transport)
		path, err := NormalizeWebSocketPath(c.WSPath)
		if err != nil {
			return 0, err
		}
		c.WSPath = path
	default:
		return 0, errors.New("transport must be udp, tcp, tls, ws or wss")
	}
	if c.WSPath != "" && !IsWebSocketTransport(transport) {
		return 0, errors.New("wsPath requires ws or wss transport")
	}
	if transport == "tls" || transport == "wss" {
		if strings.TrimSpace(c.TLSCertFile) == "" || strings.TrimSpace(c.TLSKeyFile) == "" {
			return 0, errors.New("secure transport requires tlsCertFile and tlsKeyFile")
		}
		for _, file := range [...]string{c.TLSCertFile, c.TLSKeyFile, c.TLSCAFile} {
			path := strings.TrimSpace(file)
			if strings.ContainsAny(file, "\r\n\x00") || strings.Contains(file, "-----BEGIN ") || strings.Contains(file, "://") ||
				strings.HasSuffix(path, "/") || strings.HasSuffix(path, "\\") {
				return 0, errors.New("secure transport requires local PEM paths")
			}
		}
		if c.TLSServerName != "" && !ValidPBXHost(c.TLSServerName) {
			return 0, errors.New("tlsServerName must be a hostname or IPv4 address")
		}
	} else if c.SRTP || c.TLSCertFile != "" || c.TLSKeyFile != "" || c.TLSCAFile != "" || c.TLSServerName != "" {
		return 0, errors.New("TLS settings and SRTP require tls or wss transport")
	}
	return defaultPort, nil
}
