package compiler

import (
	"fmt"
	"net/netip"
	"strings"
)

func applyNATProfile(config *SipInstanceConfig, data map[string]any) error {
	for _, field := range [...]struct {
		name  string
		value *string
	}{
		{"natBindIp", &config.NATBindIP},
		{"natSipIp", &config.NATSIPIP},
		{"natMediaIp", &config.NATMediaIP},
	} {
		if !hasNonEmptyField(data, field.name) {
			continue
		}
		text := strings.TrimSpace(getStringField(data, field.name, ""))
		addr, err := netip.ParseAddr(text)
		ip := addr.Unmap()
		if err != nil || addr.Zone() != "" || (!ip.IsGlobalUnicast() && !ip.IsLoopback()) {
			return fmt.Errorf("%s must be a unicast IPv4 or IPv6 address without a zone", field.name)
		}
		*field.value = ip.String()
	}
	if hasNonEmptyField(data, "natSipPort") {
		port, err := getRequiredIntField(data, "natSipPort")
		if err != nil || port < 1 || port > 65535 {
			return fmt.Errorf("natSipPort must be an integer between 1 and 65535")
		}
		if config.NATSIPIP == "" {
			return fmt.Errorf("natSipIp is required when natSipPort is set")
		}
		config.NATSIPPort = port
	}
	if raw := data["natSymmetricRtp"]; raw != nil {
		enabled, ok := raw.(bool)
		if !ok {
			return fmt.Errorf("natSymmetricRtp must be a boolean")
		}
		config.NATSymmetricRTP = enabled
	}
	return nil
}
