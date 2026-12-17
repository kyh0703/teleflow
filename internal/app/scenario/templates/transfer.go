package templates

import (
	"fmt"
	"path/filepath"
	"strings"

	"teleflow/internal/core/execution/domain"
)

func buildLocalTransfer(request Request, transferorPort int) (flowGraph, error) {
	targetPort := request.TransferTargetPort
	if !request.localPeers && (transferorPort < 1 || transferorPort > 65535 || targetPort < 1 || targetPort > 65535 || targetPort == transferorPort) {
		return flowGraph{}, fmt.Errorf("local transfer requires two different loopback SIP ports")
	}
	file, err := localTestAudioFile(request.AudioPath)
	if err != nil {
		return flowGraph{}, err
	}
	request.PBXHost, request.PBXPort, request.Transport = loopbackHost, transferorPort, "udp"
	peer := endpoint("peer", "trunk", "Caller A · 100", "#3b82f6", request)
	peer.Data["ani"] = "100"
	peer.Data["codecs"] = []string{"PCMU"}
	request.PBXPort = targetPort
	transferor := endpoint("transferor", "trunk", "Agent B · 200", "#8b5cf6", request)
	target := endpoint("target", "trunk", "Agent C · 300", "#14b8a6", request)
	configureLocalEndpoint(peer, request.localPeers, transferor.ID, 0)
	configureLocalEndpoint(transferor, request.localPeers, target.ID, transferorPort)
	configureLocalEndpoint(target, request.localPeers, "", targetPort)
	transferor.Data["codecs"] = []string{"PCMU"}
	target.Data["codecs"] = []string{"PCMU"}
	var graph flowGraph
	graph.addChain(0, peer,
		command("dial-agent", domain.SIPCommandMakeCall, "Dial Agent B", map[string]any{"number": "200"}),
		event("caller-connected", domain.SIPEventConnected, "Caller connected to Agent B", 5000, nil),
		event("caller-transferred", domain.SIPEventTransferred, "Caller connected to Agent C", 8000, nil),
		measuredLocalAudio("caller-audio", file),
		event("caller-wait", domain.SIPEventTimeout, "Allow both recordings to finish", 400, nil),
		command("caller-release", domain.SIPCommandRelease, "Caller releases transferred call", nil),
	)
	graph.addChain(260, transferor,
		event("agent-incoming", domain.SIPEventIncoming, "Agent B receives initial call", 5000, nil),
		command("agent-answer", domain.SIPCommandAnswer, "Agent B answers", nil),
		event("agent-wait", domain.SIPEventTimeout, "Wait for the caller to enter transfer step", 350, nil),
		command("agent-transfer", domain.SIPCommandBlindTransfer, "Blind transfer to Agent C", map[string]any{"number": "300"}),
	)
	graph.addChain(520, target,
		event("target-incoming", domain.SIPEventIncoming, "Agent C receives transferred call", 8000, nil),
		command("target-answer", domain.SIPCommandAnswer, "Agent C answers", nil),
		measuredLocalAudio("target-audio", file),
		event("target-disconnected", domain.SIPEventDisconnected, "Agent C sees caller hang up", 5000, nil),
	)
	return graph, nil
}

func localTestAudioFile(path string) (string, error) {
	path = strings.TrimSpace(path)
	switch strings.ToLower(filepath.Ext(path)) {
	case ".mp3", ".wav", ".pcm":
		return path, nil
	default:
		return "", fmt.Errorf("an MP3, WAV or PCM test audio file is required")
	}
}

func measuredLocalAudio(id, file string) flowNode {
	return command(id, domain.SIPCommandPlayAudio, "Play audio and measure inbound RTP", map[string]any{"filePath": file, "measureRtp": true})
}
