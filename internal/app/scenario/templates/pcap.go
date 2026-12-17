package templates

import (
	"fmt"
	"strconv"
	"strings"
	"unicode"

	"teleflow/internal/app/pcapimport"
	"teleflow/internal/core/execution/domain"
)

const (
	pcapMaxGapMS   = 30000
	pcapMaxWaitMS  = 120000
	pcapDeadlineMS = 5000
)

func BuildPCAPScenario(name string, call pcapimport.Call, keepTiming bool) (Scenario, error) {
	name = strings.TrimSpace(name)
	if name == "" || strings.ContainsFunc(name, unicode.IsControl) {
		return Scenario{}, fmt.Errorf("a single-line scenario name is required")
	}
	if call.Blocked != "" || len(call.Steps) == 0 || len(call.Steps) > pcapimport.MaxSteps {
		return Scenario{}, fmt.Errorf("the captured call is unavailable for replay")
	}
	gaps, err := pcapGaps(call.Steps, call.FinalCode, keepTiming)
	if err != nil {
		return Scenario{}, err
	}
	from, to, err := localTestSIPPair(Request{localPeers: true}, 0)
	if err != nil {
		return Scenario{}, err
	}
	setupTimeout := pcapDeadlineMS + gaps[0]
	if call.Steps[0].Kind == pcapimport.Ring {
		setupTimeout += gaps[1]
	}
	caller := []flowNode{from, command("dial-receiver", domain.SIPCommandMakeCall, "Call 200 · INVITE", map[string]any{"number": "200", "timeout": setupTimeout})}
	receiver := []flowNode{to, event("receiver-incoming", domain.SIPEventIncoming, "Receive the call from 100", pcapDeadlineMS, nil)}
	for i, step := range call.Steps {
		send, receive := &receiver, &caller
		if step.Caller {
			send, receive = &caller, &receiver
		}
		id := step.Kind + "-" + strconv.Itoa(i+1)
		if gaps[i] > 0 {
			*send = append(*send, event("wait-"+id, domain.SIPEventTimeout, fmt.Sprintf("Wait %d ms", gaps[i]), gaps[i], nil))
		}
		timeout := pcapDeadlineMS + gaps[i]
		if step.Kind == pcapimport.Answer || step.Kind == pcapimport.Reject {
			timeout = setupTimeout
		}
		action, observed := pcapPair(id, step, timeout)
		if step.Kind == pcapimport.Ring && call.Steps[i+1].Kind == pcapimport.Cancel {
			observed.Data["requireRinging"] = true
		}
		*send = append(*send, action)
		*receive = append(*receive, observed)
	}
	size := len(caller) + len(receiver)
	graph := flowGraph{Nodes: make([]flowNode, 0, size), Edges: make([]flowEdge, 0, size-2)}
	graph.addChain(0, caller...)
	graph.addChain(260, receiver...)
	return compileTemplate(name, graph)
}

func pcapGaps(steps []pcapimport.Step, finalCode int, keepTiming bool) ([]int, error) {
	gaps := make([]int, len(steps))
	remaining := pcapMaxWaitMS
	var answered, held, holder bool
	previous := 0
	for i, step := range steps {
		if step.AtMS < previous {
			return nil, fmt.Errorf("captured step %d has an invalid timestamp", i+1)
		}
		previous = step.AtMS
		last := i == len(steps)-1
		valid := false
		switch step.Kind {
		case pcapimport.Ring:
			valid = i == 0 && !last && !step.Caller && step.Code == 180
		case pcapimport.Answer, pcapimport.Reject:
			valid = !answered && !step.Caller && (finalCode == 0 || finalCode == step.Code)
			if step.Kind == pcapimport.Answer {
				valid = valid && !last && step.Code == 200
				answered = true
			} else {
				valid = valid && last && step.Code >= 400 && step.Code <= 699 && step.Code != 487
			}
		case pcapimport.Cancel:
			valid = !answered && last && step.Caller && step.Code == 0 && (finalCode == 0 || finalCode == 487)
		case pcapimport.Info, pcapimport.RTPDigit:
			valid = answered && !last && step.Code == 0 && (!held || step.Kind == pcapimport.Info)
		case pcapimport.Hold:
			valid = answered && !last && !held && step.Code == 0
			held, holder = true, step.Caller
		case pcapimport.Retrieve:
			valid = held && !last && holder == step.Caller && step.Code == 0
			held = false
		case pcapimport.Release:
			valid = answered && last && !held && step.Code == 0
		}
		if !valid {
			return nil, fmt.Errorf("unsupported or incomplete captured call at step %d", i+1)
		}
		if i > 0 {
			gaps[i] = 100
			if steps[i-1].Kind == pcapimport.RTPDigit {
				gaps[i] = 180
			}
			remaining -= gaps[i]
		}
	}
	if keepTiming {
		previous = 0
		for i, step := range steps {
			gap := min(step.AtMS-previous, pcapMaxGapMS)
			extra := min(max(0, gap-gaps[i]), remaining)
			gaps[i] += extra
			remaining -= extra
			previous = step.AtMS
		}
	}
	return gaps, nil
}

func pcapPair(id string, step pcapimport.Step, timeout int) (flowNode, flowNode) {
	peer := "receive-" + id
	switch step.Kind {
	case pcapimport.Ring:
		return command(id, domain.SIPCommandRinging, "Send 180 Ringing", nil),
			event(peer, domain.SIPEventAlerted, "Ringing · 180", timeout, nil)
	case pcapimport.Answer:
		return command(id, domain.SIPCommandAnswer, "Answer · 200 OK", nil),
			event(peer, domain.SIPEventConnected, "Confirm the answer · ACK", timeout, nil)
	case pcapimport.Reject:
		return command(id, domain.SIPCommandReject, fmt.Sprintf("Reject · %d", step.Code), map[string]any{"responseCode": step.Code}),
			event(peer, domain.SIPEventDisconnected, fmt.Sprintf("Expect rejection · %d", step.Code), timeout, map[string]any{"expectedRejectCode": step.Code})
	case pcapimport.Cancel:
		return command(id, domain.SIPCommandCancel, "Cancel pending INVITE", map[string]any{"timeout": pcapDeadlineMS}),
			event(peer, domain.SIPEventDisconnected, "Wait for CANCEL", timeout, map[string]any{"requireCancel": true})
	case pcapimport.Info, pcapimport.RTPDigit:
		mode := domain.DTMFSIPInfo
		if step.Kind == pcapimport.RTPDigit {
			mode = domain.DTMFRTP
		}
		return command(id, domain.SIPCommandSendDTMF, "Send DTMF 1", map[string]any{"digits": "1", "dtmfMode": mode}),
			event(peer, domain.SIPEventDTMFReceived, "Receive DTMF 1", timeout, map[string]any{"expectedDigit": "1", "dtmfMode": mode})
	case pcapimport.Hold:
		return command(id, domain.SIPCommandHold, "Place the call on hold", nil),
			event(peer, domain.SIPEventHeld, "Wait for hold", timeout, nil)
	case pcapimport.Retrieve:
		return command(id, domain.SIPCommandRetrieve, "Resume the call", nil),
			event(peer, domain.SIPEventRetrieved, "Wait for resume", timeout, nil)
	default:
		return command(id, domain.SIPCommandRelease, "Hang up · BYE", nil),
			event(peer, domain.SIPEventDisconnected, "Wait for BYE", timeout, nil)
	}
}
