package webrtccheck

import (
	"context"
	"io"
)

type GatewayEndpoint struct {
	Registered         bool    `json:"registered"`
	ACK                bool    `json:"ack"`
	Bye                bool    `json:"bye"`
	Unregistered       bool    `json:"unregistered"`
	LocalCandidateType string  `json:"localCandidateType"`
	RelayProtocol      string  `json:"relayProtocol"`
	DTLS               string  `json:"dtls"`
	ICE                string  `json:"ice"`
	InboundPackets     int     `json:"inboundPackets"`
	OutboundPackets    int     `json:"outboundPackets"`
	ReceivedToneHz     int     `json:"receivedToneHz"`
	ToneRatio          float64 `json:"toneRatio"`
}

type GatewayEvidence struct {
	Caller GatewayEndpoint `json:"caller"`
	Callee GatewayEndpoint `json:"callee"`
}

type GatewayFailure struct {
	Stage string
	cause error
}

func (e *GatewayFailure) Error() string {
	if e.cause != nil {
		return e.cause.Error()
	}
	return "gateway verification failed at " + e.Stage
}

func RunGateway(ctx context.Context, r io.Reader) (GatewayEvidence, error) {
	if err := ctx.Err(); err != nil {
		return GatewayEvidence{}, err
	}
	gateway, err := readGatewayConfig(r)
	if err != nil {
		return GatewayEvidence{}, &GatewayFailure{Stage: "config", cause: err}
	}
	result, err := run(ctx, gateway)
	if err != nil {
		return GatewayEvidence{}, err
	}
	return result.gateway, nil
}

func (r browserResult) checkGateway() error {
	switch r.ErrorStage {
	case "":
	case "config", "wss", "register", "invite", "answer", "ack", "media", "bye", "unregister", "turn", "dtls", "caller-tone", "callee-tone", "relay":
		return &GatewayFailure{Stage: r.ErrorStage}
	default:
		return &GatewayFailure{Stage: "browser"}
	}
	if r.Gateway == nil || r.Subprotocol != "sip" {
		return &GatewayFailure{Stage: "wss"}
	}
	if err := r.Gateway.Caller.check(diagoToneHz, "caller-tone"); err != nil {
		return err
	}
	return r.Gateway.Callee.check(browserToneHz, "callee-tone")
}

func (e GatewayEndpoint) check(expectedHz int, toneStage string) error {
	switch {
	case !e.Registered:
		return &GatewayFailure{Stage: "register"}
	case !e.ACK:
		return &GatewayFailure{Stage: "ack"}
	case e.LocalCandidateType != "relay" || (e.RelayProtocol != "tcp" && e.RelayProtocol != "udp" && e.RelayProtocol != "tls"):
		return &GatewayFailure{Stage: "relay"}
	case e.ICE != "succeeded" || e.DTLS != "connected":
		return &GatewayFailure{Stage: "dtls"}
	case e.InboundPackets < minReceivedFrames || e.OutboundPackets < minReceivedFrames || e.ReceivedToneHz != expectedHz || !(e.ToneRatio > 0.65 && e.ToneRatio <= 1):
		return &GatewayFailure{Stage: toneStage}
	case !e.Bye:
		return &GatewayFailure{Stage: "bye"}
	case !e.Unregistered:
		return &GatewayFailure{Stage: "unregister"}
	}
	return nil
}
