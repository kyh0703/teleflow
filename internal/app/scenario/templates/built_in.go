package templates

import (
	"fmt"
	"slices"

	"teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

const BuiltInPackID = "local-sip-checks-v1"

type BuiltInCheck struct {
	ScenarioID   string   `json:"scenarioId"`
	Expectations []string `json:"expectations"`
}

const dtmfLink = "LINK caller-trunk -> receiver-trunk BY TOKEN TO 200"

var builtInPlan = [...]struct {
	id, name, kind, dtmf string
	rules                []string
}{
	{"call-audio", "01. SIP call and two-way audio", localAudio, "", []string{
		"CALL TX INVITE -> RX INVITE=200 -> TX ACK", "LINK caller -> receiver BY TOKEN TO 200 AUDIO",
	}},
	{"dtmf-rtp", "02. RTP DTMF (RFC 4733)", LocalDTMF, "rtp", []string{dtmfLink}},
	{"dtmf-inband", "03. In-band DTMF", LocalDTMF, "inband", []string{dtmfLink}},
	{"dtmf-info", "04. SIP INFO DTMF", LocalDTMF, "sip-info", []string{dtmfLink, "INFO=200"}},
	{"prack", "05. Reliable ringing (PRACK)", LocalPRACK, "", []string{
		"PRACK RX INVITE=180 ON caller", "PRACK TX INVITE=180 ON receiver",
	}},
	{"hold-resume", "06. Hold, resume and audio recovery", LocalHoldResume, "", []string{
		"LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms",
	}},
	{"transfer", "07. Call transfer and media", LocalTransfer, "", []string{
		"TRANSFER transferor VIA peer TO target NUMBER 300",
	}},
}

func BuiltInChecks() []BuiltInCheck {
	checks := make([]BuiltInCheck, 0, len(builtInPlan))
	for _, plan := range builtInPlan {
		checks = append(checks, BuiltInCheck{ScenarioID: "builtin-check-" + plan.id, Expectations: slices.Clone(plan.rules)})
	}
	return checks
}

func BuildBuiltInScenarios(audioPath string) ([]scenariodomain.Scenario, error) {
	checks := make([]scenariodomain.Scenario, 0, len(builtInPlan))
	for _, plan := range builtInPlan {
		scenario, err := Build(Request{
			Kind: plan.kind, Name: plan.name, DTMFMode: plan.dtmf, AudioPath: audioPath, localPeers: true,
		}, 0)
		if err != nil {
			return nil, fmt.Errorf("build %s: %w", plan.name, err)
		}
		checks = append(checks, scenariodomain.Scenario{
			ID: "builtin-check-" + plan.id, ProjectID: "default", Name: scenario.Name, FlowData: scenario.FlowData,
		})
	}
	return checks, nil
}

func buildLocalAudio(request Request) (flowGraph, error) {
	caller, receiver, err := localTestSIPPair(request, 0)
	if err != nil {
		return flowGraph{}, err
	}
	file, err := localTestAudioFile(request.AudioPath)
	if err != nil {
		return flowGraph{}, err
	}
	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-receiver", domain.SIPCommandMakeCall, "Dial loopback receiver", map[string]any{"number": "200"}),
		event("caller-connected", domain.SIPEventConnected, "Caller is connected", 5000, nil),
		measuredLocalAudio("caller-audio", file),
		event("caller-wait", domain.SIPEventTimeout, "Allow both measurements to finish", 350, nil),
		command("caller-release", domain.SIPCommandRelease, "Caller hangs up", nil),
	)
	graph.addChain(260, receiver,
		event("receiver-incoming", domain.SIPEventIncoming, "Receive the loopback call", 5000, nil),
		command("receiver-answer", domain.SIPCommandAnswer, "Receiver answers", nil),
		measuredLocalAudio("receiver-audio", file),
		event("receiver-disconnected", domain.SIPEventDisconnected, "Receiver sees caller hang up", 5000, nil),
	)
	return graph, nil
}
