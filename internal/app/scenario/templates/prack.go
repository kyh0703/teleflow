package templates

import "teleflow/internal/core/execution/domain"

func buildLocalPRACK(request Request, port int) (flowGraph, error) {
	caller, receiver, err := localTestSIPPair(request, port)
	if err != nil {
		return flowGraph{}, err
	}
	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-receiver", domain.SIPCommandMakeCall, "Dial loopback receiver", map[string]any{"number": "200"}),
		event("caller-connected", domain.SIPEventConnected, "Caller connected", 5000, nil),
		event("caller-wait", domain.SIPEventTimeout, "Keep the call open after PRACK", 250, nil),
		command("caller-release", domain.SIPCommandRelease, "Caller releases the call", nil),
	)
	graph.addChain(260, receiver,
		event("receiver-incoming", domain.SIPEventIncoming, "Receive the loopback call", 5000, nil),
		command("receiver-ringing", domain.SIPCommandRinging, "Ring before answering", nil),
		command("receiver-answer", domain.SIPCommandAnswer, "Receiver answers", nil),
		event("receiver-disconnected", domain.SIPEventDisconnected, "Receiver sees caller hang up", 5000, nil),
	)
	return graph, nil
}
