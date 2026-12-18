package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"

	"teleflow/internal/app/execution/report"
)

type callReportRow struct {
	ScenarioID string `json:"scenarioId"`
	LogRunID   string `json:"logRunId,omitempty"`
	SIPCallID  string `json:"sipCallId"`
	FromUser   string `json:"fromUser,omitempty"`
	ToUser     string `json:"toUser,omitempty"`
	Result     string `json:"result"`
	report.CallLifecycle
	Reason   string `json:"reason,omitempty"`
	FirstAt  int64  `json:"firstAt"`
	LastAt   int64  `json:"lastAt"`
	Messages int    `json:"messages"`
}

func (r *runReport) writeCallDiagnostics(t *callTrace, path string) error {
	collected := false
	err := writeReportFile(path, func(w io.Writer) error {
		collected = true
		buffer := bufio.NewWriter(w)
		encoder := json.NewEncoder(buffer)
		var captureErr error
		r.callEvidence, captureErr = t.collect(func(c *capturedCall) error {
			row := callReportRow{
				ScenarioID: r.ScenarioID, LogRunID: r.LogRunID, SIPCallID: c.ID,
				FromUser: c.From, ToUser: c.To, Result: c.Status(), CallLifecycle: c.CallLifecycle,
				Reason: c.ResultReason(), FirstAt: c.startedAt, LastAt: c.lastAt, Messages: c.seen,
			}
			return encoder.Encode(row)
		})
		if captureErr != nil {
			return captureErr
		}
		return buffer.Flush()
	})
	if !collected && t.keepSteps {
		var captureErr error
		r.callEvidence, captureErr = t.collect(nil)
		err = errors.Join(err, captureErr)
	}
	return errors.Join(err, t.close())
}
