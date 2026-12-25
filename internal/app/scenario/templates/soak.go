package templates

import (
	"errors"
	"fmt"
	"time"

	"teleflow/internal/core/execution/domain"
)

const (
	SoakRegistration = "registration"
	SoakCall         = "call"
	SoakLoopback     = "loopback"
)

type SoakRequest struct {
	Mode            string   `json:"mode"`
	DurationSeconds int      `json:"durationSeconds"`
	Phone           *Request `json:"phone,omitempty"`
	DelayMS         int      `json:"delayMs"`
	JitterMS        int      `json:"jitterMs"`
	LossPercent     int      `json:"lossPercent"`
}

func BuildSoak(r SoakRequest) (Scenario, error) {
	if r.DurationSeconds < 1 || r.DurationSeconds > 72*3600 {
		return Scenario{}, errors.New("soak duration must be 1–259200 seconds (72 hours)")
	}
	name := fmt.Sprintf("Soak · %s · %s", r.Mode, time.Duration(r.DurationSeconds)*time.Second)
	var graph flowGraph
	switch r.Mode {
	case SoakRegistration, SoakCall:
		if r.Phone == nil || r.DelayMS != 0 || r.JitterMS != 0 || r.LossPercent != 0 {
			return Scenario{}, errors.New("PBX soak requires a phone and cannot simulate network faults")
		}
		phone := *r.Phone
		if phone.RegisterAuth || phone.PrimaryRegisterAuth {
			return Scenario{}, errors.New("soak cannot select saved REGISTER profiles")
		}
		if phone.AudioPath != "" || phone.BuiltinAudio != "" || phone.RecordAudio || phone.CallDurationSeconds != nil || phone.WaitForPeerHangup || phone.MeasureRTP != nil || phone.WarnRTP != nil {
			return Scenario{}, errors.New("soak controls its own timing and test audio")
		}
		phone.Kind = PBXIncoming
		if r.Mode == SoakCall {
			phone.Kind = PBXOutgoing
		}
		var err error
		graph, err = buildRegisteredPBX(phone, r.DurationSeconds)
		if err != nil {
			return Scenario{}, err
		}
	case SoakLoopback:
		if r.Phone != nil || r.DelayMS < 0 || r.DelayMS > 1000 || r.JitterMS < 0 || r.JitterMS > 500 || r.LossPercent < 0 || r.LossPercent > 100 {
			return Scenario{}, errors.New("loopback accepts no PBX, delay 0–1000 ms, jitter 0–500 ms and loss 0–100%")
		}
		caller, receiver, err := localTestSIPPair(Request{localPeers: true}, 0)
		if err != nil {
			return Scenario{}, err
		}
		graph = soakCall(caller, "200", r.DurationSeconds, false)
		graph.addChain(260, receiver,
			event("incoming", domain.SIPEventIncoming, "Receive local call", 10000, map[string]any{"sessionMinSE": 90}),
			command("answer", domain.SIPCommandAnswer, "Answer", map[string]any{"warnRtp": false, "answerTrigger": "immediate"}),
			event("receive-rtp", domain.SIPEventTimeout, "Measure local RTP until BYE", r.DurationSeconds*1000+5000, map[string]any{"measureRtp": true}),
		)
		name += fmt.Sprintf(" · %d ms + 0–%d ms · %d%% loss", r.DelayMS, r.JitterMS, r.LossPercent)
	default:
		return Scenario{}, errors.New("choose registration, call or loopback soak")
	}
	return compileTemplate(name, graph)
}

func soakCall(phone flowNode, number string, seconds int, warn bool) flowGraph {
	chain := []flowNode{phone,
		command("dial", domain.SIPCommandMakeCall, "Place one test call", map[string]any{
			"number": number, "timeout": 30000, "sessionExpires": 1800, "sessionRefresher": "uac", "warnRtp": warn,
		}),
		event("connected", domain.SIPEventConnected, "Wait for answer", 30000, nil),
	}
	for part := 1; seconds > 0; part++ {
		interval := min(seconds, 24*3600)
		chain = append(chain, command(fmt.Sprintf("hold-%d", part), domain.SIPCommandPlayAudio, "Keep one call connected", map[string]any{
			"builtinAudio": "hello-en", "playbackMode": domain.PlaybackLoop, "timeout": interval * 1000, "measureRtp": true,
		}))
		seconds -= interval
	}
	var graph flowGraph
	graph.addChain(0, append(chain, command("release", domain.SIPCommandRelease, "Hang up", nil))...)
	return graph
}
