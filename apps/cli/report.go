package main

import (
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"

	"teleflow/internal/app/execution/report"
	"teleflow/internal/app/execution/sipcheck"
)

type testOptions struct {
	expectations []sipcheck.Expectation
	gates        []sipcheck.Gate
	jsonPath     string
	junitPath    string
	htmlPath     string
	callsPath    string
}

func (o testOptions) enabled() bool {
	return len(o.expectations) != 0 || len(o.gates) != 0 || o.jsonPath != "" || o.junitPath != "" || o.htmlPath != "" || o.callsPath != ""
}

func (o *testOptions) setFlag(flag, value string) error {
	switch flag {
	case "--expect-response", "--expect-call", "--expect-link", "--expect-transfer", "--expect-ringgroup", "--expect-prack", "--expect-session":
		switch flag {
		case "--expect-call":
			value = "CALL " + value
		case "--expect-link":
			value = "LINK " + value
		case "--expect-transfer":
			value = "TRANSFER " + value
		case "--expect-ringgroup":
			value = "RINGGROUP " + value
		case "--expect-prack":
			value = "PRACK " + value
		case "--expect-session":
			value = "SESSION " + value
		}
		expectation, err := sipcheck.Parse(value)
		if err != nil {
			return fmt.Errorf("%s: %w", flag, err)
		}
		o.expectations = append(o.expectations, expectation)
	case "--gate":
		gates, err := sipcheck.ParseGates(value)
		if err != nil {
			return fmt.Errorf("--gate: %w", err)
		}
		if len(gates) == 0 {
			return errors.New("--gate requires a SIP or RTP threshold")
		}
		o.gates = append(o.gates, gates...)
	case "--report-json", "--junit", "--report-html", "--report-calls":
		if value == "" {
			return fmt.Errorf("%s requires a new output path", flag)
		}
		switch flag {
		case "--report-json":
			o.jsonPath = value
		case "--junit":
			o.junitPath = value
		case "--report-html":
			o.htmlPath = value
		case "--report-calls":
			o.callsPath = value
		}
	}
	return nil
}

type runReport struct {
	ScenarioID     string                     `json:"scenarioId"`
	LogRunID       string                     `json:"logRunId,omitempty"`
	Result         string                     `json:"result"`
	Execution      string                     `json:"execution"`
	Error          string                     `json:"error,omitempty"`
	Checks         []sipcheck.Check           `json:"checks"`
	CallChecks     []sipcheck.CallCheck       `json:"callChecks,omitempty"`
	Metrics        sipcheck.Metrics           `json:"metrics"`
	Gates          []sipcheck.GateCheck       `json:"gates"`
	ProtocolChecks []sipcheck.ProtocolProblem `json:"protocolChecks,omitempty"`
	callEvidence   *report.CallEvidence
}

func exportedProtocolChecks(problems []sipcheck.ProtocolProblem) []sipcheck.ProtocolProblem {
	exported := slices.Clone(problems)
	for i := range exported {
		exported[i].Raw = ""
	}
	return exported
}

func protocolSummary(metrics sipcheck.Metrics, kinds int) string {
	plural := func(count int, noun string) string {
		if count == 1 {
			return fmt.Sprintf("%d %s", count, noun)
		}
		return fmt.Sprintf("%d %ss", count, noun)
	}
	summary := fmt.Sprintf("SIP/SDP checks: %s (%s) in %s", plural(metrics.SIPProblems, "problem"), plural(kinds, "kind"), plural(metrics.SIPMessages, "message"))
	if metrics.ProtocolKindsDropped > 0 {
		summary += fmt.Sprintf(" · %d more kinds not listed", metrics.ProtocolKindsDropped)
	}
	return summary
}

func protocolProblemDetail(problem sipcheck.ProtocolProblem) string {
	detail := fmt.Sprintf("%s %s: %s x%d", problem.Direction, problem.Message, problem.Problem, problem.Count)
	if problem.CallID != "" {
		detail += " · Call-ID " + problem.CallID
	}
	if problem.Example != "" {
		detail += " · Example: " + problem.Example
	}
	return detail
}

