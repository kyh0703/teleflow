package sipcheck

import "teleflow/internal/core/execution/ports"

const connectedAudioStep = "AUDIO"

func initialAnswerAndACK(steps []callStep) bool {
	if len(steps) < 3 {
		return false
	}
	inviteDirection := steps[0].direction
	answer, ack := steps[len(steps)-2], steps[len(steps)-1]
	return answer.direction == inviteDirection.reverse() && answer.method == "INVITE" && answer.code >= 200 && answer.code < 300 &&
		ack.direction == inviteDirection && ack.method == "ACK" && ack.code == 0
}

type callAudioDialog struct {
	toTag string
	cseq  uint32
}

func (p callPacket) audioDialog() callAudioDialog {
	return callAudioDialog{p.toTag, p.seq}
}

type callAudioChoice struct {
	dialog    callAudioDialog
	ambiguous bool
}

func (c *callAudioChoice) add(dialog callAudioDialog) {
	if c.dialog.toTag == "" {
		c.dialog = dialog
	} else if c.dialog != dialog {
		c.ambiguous = true
	}
}

type callAudioObservation struct {
	fromTag string
	answer  callAudioChoice
	chosen  callAudioChoice
	windows map[callAudioDialog]connectedAudioWindows
}

func (t *Tracker) observeCallAudio(event map[string]any) {
	if !t.trackCallAudio {
		return
	}
	instance, _ := event["instanceId"].(string)
	id, _ := event["sipCallId"].(string)
	from, _ := event["sipFromTag"].(string)
	to, _ := event["sipToTag"].(string)
	seq, valid := event["sipInviteCSeq"].(uint32)
	if instance == "" || id == "" || from == "" || to == "" || !valid {
		return
	}
	dialog := callAudioDialog{to, seq}
	selected := event["dialogSelected"] == true
	sample, measured := event["connectedAudio"].(ports.ConnectedAudioSample)
	direction, _ := event["sipLegDirection"].(string)
	for i := range t.callSequences {
		rule := &t.callSequences[i]
		call := rule.byLeg[callKey{instance, id}]
		if call == nil || call.audio == nil || from != call.audio.fromTag {
			continue
		}
		if selected {
			call.audio.chosen.add(dialog)
			continue
		}
		want := "sent"
		if rule.sequence.steps[0].direction == callRX {
			want = "received"
		}
		if !measured || direction != want {
			continue
		}
		if call.audio.windows == nil {
			call.audio.windows = make(map[callAudioDialog]connectedAudioWindows)
		}
		window := call.audio.windows[dialog]
		window.add(sample)
		call.audio.windows[dialog] = window
	}
}

func (t *callSequenceTracker) evaluateAudio(call *callObservation, check *CallCheck) (CallFailure, bool) {
	steps := t.sequence.steps
	choice := call.audio.chosen
	if choice.dialog.toTag == "" {
		choice = call.audio.answer
	}
	if choice.ambiguous {
		return CallFailure{CallID: call.callID, Instance: call.instance, Step: "RX AUDIO", Reason: "Cannot identify the selected answered SIP dialog for receive audio"}, false
	}
	if choice.dialog.toTag == "" {
		return call.evaluate(steps)
	}
	candidate := &call.common
	if steps[0].direction == callTX && call.forks[choice.dialog.toTag] != nil {
		candidate = call.forks[choice.dialog.toTag]
	}
	if len(candidate.matched) != len(steps)-1 {
		return call.evaluateCandidate(candidate, steps)
	}
	if ack := candidate.matched[len(steps)-2]; ack.audioDialog() != choice.dialog || ack.fromTag != call.audio.fromTag {
		return CallFailure{CallID: call.callID, Instance: call.instance, Step: ack.label(), Reason: "No matching ACK on the selected answered SIP dialog"}, false
	}
	evidence, problem := call.audio.windows[choice.dialog].evidence()
	if len(check.Audio) < maxCallFailureSamples {
		check.Audio = append(check.Audio, CallAudioEvidence{CallID: call.callID, Instance: call.instance, Audio: evidence})
	}
	if problem != "" {
		return CallFailure{CallID: call.callID, Instance: call.instance, Step: "RX AUDIO", Reason: problem}, false
	}
	return CallFailure{}, true
}
