package sshcapture

import (
	"errors"
	"net/netip"
	"regexp"
	"strings"

	"teleflow/internal/app/livecapture"
)

var (
	hostLabel = regexp.MustCompile(`^\w(?:[\w-]{0,61}\w)?$`)
	userName  = regexp.MustCompile(`^\w[\w.-]{0,63}$`)
	device    = regexp.MustCompile(`^\w[\w.-]{0,14}$`)
)

func (Source) Validate(cfg livecapture.Config) error {
	switch {
	case !validHost(cfg.Host):
		return errors.New("enter a valid SSH host name or IP address")
	case !validPort(cfg.Port):
		return errors.New("SSH port must be between 1 and 65535")
	case !userName.MatchString(cfg.User):
		return errors.New("enter a valid SSH user name")
	case !device.MatchString(cfg.Interface) || strings.Trim(cfg.Interface, "0123456789") == "":
		return errors.New("enter a capture interface name such as any or eth0")
	case !literalIP(cfg.Address):
		return errors.New("capture requires one IPv4 or IPv6 address without a prefix or zone")
	case !validPort(cfg.SIPPort):
		return errors.New("SIP port must be between 1 and 65535")
	case !validPort(cfg.RTPStart) || !validPort(cfg.RTPEnd) || cfg.RTPStart > cfg.RTPEnd:
		return errors.New("enter an ordered RTP port range between 1 and 65535")
	case cfg.SIPPort >= cfg.RTPStart && cfg.SIPPort <= cfg.RTPEnd:
		return errors.New("SIP port must be outside the RTP port range")
	case cfg.Duration < 10 || cfg.Duration > 600:
		return errors.New("capture duration must be between 10 and 600 seconds")
	}
	return nil
}

func validHost(host string) bool {
	if literalIP(host) {
		return true
	}
	host = strings.TrimSuffix(host, ".")
	if len(host) > 253 || strings.Trim(host, "0123456789.") == "" {
		return false
	}
	if strings.Contains(host, ".") && strings.Contains(host, "_") {
		return false
	}
	for label := range strings.SplitSeq(host, ".") {
		if !hostLabel.MatchString(label) {
			return false
		}
	}
	return true
}

func literalIP(value string) bool {
	addr, err := netip.ParseAddr(value)
	return err == nil && addr.Zone() == ""
}

func validPort(port int) bool {
	return port >= 1 && port <= 65535
}
