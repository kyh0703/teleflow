package templates

import "teleflow/internal/core/execution/domain"

var pairedCalls = []builtInPlan{
	{"direct-call", "08. Direct call and hangup", buildDirectCall, []string{
		"CALL TX INVITE -> RX INVITE=200 -> TX ACK -> TX BYE -> RX BYE=200",
		"CALL RX INVITE -> TX INVITE=200 -> RX ACK -> RX BYE -> TX BYE=200",
	}},
	{"ringing", "09. Ringing before answer", buildRingingCall, []string{
		"CALL TX INVITE -> RX INVITE=180 -> RX INVITE=200 -> TX ACK -> RX BYE -> TX BYE=200",
		"CALL RX INVITE -> TX INVITE=180 -> TX INVITE=200 -> RX ACK -> TX BYE -> RX BYE=200",
	}},
}

func buildDirectCall(name, _ string) (Scenario, error) {
	caller, receiver, err := localTestSIPPair(Request{localPeers: true}, 0)
	if err != nil {
		return Scenario{}, err
	}
	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-receiver", domain.SIPCommandMakeCall, "Call 200 · INVITE", map[string]any{"number": "200"}),
		event("caller-connected", domain.SIPEventConnected, "Confirm the answer · ACK", 5000, nil),
		event("caller-wait", domain.SIPEventTimeout, "Stay connected for 250 ms", 250, nil),
		command("caller-release", domain.SIPCommandRelease, "Caller hangs up · BYE", nil),
	)
	graph.addChain(260, receiver,
		event("receiver-incoming", domain.SIPEventIncoming, "Receive the call from 100", 5000, nil),
		command("receiver-answer", domain.SIPCommandAnswer, "Answer immediately · 200 OK", nil),
		event("receiver-disconnected", domain.SIPEventDisconnected, "Wait for BYE from 100", 5000, nil),
	)
	return compileTemplate(name, graph)
}

func buildRingingCall(name, _ string) (Scenario, error) {
	caller, receiver, err := localTestSIPPair(Request{localPeers: true}, 0)
	if err != nil {
		return Scenario{}, err
	}
	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-receiver", domain.SIPCommandMakeCall, "Call 200 · INVITE", map[string]any{"number": "200"}),
		event("caller-connected", domain.SIPEventConnected, "Confirm the answer · ACK", 5000, nil),
		event("caller-disconnected", domain.SIPEventDisconnected, "Wait for BYE from 200", 5000, nil),
	)
	graph.addChain(260, receiver,
		event("receiver-incoming", domain.SIPEventIncoming, "Receive the call from 100", 5000, nil),
		command("receiver-ringing", domain.SIPCommandRinging, "Send 180 Ringing", nil),
		event("receiver-wait", domain.SIPEventTimeout, "Ring for 500 ms", 500, nil),
		command("receiver-answer", domain.SIPCommandAnswer, "Answer · 200 OK", nil),
		event("receiver-connected", domain.SIPEventTimeout, "Stay connected for 250 ms", 250, nil),
		command("receiver-release", domain.SIPCommandRelease, "Receiver hangs up · BYE", nil),
	)
	return compileTemplate(name, graph)
}