func (r runReport) writeHTML(w io.Writer, evidence map[string][]sipcheck.Message) error {
	return (report.HTML{
		Scenario: r.ScenarioID, LogRunID: r.LogRunID, Result: r.Result, Execution: r.Execution, Error: r.Error,
		Checks: r.Checks, CallChecks: r.CallChecks, Metrics: r.Metrics, Gates: r.Gates, Evidence: evidence, ProtocolChecks: r.ProtocolChecks,
		CallEvidence: r.callEvidence,
	}).Write(w)
}

func (r runReport) writeOutput(w io.Writer, asJSON bool) error {
	if asJSON {
		return json.NewEncoder(w).Encode(struct {
			Event string    `json:"event"`
			Data  runReport `json:"data"`
		}{Event: "scenario:verdict", Data: r})
	}
	if r.Metrics.ASR != nil {
		if _, err := fmt.Fprintf(w, "Calls: %d attempted, %d answered; ASR %.2f%%\n", r.Metrics.Attempted, r.Metrics.Answered, *r.Metrics.ASR); err != nil {
			return err
		}
	}
	for i := range r.Metrics.Pools {
		pool := &r.Metrics.Pools[i]
		if _, err := fmt.Fprintf(w, "Pool %s: %d planned, %d started, %d succeeded, %d failed, %d timed out, %d canceled, %d not started\n",
			pool.PoolID, pool.Planned, pool.Started, pool.Succeeded, pool.Failed, pool.TimedOut, pool.Canceled, pool.NotStarted); err != nil {
			return err
		}
	}
	if r.Metrics.P95 != nil {
		if _, err := fmt.Fprintf(w, "SIP final responses: %d samples; p50 %.0f ms, p95 %.0f ms, p99 %.0f ms\n", r.Metrics.ResponseSamples, *r.Metrics.P50, *r.Metrics.P95, *r.Metrics.P99); err != nil {
			return err
		}
	}
	if rtp := r.Metrics.RTP; rtp.Windows != 0 {
		if _, err := fmt.Fprintf(w, "Inbound RTP: %d received, %d lost; loss %s, peak jitter %s, estimated MOS %s (%d windows)\n",
			rtp.Received, rtp.Lost, qualityValue(rtp.LossPercent, "%"), qualityValue(rtp.JitterMS, " ms"), qualityValue(rtp.MOS, ""), rtp.Windows); err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, "RTP coverage (eligible/attempted windows): loss %d/%d, jitter %d/%d, MOS %d/%d\n",
			rtp.LossWindows, rtp.Windows, rtp.JitterWindows, rtp.Windows, rtp.MOSWindows, rtp.Windows); err != nil {
			return err
		}
	}
	for _, gate := range r.Gates {
		outcome := "PASS"
		if !gate.Passed {
			outcome = "FAIL: " + gate.Reason
		}
		if _, err := fmt.Fprintf(w, "Gate %s%s%g: %s\n", gate.Metric, gate.Operator, gate.Limit, outcome); err != nil {
			return err
		}
	}
	if r.Metrics.SIPMessages != 0 {
		if _, err := fmt.Fprintln(w, protocolSummary(r.Metrics, len(r.ProtocolChecks))); err != nil {
			return err
		}
		for _, problem := range r.ProtocolChecks[:min(len(r.ProtocolChecks), 5)] {
			if _, err := fmt.Fprintf(w, "  %s\n", protocolProblemDetail(problem)); err != nil {
				return err
			}
		}
	}
	if _, err := fmt.Fprintln(w, r.Result); err != nil {
		return err
	}
	for _, check := range r.Checks {
		if !check.Passed {
			if _, err := fmt.Fprintln(w, check.Reason); err != nil {
				return err
			}
		}
	}
	for _, check := range r.CallChecks {
		outcome := "PASS"
		if !check.Passed {
			outcome = "FAIL"
		}
		if _, err := fmt.Fprintf(w, "%s: %s (%s)\n", outcome, check.Rule, callCheckSummary(check)); err != nil {
			return err
		}
		for _, sample := range check.Failures {
			if _, err := fmt.Fprintf(w, "  %s\n", callFailureDetail(sample)); err != nil {
				return err
			}
		}
		for i := range check.PRACKs {
			sample := &check.PRACKs[i]
			if _, err := fmt.Fprintf(w, "  PRACK %s: %s\n", sample.Status, report.PRACKDetails(sample)); err != nil {
				return err
			}
		}
		for _, sample := range check.Links {
			if _, err := fmt.Fprintf(w, "  %s\n", callLinkDetail(sample)); err != nil {
				return err
			}
		}
		for i := range check.NATs {
			sample := &check.NATs[i]
			if _, err := fmt.Fprintf(w, "  NAT: %s\n", report.NATStatus(sample.Status)); err != nil {
				return err
			}
			for _, detail := range report.NATDetails(sample) {
				if _, err := fmt.Fprintf(w, "    %s\n", detail); err != nil {
					return err
				}
			}
		}
		for _, sample := range check.Transfers {
			if _, err := fmt.Fprintf(w, "  %s\n", callTransferDetail(sample)); err != nil {
				return err
			}
		}
		for _, sample := range check.RingGroups {
			if _, err := fmt.Fprintf(w, "  %s\n", callRingGroupDetail(sample)); err != nil {
				return err
			}
		}
		if err := writeSessionEvidence(w, check.Sessions, "  "); err != nil {
			return err
		}
	}
	return nil
}

