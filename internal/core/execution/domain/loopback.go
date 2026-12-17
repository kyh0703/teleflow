package domain

import (
	"fmt"
	"net"
	"strings"
)

func (graph *ExecutionGraph) LoopbackEndpoints() (map[string]struct{}, error) {
	var endpoints map[string]struct{}
	for sourceID, source := range graph.Instances {
		if source == nil || source.Config.LoopbackPeerID == "" {
			continue
		}
		peerID := source.Config.LoopbackPeerID
		if peerID == sourceID {
			return nil, fmt.Errorf("instance %q loopbackPeerId cannot reference itself", sourceID)
		}
		peer := graph.Instances[peerID]
		if peer == nil {
			return nil, fmt.Errorf("instance %q loopbackPeerId references unknown start endpoint %q", sourceID, peerID)
		}
		if err := validateLoopbackEndpoint(source.Config); err != nil {
			return nil, fmt.Errorf("instance %q loopbackPeerId: %w", sourceID, err)
		}
		if err := validateLoopbackEndpoint(peer.Config); err != nil {
			return nil, fmt.Errorf("instance %q loopbackPeerId: peer %q: %w", sourceID, peerID, err)
		}
		if endpoints == nil {
			endpoints = make(map[string]struct{})
		}
		endpoints[sourceID] = struct{}{}
		endpoints[peerID] = struct{}{}
	}
	if endpoints == nil {
		return nil, nil
	}

	for _, node := range graph.Nodes {
		switch node.Command {
		case string(SIPCommandMakeCall), string(SIPCommandBlindTransfer):
			source := graph.Instances[node.InstanceID]
			if source != nil && source.Config.LoopbackPeerID != "" && strings.TrimSpace(node.Number) == "" {
				return nil, fmt.Errorf("node %q requires a number when its instance uses loopbackPeerId", node.ID)
			}
		}
	}
	return endpoints, nil
}

func (graph *ExecutionGraph) ValidateLocalOnly() error {
	endpoints, err := graph.LoopbackEndpoints()
	if err != nil {
		return err
	}
	for id, chain := range graph.Instances {
		if _, ok := endpoints[id]; !ok {
			return fmt.Errorf("endpoint %q is not linked to an in-scenario loopback peer", id)
		}
		if chain.Pool != nil {
			return fmt.Errorf("endpoint %q uses a call pool instead of a local handset", id)
		}
	}
	for _, node := range graph.Nodes {
		switch SIPCommandType(node.Command) {
		case "":
		case SIPCommandMakeCall, SIPCommandBlindTransfer:
			chain := graph.Instances[node.InstanceID]
			if chain == nil || chain.Config.LoopbackPeerID == "" {
				return fmt.Errorf("step %q does not dial an in-scenario loopback peer", node.ID)
			}
			if strings.ContainsFunc(node.Number, func(r rune) bool {
				return (r < '0' || r > '9') && r != '+' && r != '*' && r != '#'
			}) {
				return fmt.Errorf("step %q requires a local dial string, not a SIP address", node.ID)
			}
		case SIPCommandAnswer, SIPCommandRinging, SIPCommandReject, SIPCommandRelease, SIPCommandCancel,
			SIPCommandPlayAudio, SIPCommandSendDTMF, SIPCommandHold, SIPCommandRetrieve:
		default:
			return fmt.Errorf("step %q uses %q, which is not allowed in starter checks", node.ID, node.Command)
		}
	}
	return nil
}

func validateLoopbackEndpoint(config SipInstanceConfig) error {
	if strings.TrimSpace(config.PBXHost) != "127.0.0.1" {
		return fmt.Errorf("pbxHost must be 127.0.0.1")
	}
	transport := strings.TrimSpace(config.PBXTransport)
	if (transport != "" && !strings.EqualFold(transport, "udp")) || config.SRTP {
		return fmt.Errorf("endpoint must use UDP without SRTP")
	}
	if config.Register || config.RegistrationPolicy != "" || config.SecondaryHost != "" || config.SecondaryPort != 0 {
		return fmt.Errorf("endpoint must not REGISTER")
	}
	if config.NATBindIP != "" || config.NATSIPIP != "" || config.NATSIPPort != 0 || config.NATMediaIP != "" || config.NATSymmetricRTP {
		return fmt.Errorf("endpoint must not use NAT overrides")
	}
	if config.UseCustomLocalEndpoint {
		if host := strings.TrimSpace(config.LocalIP); host != "" && !net.ParseIP(host).IsLoopback() {
			return fmt.Errorf("localIp must be a loopback address")
		}
	}
	return nil
}
