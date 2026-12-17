package templates

import (
	"fmt"

	"teleflow/internal/core/execution/domain"
)

func buildLocalSessionTimer(request Request, port int) (flowGraph, error) {
	caller, receiver, err := localTestSIPPair(request, port)
	if err != nil {
		return flowGraph{}, err
	}
	proposal, minSE := request.SessionExpires, request.SessionMinSE
	if proposal == 0 {
		proposal = 90
	}
	if minSE == 0 {
		minSE = 90
	}
	if proposal < 90 || proposal > 86400 || minSE < 90 || minSE > 86400 {
		return flowGraph{}, fmt.Errorf("the local session interval and minimum must be between 90 and 86400 seconds")
	}
	interval := max(proposal, minSE)
	outbound := []flowNode{caller,
		command("dial-receiver", domain.SIPCommandMakeCall, "Negotiate the session timer", map[string]any{
			"number": "200", "sessionExpires": proposal, "sessionRefresher": "uac", "skipSessionRefresh": request.SkipSessionRefresh,
		}),
		event("caller-connected", domain.SIPEventConnected, "Session is connected", 12000, nil),
	}
	wait := (interval/2 + 10) * 1000
	if request.SkipSessionRefresh {
		wait = (interval + 10) * 1000
		outbound = append(outbound, event("caller-expired", domain.SIPEventDisconnected, "Caller sees session expiry", wait, nil))
	} else {
		outbound = append(outbound,
			event("caller-wait", domain.SIPEventTimeout, "Keep the call open until the first refresh", wait, nil),
			command("caller-release", domain.SIPCommandRelease, "Caller releases the call", nil),
		)
	}
	var graph flowGraph
	graph.addChain(0, outbound...)
	graph.addChain(260, receiver,
		event("receiver-incoming", domain.SIPEventIncoming, "Apply policy to the inbound INVITE", 12000, map[string]any{"sessionMinSE": minSE}),
		command("receiver-answer", domain.SIPCommandAnswer, "Receiver answers", nil),
		event("receiver-disconnected", domain.SIPEventDisconnected, "Wait for SIP session termination", wait+10000, nil),
	)
	return graph, nil
}