func writeSessionEvidence(w io.Writer, sessions []sipcheck.SessionTimerEvidence, indent string) error {
	for i := range sessions {
		sample := &sessions[i]
		if _, err := fmt.Fprintf(w, "%sSession timer %s: %s\n", indent, sample.Status, report.SessionTimerDetails(sample)); err != nil {
			return err
		}
		for j := range sample.Refreshes {
			refresh := &sample.Refreshes[j]
			if _, err := fmt.Fprintf(w, "%s  Refresh %s: %s\n", indent, refresh.Status, report.SessionRefreshDetails(refresh)); err != nil {
				return err
			}
		}
	}
	return nil
}

func callCheckSummary(check sipcheck.CallCheck) string {
	summary := fmt.Sprintf("%d/%d calls passed", check.PassedCalls, check.Calls)
	if check.Reason != "" {
		summary += ": " + check.Reason
	}
	return summary
}

func callFailureDetail(sample sipcheck.CallFailure) string {
	var detail strings.Builder
	fmt.Fprintf(&detail, "Call-ID %q (instance %q), expected %s: %s", sample.CallID, sample.Instance, sample.Step, sample.Reason)
	if sample.Observed != "" {
		fmt.Fprintf(&detail, "; observed %s", sample.Observed)
	}
	if sample.ElapsedMS != nil {
		fmt.Fprintf(&detail, "; elapsed %d ms", *sample.ElapsedMS)
	}
	if sample.LimitMS != nil {
		fmt.Fprintf(&detail, "; limit %d ms", *sample.LimitMS)
	}
	return detail.String()
}

func callLinkDetail(sample sipcheck.CallLegLink) string {
	outcome := "PASS"
	if !sample.Passed {
		outcome = "FAIL"
	}
	var detail strings.Builder
	fmt.Fprintf(&detail, "Link %s: outbound Call-ID %q (instance %q) -> inbound Call-ID %q (instance %q); Request-URI user %q",
		outcome, sample.OutboundCallID, sample.OutboundInstance, sample.InboundCallID, sample.InboundInstance, sample.Target)
	if sample.ElapsedMS != nil {
		fmt.Fprintf(&detail, "; elapsed %d ms", *sample.ElapsedMS)
	}
	for _, observation := range report.LinkAudioDetails(sample) {
		if observation != "" {
			detail.WriteString("; ")
			detail.WriteString(observation)
		}
	}
	for i := range sample.RoutingChecks {
		check := &sample.RoutingChecks[i]
		outcome := "PASS"
		if !check.Passed {
			outcome = "FAIL"
		}
		fmt.Fprintf(&detail, "\n    Routing %s: %s", outcome, report.RoutingHeaderDetails(check))
	}
	return detail.String()
}

