package sipcheck

import (
	"fmt"
	"slices"
	"strings"
)

type NATRegistrationEvidence struct {
	CallID      string `json:"callId"`
	Contact     string `json:"contact,omitempty"`
	SentBy      string `json:"sentBy,omitempty"`
	LocalSocket string `json:"localSocket,omitempty"`
	Mapped      string `json:"mapped,omitempty"`
	Status      string `json:"status"`
}

type NATMediaEvidence struct {
	Audio             ConnectedAudioEvidence `json:"audio"`
	ExpectedSource    string                 `json:"expectedSource,omitempty"`
	UnexpectedSource  string                 `json:"unexpectedSource,omitempty"`
	UnexpectedPackets *int                   `json:"unexpectedPackets,omitempty"`
}

type NATEvidence struct {
	OutboundCallID   string                   `json:"outboundCallId,omitempty"`
	OutboundInstance string                   `json:"outboundInstance,omitempty"`
	InboundCallID    string                   `json:"inboundCallId,omitempty"`
	InboundInstance  string                   `json:"inboundInstance"`
	Status           string                   `json:"status"`
	Registration     *NATRegistrationEvidence `json:"registration,omitempty"`
	OutboundMedia    *NATMediaEvidence        `json:"outboundMedia,omitempty"`
	InboundMedia     *NATMediaEvidence        `json:"inboundMedia,omitempty"`
	Passed           bool                     `json:"passed"`
}

func RequiresNATChecks(expectations []Expectation) bool {
	return slices.ContainsFunc(expectations, func(want Expectation) bool { return want.link != nil && want.link.nat })
}

func (r linkRule) evaluateNAT(t *legLinkTracker, index *linkIndex) CallCheck {
	check := CallCheck{Rule: r.String()}
	for _, origin := range t.invites {
		if origin.inbound || !origin.matches(r.source) {
			continue
		}
		check.Calls++
		evidence, failure := r.verifyNAT(t, index, origin, &check)
		if evidence.Passed {
			check.PassedCalls++
		} else if len(check.Failures) < maxCallFailureSamples {
			check.Failures = append(check.Failures, failure)
		}
		if len(check.NATs) < maxCallFailureSamples {
			check.NATs = append(check.NATs, evidence)
		}
	}
	if check.Calls == 0 {
		check.Reason = fmt.Sprintf("No outbound INVITE was observed from %q for the NAT test", r.source)
		check.NATs = []NATEvidence{{OutboundInstance: r.source, InboundInstance: r.receiver, Status: "missing-attempt"}}
	}
	check.Passed = check.Calls > 0 && check.PassedCalls == check.Calls
	return check
}

func (r linkRule) verifyNAT(t *legLinkTracker, index *linkIndex, origin linkInvite, check *CallCheck) (NATEvidence, CallFailure) {
	e := NATEvidence{OutboundCallID: origin.callID, OutboundInstance: origin.displayName(), InboundInstance: r.receiver}
	makeFailure := func(status, step, reason string) (NATEvidence, CallFailure) {
		e.Status = status
		return e, CallFailure{CallID: e.InboundCallID, Instance: e.InboundInstance, Step: step, Reason: reason}
	}
	key := origin.key(r.mode)
	arrivals := index.arrivals[key]
	canLink := key != "" && index.origins[key] == 1 && arrivals.count == 1
	var arrival linkInvite
	var receiverID string
	if canLink {
		arrival = t.invites[arrivals.index]
		e.InboundCallID, e.InboundInstance = arrival.callID, arrival.displayName()
		if !arrival.matches(r.receiver) {
			return makeFailure("wrong-inbound", "NAT inbound INVITE", "Correlated INVITE reached the wrong destination instance")
		}
		receiverID = arrival.instance
	}
	dialedAt := t.nat.firstInvite(origin)
	e.Registration = t.nat.registration(r.receiver, receiverID, dialedAt)
	if e.Registration == nil {
		return makeFailure("not-registered", "NAT receiver REGISTER", "No UDP REGISTER with a matching 2xx response was observed for the receiver before dialing")
	}
	if e.Registration.Status != "translated" {
		reason := "REGISTER socket and registrar-reported endpoint did not prove translation"
		if e.Registration.Status == "unchanged" {
			reason = "Registrar reported the same endpoint as the local UDP socket; translation is unproven"
		}
		return makeFailure("translation-unproven", "NAT mapping", reason)
	}
	if !canLink {
		reason := "No correlated inbound INVITE was observed after registration"
		if key == "" || index.origins[key] != 1 || arrivals.count > 1 {
			reason = "Cannot identify a unique inbound INVITE by " + linkModeNames[r.mode]
		}
		return makeFailure("no-inbound-invite", "NAT inbound INVITE", reason)
	}
	if t.nat.firstInvite(arrival) <= dialedAt {
		return makeFailure("no-inbound-invite", "NAT inbound INVITE", "Correlated inbound INVITE was not observed after the outbound INVITE")
	}
	outTag, _ := t.nat.confirmed(origin, r.mode)
	inTag, target := t.nat.confirmed(arrival, r.mode)
	if inTag == "" {
		target = arrival.target
	}
	if r.target != "" && target != r.target {
		return makeFailure("wrong-inbound", "NAT inbound INVITE", "Correlated INVITE reached the wrong destination number")
	}
	if r.limitMS > 0 && (origin.at <= 0 || arrival.at < origin.at || arrival.at-origin.at > r.limitMS) {
		return makeFailure("wrong-inbound", "NAT inbound INVITE timing", "Could not verify that inbound INVITE arrived within the LINK time limit")
	}
	if outTag == "" || inTag == "" {
		var missing []string
		if outTag == "" {
			missing = append(missing, origin.displayName())
		}
		if inTag == "" {
			missing = append(missing, arrival.displayName())
		}
		return makeFailure("unconfirmed", "NAT INVITE / 2xx / ACK", "No unique correlated INVITE / 2xx / ACK exchange on: "+strings.Join(missing, ", "))
	}
	if len(r.routing) != 0 {
		link := CallLegLink{OutboundCallID: origin.callID, OutboundInstance: origin.displayName(), InboundCallID: arrival.callID,
			InboundInstance: arrival.displayName(), Target: target}
		failure := r.verifyRouting(&link, origin, arrival, &t.routing)
		link.Passed = failure.Reason == ""
		if len(check.Links) < maxCallFailureSamples {
			check.Links = append(check.Links, link)
		}
		if !link.Passed {
			e.Status = "wrong-inbound"
			return e, failure
		}
	}
	out, outProblem := t.nat.media[natMediaID{origin.linkInviteID, outTag}].evidence()
	in, inProblem := t.nat.media[natMediaID{arrival.linkInviteID, inTag}].evidence()
	e.OutboundMedia, e.InboundMedia = &out, &in
	if outProblem != "" || inProblem != "" {
		var failed []string
		if outProblem != "" {
			failed = append(failed, fmt.Sprintf("%q receive: %s", origin.displayName(), outProblem))
		}
		if inProblem != "" {
			failed = append(failed, fmt.Sprintf("%q receive: %s", arrival.displayName(), inProblem))
		}
		return makeFailure("audio-failed", "NAT two-way audio", strings.Join(failed, "; "))
	}
	e.Status, e.Passed = "passed", true
	return e, CallFailure{}
}
