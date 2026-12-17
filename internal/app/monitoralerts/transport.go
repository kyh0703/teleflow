package monitoralerts

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

const deliveryTimeout = 5 * time.Second

var errDestination = errors.New("unavailable webhook destination")

func validEndpoint(provider, raw string) bool {
	if len(raw) > 4096 || strings.ContainsAny(raw, "# \\\r\n\t") {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || strings.HasSuffix(u.Host, ":") || (u.Port() != "" && u.Port() != "443") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	switch provider {
	case "slack":
		return (host == "hooks.slack.com" || host == "hooks.slack-gov.com") && strings.HasPrefix(u.Path, "/services/")
	case "teams":
		return validDomain(host) && (strings.HasSuffix(host, ".logic.azure.com") || strings.HasSuffix(host, ".api.powerplatform.com")) && strings.Contains(u.Path, "/workflows/")
	case "generic":
		if ip, err := netip.ParseAddr(host); err == nil {
			return publicIP(ip)
		}
		return validDomain(host)
	}
	return false
}

func validDomain(host string) bool {
	if len(host) > 253 || !strings.Contains(host, ".") {
		return false
	}
	for _, suffix := range []string{".localhost", ".local", ".localdomain", ".lan", ".internal", ".home", ".arpa"} {
		if strings.HasSuffix(host, suffix) {
			return false
		}
	}
	for label := range strings.SplitSeq(host, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
				return false
			}
		}
	}
	return host[len(host)-1] >= 'a' && host[len(host)-1] <= 'z'
}

var globalIPv6 = netip.MustParsePrefix("2000::/3")

var specialNetworks = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("168.63.129.16/32"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"), netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("3fff::/20"),
}

func publicIP(ip netip.Addr) bool {
	if ip.Zone() != "" {
		return false
	}
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is6() && !globalIPv6.Contains(ip)) {
		return false
	}
	for _, prefix := range specialNetworks {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

type lookupFunc func(context.Context, string, string) ([]netip.Addr, error)
type dialFunc func(context.Context, string, string) (net.Conn, error)

func newTransport(lookup lookupFunc, dial dialFunc) *http.Transport {
	return &http.Transport{
		TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout:    deliveryTimeout,
		MaxResponseHeaderBytes: 16 << 10,
		DisableCompression:     true,
		DisableKeepAlives:      true,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			ctx, cancel := context.WithTimeout(ctx, deliveryTimeout)
			defer cancel()
			host, port, err := net.SplitHostPort(addr)
			if err != nil || port != "443" {
				return nil, errDestination
			}
			ip, err := netip.ParseAddr(host)
			ips := []netip.Addr{ip}
			if err != nil {
				ips, err = lookup(ctx, "ip", host+".")
				if err != nil || len(ips) == 0 {
					return nil, errDestination
				}
			}
			local, err := net.InterfaceAddrs()
			if err != nil {
				return nil, errDestination
			}
			for _, ip := range ips {
				if !publicIP(ip) {
					return nil, errDestination
				}
				for _, addr := range local {
					if netIP, ok := addr.(*net.IPNet); ok && netIP.IP.Equal(ip.AsSlice()) {
						return nil, errDestination
					}
				}
			}
			for _, ip := range ips {
				conn, err := dial(ctx, network, net.JoinHostPort(ip.String(), port))
				if err == nil {
					return conn, nil
				}
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
			}
			return nil, errDestination
		},
	}
}