func callTransferDetail(sample sipcheck.TransferEvidence) string {
	outcome := "PASS"
	if !sample.Passed {
		outcome = "FAIL"
	}
	var detail strings.Builder
	fmt.Fprintf(&detail, "Transfer %s: transferor %q via peer %q to target %q; number %q; original Call-ID %q",
		outcome, sample.Transferor, sample.Peer, sample.Target, sample.Number, sample.OriginalCallID)
	if sample.ConsultCallID != "" {
		fmt.Fprintf(&detail, "; consultation Call-ID %q", sample.ConsultCallID)
	}
	if sample.PeerCallID != "" {
		fmt.Fprintf(&detail, "; peer Call-ID %q", sample.PeerCallID)
	}
	if sample.TargetCallID != "" {
		fmt.Fprintf(&detail, "; target Call-ID %q", sample.TargetCallID)
	}
	for _, field := range report.TransferDetails(sample) {
		if field != "" {
			detail.WriteString("; ")
			detail.WriteString(field)
		}
	}
	return detail.String()
}

func callRingGroupDetail(sample sipcheck.RingGroupEvidence) string {
	outcome := "PASS"
	if !sample.Passed {
		outcome = "FAIL"
	}
	confirmation := "Not confirmed"
	if sample.CallerConfirmed {
		confirmation = "Confirmed"
	}
	var detail strings.Builder
	fmt.Fprintf(&detail, "Ring group %s: caller %q; outbound Call-ID %q; Caller confirmation (2xx / ACK): %s",
		outcome, sample.Caller, sample.OutboundCallID, confirmation)
	detail.WriteString("; Ring skew: ")
	if sample.RingSkewMS != nil {
		fmt.Fprintf(&detail, "%d ms", *sample.RingSkewMS)
	} else {
		detail.WriteString("Not measured")
	}
	if sample.LimitMS != nil {
		fmt.Fprintf(&detail, "; Skew limit: %d ms", *sample.LimitMS)
	}
	for _, branch := range sample.Branches {
		fmt.Fprintf(&detail, "\n    Branch %q: %s", branch.Instance, branch.Status)
		if branch.Winner {
			detail.WriteString("; Expected winner")
		}
		if branch.Status == "unexpected" {
			fmt.Fprintf(&detail, "; Request-URI user: %q", branch.Number)
		} else {
			fmt.Fprintf(&detail, "; Expected number: %q", branch.Number)
		}
		if branch.ObservedNumber != "" {
			fmt.Fprintf(&detail, "; Observed number: %q", branch.ObservedNumber)
		}
		if branch.CallID != "" {
			fmt.Fprintf(&detail, "; Call-ID %q", branch.CallID)
		}
		fmt.Fprintf(&detail, "; 180 Ringing: %s; INVITE ACK: %s",
			ringGroupObservation(branch.Ringing), ringGroupObservation(branch.InviteAck))
		if branch.FinalCode != 0 {
			fmt.Fprintf(&detail, "; INVITE final: %d", branch.FinalCode)
		}
		if branch.CancelCode != 0 {
			fmt.Fprintf(&detail, "; CANCEL response: %d", branch.CancelCode)
		}
		if branch.ByeCode != 0 {
			fmt.Fprintf(&detail, "; BYE response: %d", branch.ByeCode)
		}
	}
	return detail.String()
}

func ringGroupObservation(observed bool) string {
	if observed {
		return "Observed"
	}
	return "Not observed"
}

func qualityValue(value *float64, unit string) string {
	if value == nil {
		return "n/a"
	}
	return fmt.Sprintf("%.2f%s", *value, unit)
}

func (r runReport) writeJSON(w io.Writer) error {
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(r)
}

type junitCase struct {
	Name      string        `xml:"name,attr"`
	Failure   *junitFailure `xml:"failure,omitempty"`
	Skipped   *junitSkipped `xml:"skipped,omitempty"`
	SystemOut string        `xml:"system-out,omitempty"`
}

