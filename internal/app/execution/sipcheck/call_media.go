package sipcheck

import (
	"fmt"
	"slices"
	"strings"
)

const (
	earlyRTP   = "EARLY-RTP"
	earlyAudio = "EARLY-AUDIO"
)

func (s callStep) early() bool { return s.method == earlyRTP || s.method == earlyAudio }

func validMediaCodec(codec string) bool {
	return codec != "" && strings.IndexFunc(codec, func(r rune) bool {
		return !(r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_')
	}) < 0
}

func RequiresEarlyMedia(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(expectation Expectation) bool {
		return expectation.sequence != nil && expectation.sequence.steps[len(expectation.sequence.steps)-1].early()
	})
}

func (s *callProgress) acceptSDP(step callStep, packet callPacket) bool {
	if !step.sdp {
		return true
	}
	if packet.audioCodecs == "" {
		return s.rejectSDP(packet, CallFailure{Step: step.label(), Observed: packet.label(), Reason: "No active audio SDP was observed"})
	}
	if step.codec == "" {
		return true
	}
	for codec := range strings.SplitSeq(packet.audioCodecs, ",") {
		if codec == step.codec {
			return true
		}
	}
	return s.rejectSDP(packet, CallFailure{Step: step.label(), Observed: packet.label() + " SDP=" + packet.audioCodecs, Reason: "Audio SDP does not offer " + step.codec})
}

func (s *callProgress) rejectSDP(packet callPacket, failure CallFailure) bool {
	if packet.code >= 100 && packet.code < 200 {
		if s.pendingSDP == nil || packet.audioCodecs != "" {
			s.pendingSDP = &failure
		}
	} else {
		s.failure = &failure
	}
	return false
}

type earlyMediaSample struct {
	transaction callTransaction
	tag         string
	kind        string
	codec       string
	payloadType int
	signalAt    int64
	observedAt  int64
}

func (t *Tracker) observeEarlyMedia(event map[string]any) {
	id, _ := event["callId"].(string)
	instance, _ := event["instanceId"].(string)
	branch, _ := event["branch"].(string)
	seq, hasSeq := event["cseq"].(uint32)
	if id == "" || instance == "" || branch == "" || !hasSeq {
		return
	}
	kind, _ := event["kind"].(string)
	if kind != "audio" && kind != "rtp" && kind != "mismatch" {
		return
	}
	p := earlyMediaSample{transaction: callTransaction{branch: branch, seq: seq}, kind: kind}
	p.tag, _ = event["toTag"].(string)
	p.codec, _ = event["codec"].(string)
	p.payloadType, _ = event["payloadType"].(int)
	p.signalAt, _ = event["signalAt"].(int64)
	p.observedAt, _ = event["timestamp"].(int64)
	leg := callKey{instance: instance, callID: id}
	for i := range t.callSequences {
		tracked := &t.callSequences[i]
		if !tracked.sequence.steps[len(tracked.sequence.steps)-1].early() {
			continue
		}
		if call := tracked.byLeg[leg]; call != nil && !call.passed && len(call.earlyMedia) < 3 {
			call.earlyMedia = append(call.earlyMedia, p)
		}
	}
}

func checkEarlyMedia(step callStep, signal callPacket, samples []earlyMediaSample) (CallFailure, bool) {
	failure := CallFailure{Step: step.label(), Reason: "No early RTP was received before the final SIP response"}
	var first *earlyMediaSample
	var receivedAudioRTP bool
	for i := range samples {
		sample := &samples[i]
		if sample.tag != signal.remoteTag || sample.transaction != signal.callTransaction {
			continue
		}
		if sample.kind == "mismatch" {
			failure.Observed = fmt.Sprintf("RTP PT %d", sample.payloadType)
			failure.Reason = "Received RTP payload type was not negotiated in the early audio SDP"
			return failure, false
		}
		receivedAudioRTP = true
		if step.method == earlyAudio && sample.kind != "audio" {
			continue
		}
		if first == nil || sample.observedAt < first.observedAt {
			first = sample
		}
	}
	if first == nil {
		if receivedAudioRTP {
			failure.Reason = "No non-silent G.711 early audio was received before the final SIP response"
		}
		return failure, false
	}
	failure.Observed = fmt.Sprintf("%s PT %d", first.codec, first.payloadType)
	if step.codec != "" && step.codec != first.codec {
		failure.Reason = "Received early media codec " + first.codec + "; expected " + step.codec
		return failure, false
	}
	if step.limitMS > 0 {
		failure.LimitMS = &step.limitMS
		if first.signalAt <= 0 || first.observedAt < first.signalAt {
			failure.Reason = "Valid timestamps were not available for 183 and early media"
			return failure, false
		}
		elapsed := first.observedAt - first.signalAt
		if elapsed > step.limitMS {
			failure.ElapsedMS = &elapsed
			failure.Reason = "Early media time after SIP 183 exceeded its limit"
			return failure, false
		}
	}
	return CallFailure{}, true
}
