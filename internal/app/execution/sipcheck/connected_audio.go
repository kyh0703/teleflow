package sipcheck

import (
	"fmt"
	"slices"

	"teleflow/internal/core/execution/ports"
)

type ConnectedAudioEvidence struct {
	Status           string `json:"status"`
	Windows          int    `json:"windows"`
	AudioPackets     int    `json:"audioPackets"`
	NonSilentPackets int    `json:"nonSilentPackets"`
}

type connectedAudioWindows struct {
	best  ports.ConnectedAudioSample
	count int
}

func RequiresConnectedAudio(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(e Expectation) bool {
		return (e.sequence != nil && e.sequence.audio) || (e.link != nil && (e.link.audio || e.link.resume)) || e.transfer != nil
	})
}

func (t *legLinkTracker) observeAudio(event map[string]any) {
	if !t.trackAudio && !t.resumeAudio.enabled {
		return
	}
	sample, ok := event["connectedAudio"].(ports.ConnectedAudioSample)
	if !ok {
		return
	}
	t.resumeAudio.observeAudio(event, sample)
	if !t.trackAudio {
		return
	}
	key, ok := audioInviteID(event)
	if !ok {
		return
	}
	if t.audio == nil {
		t.audio = make(map[linkInviteID]connectedAudioWindows)
	}
	window := t.audio[key]
	window.add(sample)
	t.audio[key] = window
}

func audioInviteID(event map[string]any) (linkInviteID, bool) {
	instance, _ := event["instanceId"].(string)
	id, _ := event["sipCallId"].(string)
	tag, _ := event["sipFromTag"].(string)
	direction, _ := event["sipLegDirection"].(string)
	if instance == "" || id == "" || tag == "" || (direction != "sent" && direction != "received") {
		return linkInviteID{}, false
	}
	return linkInviteID{instance: instance, callID: id, fromTag: tag, inbound: direction == "received"}, true
}

func (window *connectedAudioWindows) add(sample ports.ConnectedAudioSample) {
	window.count++
	if sample.G711 && (!window.best.G711 || sample.NonSilentPackets > window.best.NonSilentPackets ||
		(sample.NonSilentPackets == window.best.NonSilentPackets && sample.AudioPackets > window.best.AudioPackets)) {
		window.best = sample
	}
}

func (w connectedAudioWindows) evidence() (ConnectedAudioEvidence, string) {
	result := ConnectedAudioEvidence{Windows: w.count, AudioPackets: w.best.AudioPackets, NonSilentPackets: w.best.NonSilentPackets}
	var problem string
	switch {
	case w.count == 0:
		result.Status, problem = "not-measured", "not measured after answer"
	case !w.best.G711:
		result.Status, problem = "unsupported-codec", "no negotiated G.711 codec"
	case w.best.AudioPackets == 0:
		result.Status, problem = "no-rtp", "no G.711 RTP received"
	case w.best.NonSilentPackets == 0:
		result.Status, problem = "silent", "only silent G.711 RTP received"
	case w.best.NonSilentPackets < ports.MinConnectedAudioPackets:
		result.Status, problem = "insufficient-audio", fmt.Sprintf("fewer than %d non-silent G.711 packets in one window", ports.MinConnectedAudioPackets)
	default:
		result.Status = "audible"
	}
	return result, problem
}

func checkConnectedAudio(caller, receiver string, origin, arrival connectedAudioWindows) (ConnectedAudioEvidence, ConnectedAudioEvidence, string) {
	out, callerProblem := origin.evidence()
	in, receiverProblem := arrival.evidence()
	switch {
	case callerProblem != "" && receiverProblem != "":
		return out, in, fmt.Sprintf("Connected audio failed: %q receive: %s; %q receive: %s", caller, callerProblem, receiver, receiverProblem)
	case callerProblem != "":
		return out, in, fmt.Sprintf("Connected audio failed: %q receive: %s", caller, callerProblem)
	case receiverProblem != "":
		return out, in, fmt.Sprintf("Connected audio failed: %q receive: %s", receiver, receiverProblem)
	default:
		return out, in, ""
	}
}
