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

type builtInPlan struct {
	id, name string
	build    func(name, audioPath string) (Scenario, error)
	rules    []string
}

func localTemplate(kind, dtmf string) func(string, string) (Scenario, error) {
	return func(name, audioPath string) (Scenario, error) {
		return Build(Request{Kind: kind, Name: name, DTMFMode: dtmf, AudioPath: audioPath, localPeers: true}, 0)
	}
}

var originalChecks = []builtInPlan{
	{"call-audio", "01. SIP call and two-way audio", localTemplate(localAudio, ""), []string{
		"CALL TX INVITE -> RX INVITE=200 -> TX ACK", "LINK caller -> receiver BY TOKEN TO 200 AUDIO",
	}},
	{"dtmf-rtp", "02. RTP DTMF (RFC 4733)", localTemplate(LocalDTMF, "rtp"), []string{dtmfLink}},
	{"dtmf-inband", "03. In-band DTMF", localTemplate(LocalDTMF, "inband"), []string{dtmfLink}},
	{"dtmf-info", "04. SIP INFO DTMF", localTemplate(LocalDTMF, "sip-info"), []string{dtmfLink, "INFO=200"}},
	{"prack", "05. Reliable ringing (PRACK)", localTemplate(LocalPRACK, ""), []string{
		"PRACK RX INVITE=180 ON caller", "PRACK TX INVITE=180 ON receiver",
	}},
	{"hold-resume", "06. Hold, resume and audio recovery", localTemplate(LocalHoldResume, ""), []string{
		"LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms",
	}},
	{"transfer", "07. Call transfer and media", localTemplate(LocalTransfer, ""), []string{
		"TRANSFER transferor VIA peer TO target NUMBER 300",
	}},
}

type BuiltInPack struct {
	ID    string
	plans []builtInPlan
}

func BuiltInPacks() []BuiltInPack {
	return []BuiltInPack{
		{BuiltInPackID, originalChecks},
		{"local-sip-calls-v1", pairedCalls},
	}
}

func checkCount(packs []BuiltInPack) int {
	count := 0
	for _, pack := range packs {
		count += len(pack.plans)
	}
	return count
}

func BuiltInChecks() []BuiltInCheck {
	packs := BuiltInPacks()
	checks := make([]BuiltInCheck, 0, checkCount(packs))
	for _, pack := range packs {
		for _, plan := range pack.plans {
			checks = append(checks, BuiltInCheck{ScenarioID: "builtin-check-" + plan.id, Expectations: slices.Clone(plan.rules)})
		}
	}
	return checks
}

func BuildBuiltInScenarios(audioPath string) ([]scenariodomain.Scenario, error) {
	return buildBuiltInScenarios(audioPath, BuiltInPacks())
}

func (pack BuiltInPack) Build(audioPath string) ([]scenariodomain.Scenario, error) {
	return buildBuiltInScenarios(audioPath, []BuiltInPack{pack})
}

func buildBuiltInScenarios(audioPath string, packs []BuiltInPack) ([]scenariodomain.Scenario, error) {
	checks := make([]scenariodomain.Scenario, 0, checkCount(packs))
	for _, pack := range packs {
		for _, plan := range pack.plans {
			scenario, err := plan.build(plan.name, audioPath)
			if err != nil {
				return nil, fmt.Errorf("build %s: %w", plan.name, err)
			}
			checks = append(checks, scenariodomain.Scenario{
				ID: "builtin-check-" + plan.id, ProjectID: "default", Name: scenario.Name, FlowData: scenario.FlowData,
			})
		}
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