type junitFailure struct {
	Message string `xml:"message,attr"`
	Details string `xml:",chardata"`
}

type junitSkipped struct {
	Message string `xml:"message,attr"`
}

type junitSuite struct {
	XMLName  xml.Name    `xml:"testsuite"`
	Name     string      `xml:"name,attr"`
	Tests    int         `xml:"tests,attr"`
	Failures int         `xml:"failures,attr"`
	Skipped  int         `xml:"skipped,attr,omitempty"`
	Cases    []junitCase `xml:"testcase"`
}

func (r runReport) writeJUnit(w io.Writer) error {
	suite, err := r.junit()
	if err != nil {
		return err
	}
	return suite.write(w)
}

func (r runReport) junit() (junitSuite, error) {
	suite := junitSuite{Name: r.ScenarioID}
	suite.Tests = len(r.Checks) + len(r.CallChecks) + len(r.Gates) + 1
	if r.Metrics.SIPMessages != 0 {
		suite.Tests++
	}
	suite.Cases = make([]junitCase, 0, suite.Tests)
	addCase := func(name, failure, details string) {
		c := junitCase{Name: name}
		if failure != "" {
			c.Failure = &junitFailure{Message: failure, Details: details}
			suite.Failures++
		} else {
			c.SystemOut = details
		}
		suite.Cases = append(suite.Cases, c)
	}
	addCase("Scenario completed", r.Error, "")
	for _, check := range r.Checks {
		addCase(fmt.Sprintf("Received %s %d", check.Method, check.Code), check.Reason, "")
	}
	for _, check := range r.CallChecks {
		failure := ""
		if !check.Passed {
			failure = callCheckSummary(check)
		}
		var details strings.Builder
		for _, sample := range check.Failures {
			details.WriteByte('\n')
			details.WriteString(callFailureDetail(sample))
		}
		for i := range check.PRACKs {
			sample := &check.PRACKs[i]
			fmt.Fprintf(&details, "\nPRACK %s: %s", sample.Status, report.PRACKDetails(sample))
		}
		for _, sample := range check.Links {
			details.WriteByte('\n')
			details.WriteString(callLinkDetail(sample))
		}
		for _, sample := range check.Transfers {
			details.WriteByte('\n')
			details.WriteString(callTransferDetail(sample))
		}
		for _, sample := range check.RingGroups {
			details.WriteByte('\n')
			details.WriteString(callRingGroupDetail(sample))
		}
		if len(check.Sessions) != 0 {
			details.WriteByte('\n')
			if err := writeSessionEvidence(&details, check.Sessions, ""); err != nil {
				return junitSuite{}, err
			}
		}
		addCase(check.Rule, failure, details.String())
	}
	var protocolDetails strings.Builder
	if r.Metrics.SIPMessages != 0 {
		protocolDetails.WriteString(protocolSummary(r.Metrics, len(r.ProtocolChecks)))
		for _, problem := range r.ProtocolChecks {
			protocolDetails.WriteByte('\n')
			protocolDetails.WriteString(protocolProblemDetail(problem))
		}
	}
	for _, gate := range r.Gates {
		details := ""
		if gate.Metric == "problems" && !gate.Passed {
			details = protocolDetails.String()
		}
		addCase(fmt.Sprintf("Gate %s%s%g", gate.Metric, gate.Operator, gate.Limit), gate.Reason, details)
	}
	if r.Metrics.SIPMessages != 0 {
		addCase("SIP/SDP checks", "", protocolDetails.String())
	}
	return suite, nil
}

func (s junitSuite) write(w io.Writer) error {
	if _, err := io.WriteString(w, xml.Header); err != nil {
		return err
	}
	enc := xml.NewEncoder(w)
	enc.Indent("", "  ")
	return enc.Encode(s)
}

func writeReportFile(path string, write func(io.Writer) error) error {
	if path == "" {
		return nil
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	if err := errors.Join(write(f), f.Close()); err != nil {
		return fmt.Errorf("write %s: %w", path, errors.Join(err, os.Remove(path)))
	}
	return nil
}
