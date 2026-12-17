package domain

import (
	"errors"
	"net/netip"
	"strings"
)

func ValidateWANIPUpdate(config SipInstanceConfig, value string) (netip.Addr, error) {
	ip, err := netip.ParseAddr(strings.TrimSpace(value))
	if err != nil || ip.Zone() != "" || !ip.Unmap().IsGlobalUnicast() {
		return netip.Addr{}, errors.New("wanIp must be a unicast IP address without a zone")
	}
	ip = ip.Unmap()
	if config.HasRedundantRegistration() {
		return netip.Addr{}, errors.New("WAN IP update cannot change a redundant registration")
	}
	if !config.Register || config.Kind == "trunk" || config.LoopbackPeerID != "" ||
		strings.TrimSpace(config.DN) == "" || strings.TrimSpace(config.PBXHost) == "" {
		return netip.Addr{}, errors.New("WAN IP update requires one registered SIP phone with a configured PBX")
	}
	original, err := netip.ParseAddr(config.NATSIPIP)
	if err != nil {
		return netip.Addr{}, errors.New("WAN IP update requires an existing natSipIp")
	}
	if ip.BitLen() != original.Unmap().BitLen() {
		return netip.Addr{}, errors.New("wanIp must use the same address family as natSipIp")
	}
	return ip, nil
}
