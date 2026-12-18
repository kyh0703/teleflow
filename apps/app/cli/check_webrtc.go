package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"teleflow/internal/app/webrtccheck"
)

type webRTCReport struct {
	external bool
	Result   string                       `json:"result"`
	Reason   string                       `json:"reason,omitempty"`
	Evidence *webrtccheck.Evidence        `json:"evidence,omitempty"`
	Gateway  *webrtccheck.GatewayEvidence `json:"gateway,omitempty"`
}

func (c *cli) executeWebRTCCheck(parent context.Context, cfg commandConfig) int {
	dir := filepath.Clean(cfg.outputDir)
	if err := os.Mkdir(dir, 0o700); err != nil {
		fmt.Fprintf(c.errOut, "create WebRTC check output directory: %v\n", err)
		return exitFailure
	}

	ctx, cancel := context.WithTimeout(parent, cfg.timeout)
	defer cancel()
	report := webRTCReport{Result: "PASS", external: cfg.gatewayPath != ""}
	var runErr error
	if cfg.gatewayPath != "" {
		file, err := openRegularInputFile(cfg.gatewayPath, nil)
		if err != nil {
			runErr = &webrtccheck.GatewayFailure{Stage: "config"}
		} else {
			evidence, err := webrtccheck.RunGateway(ctx, file)
			_ = file.Close()
			report.Gateway, runErr = &evidence, err
		}
	} else {
		evidence, err := webrtccheck.Run(ctx, c.errOut)
		report.Evidence, runErr = &evidence, err
	}
	if err := ctx.Err(); err != nil {
		runErr = err
	}

	code := exitSuccess
	if runErr != nil {
		var reason, message string
		var gatewayErr *webrtccheck.GatewayFailure
		switch {
		case errors.Is(runErr, context.DeadlineExceeded):
			code, reason, message = exitTimeout, "timeout", "timed out"
		case errors.Is(runErr, context.Canceled):
			code, reason, message = exitInterrupted, "interrupted", "interrupted"
		case errors.As(runErr, &gatewayErr):
			code, reason, message = exitFailure, "gateway_"+gatewayErr.Stage, gatewayErr.Error()
		case errors.Is(runErr, webrtccheck.ErrChromiumUnavailable):
			code, reason, message = exitFailure, "browser_unavailable", "Chromium or Google Chrome unavailable; install one or set CHROMIUM_BIN to its executable path"
		default:
			code, reason, message = exitFailure, "check_failed", "did not complete successfully"
		}
		report = webRTCReport{Result: "FAIL", Reason: reason, external: cfg.gatewayPath != ""}
		fmt.Fprintf(c.errOut, "WebRTC check: %s\n", message)
	}

	err := errors.Join(
		writeReportFile(filepath.Join(dir, "webrtc.json"), report.writeJSON),
		writeReportFile(filepath.Join(dir, "webrtc.xml"), report.writeJUnit),
	)
	if err == nil {
		_, err = fmt.Fprintf(c.out, "%s WebRTC check: webrtc.json, webrtc.xml\n", report.Result)
	}
	if err != nil {
		fmt.Fprintf(c.errOut, "failed to write WebRTC check results: %v\n", err)
		if code == exitSuccess {
			return exitFailure
		}
	}
	return code
}

func (r webRTCReport) writeJSON(w io.Writer) error {
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(r)
}

func (r webRTCReport) writeJUnit(w io.Writer) error {
	test := junitCase{Name: "Chromium SIP over WebRTC"}
	if r.external {
		test.Name = "WebRTC gateway: registration, incoming SIP call and two-way audio over TURN"
		if r.Gateway != nil {
			test.SystemOut = fmt.Sprintf("Selected relays: caller %s, callee %s. Received tones: caller %d Hz, callee %d Hz.",
				r.Gateway.Caller.RelayProtocol, r.Gateway.Callee.RelayProtocol, r.Gateway.Caller.ReceivedToneHz, r.Gateway.Callee.ReceivedToneHz)
		}
	}
	suite := junitSuite{Name: "check-webrtc", Tests: 1}
	if r.Reason != "" {
		test.Failure = &junitFailure{Message: r.Reason}
		suite.Failures = 1
	}
	suite.Cases = []junitCase{test}
	return suite.write(w)
}
