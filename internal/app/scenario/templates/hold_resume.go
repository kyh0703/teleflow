package templates

import "teleflow/internal/core/execution/domain"

func buildLocalHoldResume(request Request, port int) (flowGraph, error) {
	caller, receiver, err := localTestSIPPair(request, port)
	if err != nil {
		return flowGraph{}, err
	}
	file, err := localTestAudioFile(request.AudioPath)
	if err != nil {
		return flowGraph{}, err
	}
	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-receiver", domain.SIPCommandMakeCall, "Dial the receiver", map[string]any{"number": "200"}),
		event("caller-connected", domain.SIPEventConnected, "Caller connected", 5000, nil),
		command("caller-hold", domain.SIPCommandHold, "Place the call on hold", nil),
		event("hold-interval", domain.SIPEventTimeout, "Keep the call on hold", 400, nil),
		command("caller-retrieve", domain.SIPCommandRetrieve, "Resume the call", nil),
		measuredLocalAudio("caller-audio", file),
		event("caller-wait", domain.SIPEventTimeout, "Allow both measurements to finish", 350, nil),
		command("caller-release", domain.SIPCommandRelease, "Caller releases the call", nil),
	)
	graph.addChain(260, receiver,
		event("receiver-incoming", domain.SIPEventIncoming, "Receive the loopback call", 5000, nil),
		command("receiver-answer", domain.SIPCommandAnswer, "Receiver answers", nil),
		event("receiver-held", domain.SIPEventHeld, "Receiver is placed on hold", 5000, nil),
		event("receiver-retrieved", domain.SIPEventRetrieved, "Receiver confirms resume", 5000, nil),
		measuredLocalAudio("receiver-audio", file),
		event("receiver-disconnected", domain.SIPEventDisconnected, "Receiver sees caller hang up", 5000, nil),
	)
	return graph, nil
}
