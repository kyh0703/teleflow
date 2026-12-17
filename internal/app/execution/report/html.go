package report

import (
	"cmp"
	"fmt"
	"html/template"
	"io"
	"strconv"
	"strings"
	"sync"

	"teleflow/internal/app/execution/sipcheck"
)

type HTML struct {
	LogRunID       string
	Scenario       string
	Result         string
	Execution      string
	Error          string
	Checks         []sipcheck.Check
	CallChecks     []sipcheck.CallCheck
	Metrics        sipcheck.Metrics
	Gates          []sipcheck.GateCheck
	Evidence       map[string][]sipcheck.Message
	ProtocolChecks []sipcheck.ProtocolProblem
	CallEvidence   *CallEvidence
}

func (r HTML) Write(w io.Writer) error {
	return htmlReportTemplate().Execute(w, &r)
}

func LinkAudioDetails(link sipcheck.CallLegLink) [4]string {
	var details [4]string
	details[0], details[1] = linkDirectionAudioDetails("outbound", link.InboundInstance, link.OutboundInstance, link.OutboundAudio, link.OutboundResume)
	details[2], details[3] = linkDirectionAudioDetails("inbound", link.OutboundInstance, link.InboundInstance, link.InboundAudio, link.InboundResume)
	return details
}

func RoutingHeaderDetails(sample *sipcheck.RoutingHeaderEvidence) string {
	direction := "RX"
	if sample.Direction == "sent" {
		direction = "TX"
	}
	status := sample.Status
	switch status {
	case "matched":
		status = "Matched"
	case "missing":
		status = "Field absent"
	case "malformed":
		status = "Malformed field"
	case "unavailable":
		status = "Not captured"
	case "mismatch":
		status = "Value mismatch"
	case "unexpected":
		status = "Unexpected field"
	}

	var detail strings.Builder
	fmt.Fprintf(&detail, "%s %s %s · %s", direction, sample.Field, sample.Operator, status)
	if sample.Expected != "" {
		fmt.Fprintf(&detail, " · Expected: %q", sample.Expected)
	}
	fmt.Fprintf(&detail, " · Observed %s: ", direction)
	switch {
	case len(sample.Observed) != 0:
		fmt.Fprintf(&detail, "%q", sample.Observed)
	case sample.Operator == "ABSENT" && sample.Passed:
		detail.WriteString("Field absent")
	default:
		detail.WriteString("—")
	}
	if sample.Operator == "SAME" {
		detail.WriteString(" · Compared TX: ")
		if len(sample.Compared) != 0 {
			fmt.Fprintf(&detail, "%q", sample.Compared)
		} else {
			detail.WriteString("—")
		}
	}
	return detail.String()
}

func linkDirectionAudioDetails(leg, source, destination string, audio *sipcheck.ConnectedAudioEvidence, resume *sipcheck.ResumeAudioEvidence) (string, string) {
	var resumeDetail, audioDetail string
	label := "Audio to "
	if resume != nil {
		resumeDetail = resumeAudioDetail(leg, source, destination, resume)
		label = "Post-resume audio to "
	}
	if audio != nil {
		audioDetail = connectedAudioDetail(label+leg+" leg", source, destination, audio)
	}
	return resumeDetail, audioDetail
}

func resumeAudioDetail(leg, source, destination string, resume *sipcheck.ResumeAudioEvidence) string {
	status := string(resume.Status)
	switch status {
	case "not-held":
		status = "Hold not confirmed"
	case "not-resumed":
		status = "Resume not confirmed"
	case "ambiguous-dialog":
		status = "Ambiguous dialog"
	case "unmeasured":
		status = "Post-resume audio not measured"
	case "audio-failed":
		status = "Audio did not recover"
	case "late":
		status = "Recovered late"
	case "recovered":
		status = "Recovered"
	case "unavailable-timing":
		status = "Recovery timing unavailable"
	}
	var detail strings.Builder
	fmt.Fprintf(&detail, "Resume audio to %s leg (%q → %q): %s", leg, source, destination, status)
	if resume.HoldOffer != "" || resume.HoldAnswer != "" {
		fmt.Fprintf(&detail, " · Hold SDP (offer / answer): %s / %s", cmp.Or(string(resume.HoldOffer), "—"), cmp.Or(string(resume.HoldAnswer), "—"))
	}
	if resume.ResumeOffer != "" || resume.ResumeAnswer != "" {
		fmt.Fprintf(&detail, " · Resume SDP (offer / answer): %s / %s", cmp.Or(string(resume.ResumeOffer), "—"), cmp.Or(string(resume.ResumeAnswer), "—"))
	}
	if resume.ElapsedMS != nil {
		fmt.Fprintf(&detail, " · Local resume ACK to third non-silent packet: %d ms", *resume.ElapsedMS)
	}
	if resume.LimitMS != nil {
		fmt.Fprintf(&detail, " · Recovery limit: %d ms", *resume.LimitMS)
	}
	return detail.String()
}

func NATStatus(status string) string {
	switch status {
	case "missing-attempt":
		return "Outbound INVITE not observed"
	case "not-registered":
		return "Receiver registration not confirmed"
	case "translation-unproven":
		return "NAT translation not proven"
	case "no-inbound-invite":
		return "Inbound INVITE not observed"
	case "wrong-inbound":
		return "Inbound INVITE did not match"
	case "unconfirmed":
		return "Call not confirmed on both legs"
	case "audio-failed":
		return "Two-way audio not verified"
	case "passed":
		return "NAT and two-way audio verified"
	default:
		return status
	}
}

func NATDetails(sample *sipcheck.NATEvidence) [4]string {
	inboundLabel := "inbound leg"
	if sample.InboundCallID == "" {
		inboundLabel = "receiver"
	}
	return [4]string{
		natLegDetail("Outbound leg", sample.OutboundInstance, sample.OutboundCallID) + " → " +
			natLegDetail(inboundLabel, sample.InboundInstance, sample.InboundCallID),
		natRegistrationDetail(sample.Registration),
		natMediaDetail("Audio to outbound leg", sample.InboundInstance, sample.OutboundInstance, sample.OutboundMedia),
		natMediaDetail("Audio to inbound leg", sample.OutboundInstance, sample.InboundInstance, sample.InboundMedia),
	}
}

func natLegDetail(label, instance, callID string) string {
	if callID != "" {
		return fmt.Sprintf("%s %q (Call-ID %q)", label, instance, callID)
	}
	if instance != "" {
		return fmt.Sprintf("%s %q", label, instance)
	}
	return label + " not observed"
}

func natRegistrationDetail(registration *sipcheck.NATRegistrationEvidence) string {
	if registration == nil {
		return "Receiver REGISTER: Not observed"
	}
	status := registration.Status
	switch status {
	case "translated":
		status = "Address translated"
	case "unchanged":
		status = "Address unchanged"
	case "unobserved":
		status = "Mapping comparison inconclusive"
	}
	var detail strings.Builder
	fmt.Fprintf(&detail, "Receiver REGISTER: %s · Call-ID %q", status, registration.CallID)
	if registration.Contact != "" {
		fmt.Fprintf(&detail, " · Contact: %q", registration.Contact)
	}
	if registration.SentBy != "" {
		fmt.Fprintf(&detail, " · Via sent-by: %s", registration.SentBy)
	}
	if registration.LocalSocket != "" {
		fmt.Fprintf(&detail, " · Local UDP socket: %s", registration.LocalSocket)
	}
	if registration.Mapped != "" {
		fmt.Fprintf(&detail, " · Mapped address: %s", registration.Mapped)
	}
	return detail.String()
}

func natMediaDetail(label, source, destination string, media *sipcheck.NATMediaEvidence) string {
	var detail strings.Builder
	detail.WriteString(label)
	if source != "" && destination != "" {
		fmt.Fprintf(&detail, " (%q → %q)", source, destination)
	}
	detail.WriteString(": ")
	var audio *sipcheck.ConnectedAudioEvidence
	if media != nil && media.Audio.Status != "not-measured" {
		audio = &media.Audio
	}
	writeConnectedAudioSummary(&detail, audio)
	if media != nil {
		if media.ExpectedSource != "" {
			fmt.Fprintf(&detail, " · Expected RTP source: %s", media.ExpectedSource)
		}
		if media.UnexpectedSource != "" {
			fmt.Fprintf(&detail, " · Unexpected RTP source: %s", media.UnexpectedSource)
		}
	}
	detail.WriteString(" · Unexpected RTP packets: ")
	if media != nil && media.UnexpectedPackets != nil {
		fmt.Fprint(&detail, *media.UnexpectedPackets)
	} else {
		detail.WriteString("Not measured")
	}
	return detail.String()
}

func TransferDetails(sample sipcheck.TransferEvidence) [7]string {
	connection := "Not confirmed"
	if sample.Connected {
		connection = "Confirmed on both sides"
	}
	consultCleanup := ""
	if sample.ConsultClosed != nil {
		consultCleanup = "Consultation dialog BYE cleanup: " + transferClosure(*sample.ConsultClosed)
	}
	return [7]string{
		transferCodeDetail("REFER acceptance", sample.ReferCode),
		transferCodeDetail("Final NOTIFY sipfrag", sample.NotifyCode),
		"Peer–target connection: " + connection,
		connectedAudioDetail("RTP received by peer", sample.Target, sample.Peer, sample.PeerAudio),
		connectedAudioDetail("RTP received by target", sample.Peer, sample.Target, sample.TargetAudio),
		"Original dialog BYE cleanup: " + transferClosure(sample.OriginalClosed),
		consultCleanup,
	}
}

func PRACKDetails(sample *sipcheck.PRACKEvidence) string {
	var detail strings.Builder
	fmt.Fprintf(&detail, "Instance %q", sample.Instance)
	if sample.CallID != "" {
		fmt.Fprintf(&detail, "; Call-ID %q", sample.CallID)
	}
	if sample.ToTag != "" {
		fmt.Fprintf(&detail, "; To-tag %q", sample.ToTag)
	}
	provisional := "Provisional response"
	if sample.Status == "missing-provisional" {
		provisional = "Expected provisional response"
	}
	fmt.Fprintf(&detail, "; %s: %s INVITE %d; INVITE CSeq: %d", provisional, sample.Direction, sample.ProvisionalCode, sample.InviteCSeq)
	if sample.RSeq != 0 {
		fmt.Fprintf(&detail, "; RSeq: %d", sample.RSeq)
	}
	if sample.RackRSeq != 0 || sample.RackCSeq != nil || sample.RackMethod != "" {
		rseq, cseq := "—", "—"
		if sample.RackRSeq != 0 {
			rseq = strconv.FormatUint(uint64(sample.RackRSeq), 10)
		}
		if sample.RackCSeq != nil {
			cseq = strconv.FormatUint(uint64(*sample.RackCSeq), 10)
		}
		fmt.Fprintf(&detail, "; RAck: %s %s %s", rseq, cseq, cmp.Or(sample.RackMethod, "—"))
	}
	if sample.PRACKCode != 0 {
		fmt.Fprintf(&detail, "; PRACK response: %d", sample.PRACKCode)
	}
	fmt.Fprintf(&detail, "; Provisional retransmissions: %d", sample.Retransmissions)
	if sample.ElapsedMS != nil {
		fmt.Fprintf(&detail, "; Elapsed: %d ms", *sample.ElapsedMS)
	}
	if sample.LimitMS != nil {
		fmt.Fprintf(&detail, "; Limit: %d ms", *sample.LimitMS)
	}
	return detail.String()
}

func SessionTimerDetails(sample *sipcheck.SessionTimerEvidence) string {
	var detail strings.Builder
	fmt.Fprintf(&detail, "Instance %q", sample.Instance)
	if sample.CallID != "" {
		fmt.Fprintf(&detail, "; Call-ID %q", sample.CallID)
	}
	if sample.ToTag != "" {
		fmt.Fprintf(&detail, "; To-tag %q", sample.ToTag)
	}
	fmt.Fprintf(&detail, "; Initial INVITE: %s INVITE", sample.Direction)
	if sample.SessionExpires != 0 {
		fmt.Fprintf(&detail, "; Initial Session-Expires: %d s", sample.SessionExpires)
	}
	if sample.InitialRefresher != "" {
		fmt.Fprintf(&detail, "; Initial refresher: %s", sessionRefresher(sample.Direction, sample.InitialRefresher))
	}
	fmt.Fprintf(&detail, "; 422 responses: %d", sample.Rejects422)
	if sample.MinSE != 0 {
		fmt.Fprintf(&detail, "; Min-SE: %d s", sample.MinSE)
	}
	fmt.Fprintf(&detail, "; Completed refresh cycles: %d; Session expiry: ", sample.Cycles)
	if !sample.Expired {
		detail.WriteString("not ")
	}
	detail.WriteString("observed")
	if sample.ByeCode != 0 {
		fmt.Fprintf(&detail, "; BYE response: %d", sample.ByeCode)
	}
	if sample.ByeElapsedMS != nil {
		fmt.Fprintf(&detail, "; Expiry BYE elapsed: %d ms", *sample.ByeElapsedMS)
	}
	return detail.String()
}

func SessionRefreshDetails(sample *sipcheck.SessionRefreshEvidence) string {
	var detail strings.Builder
	fmt.Fprintf(&detail, "%s %s; CSeq: %d", sample.Direction, sample.Method, sample.CSeq)
	if sample.ResponseCode != 0 {
		fmt.Fprintf(&detail, "; Final response: %d", sample.ResponseCode)
	}
	if sample.ElapsedMS != nil {
		fmt.Fprintf(&detail, "; Refresh elapsed: %d ms", *sample.ElapsedMS)
	}
	if sample.DeadlineMS != nil {
		fmt.Fprintf(&detail, "; Refresh deadline: %d ms", *sample.DeadlineMS)
	}
	if sample.SessionExpires != 0 {
		fmt.Fprintf(&detail, "; Refresh Session-Expires: %d s", sample.SessionExpires)
	}
	if sample.Refresher != "" {
		fmt.Fprintf(&detail, "; Refresher: %s", sessionRefresher(sample.Direction, sample.Refresher))
	}
	return detail.String()
}

func sessionRefresher(direction, role string) string {
	switch {
	case direction == "sent" && role == "uac", direction == "received" && role == "uas":
		return "Local (" + role + ")"
	case direction == "received" && role == "uac", direction == "sent" && role == "uas":
		return "Peer (" + role + ")"
	default:
		return role
	}
}

func transferCodeDetail(label string, code int) string {
	if code == 0 {
		return label + ": Not observed"
	}
	return label + ": " + strconv.Itoa(code)
}

func transferClosure(closed bool) string {
	if closed {
		return "Closed"
	}
	return "Not confirmed closed"
}

func connectedAudioDetail(label, source, destination string, audio *sipcheck.ConnectedAudioEvidence) string {
	var detail strings.Builder
	fmt.Fprintf(&detail, "%s (%q → %q): ", label, source, destination)
	writeConnectedAudioSummary(&detail, audio)
	return detail.String()
}

func callAudioSummary(audio sipcheck.ConnectedAudioEvidence) string {
	var detail strings.Builder
	writeConnectedAudioSummary(&detail, &audio)
	return detail.String()
}

func writeConnectedAudioSummary(detail *strings.Builder, audio *sipcheck.ConnectedAudioEvidence) {
	if audio == nil {
		detail.WriteString("Not measured")
		return
	}
	status := audio.Status
	switch status {
	case "audible":
		status = "Audible"
	case "silent":
		status = "Silent"
	case "no-rtp":
		status = "No RTP"
	case "not-measured":
		status = "Not measured"
	case "insufficient-audio":
		status = "Insufficient audio"
	case "unsupported-codec":
		status = "Unsupported codec"
	}
	fmt.Fprintf(detail, "%s · Windows: %d · Best window: %d non-silent / %d audio packets",
		status, audio.Windows, audio.NonSilentPackets, audio.AudioPackets)
}

var htmlReportTemplate = sync.OnceValue(func() *template.Template {
	return template.Must(template.New("sip-report").Funcs(template.FuncMap{
		"metric": func(value *float64, decimals int) string {
			return strconv.FormatFloat(*value, 'f', decimals, 64)
		},
		"summarize":             summarize,
		"hasEvidence":           hasEvidence,
		"gateUnit":              gateUnit,
		"linkAudioDetails":      LinkAudioDetails,
		"routingHeaderDetails":  RoutingHeaderDetails,
		"natStatus":             NATStatus,
		"natDetails":            NATDetails,
		"transferDetails":       TransferDetails,
		"prackDetails":          PRACKDetails,
		"sessionTimerDetails":   SessionTimerDetails,
		"sessionRefreshDetails": SessionRefreshDetails,
		"callAudioSummary":      callAudioSummary,
		"callFilterHash":        callFilterHash,
		"callFilter":            func() template.JS { return callFilterScript },
	}).Parse(htmlReport + summaryHTML + callEvidenceHTML))
})

const htmlReport = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'{{with .CallEvidence}}{{if .Calls}}; script-src 'sha256-{{callFilterHash}}'{{end}}{{end}}">
<title>TeleFlow SIP report · {{.Scenario}}</title>
<style>` + reportStyles + `</style>
</head>
<body>
<main>
{{template "summary" .}}
<section aria-labelledby="metrics" class="plate">
  <h2 id="metrics">SIP metrics</h2>
  {{with .Metrics}}<dl class="metrics">
    <div><dt>Outbound calls</dt><dd>{{.Answered}} / {{.Attempted}}<small>Answered / attempted</small></dd></div>
    <div><dt>Answer rate (ASR)</dt><dd>{{if .ASR}}{{metric .ASR 2}}%{{else}}No samples{{end}}<small>Initial INVITEs</small></dd></div>
    <div><dt>Final response · p95</dt><dd>{{if .P95}}{{metric .P95 0}} ms{{else}}No samples{{end}}<small>Matched samples: {{.ResponseSamples}}</small></dd></div>
    <div><dt>{{if .SIPMessages}}<a href="#protocol-checks">SIP / SDP problems</a>{{else}}SIP / SDP problems{{end}}</dt>
      <dd>{{if .SIPMessages}}{{.SIPProblems}}{{else}}No samples{{end}}<small>Messages checked: {{.SIPMessages}}</small></dd>
    </div>
  </dl>{{end}}
</section>
<section aria-labelledby="rtp-metrics" class="plate">
  <h2 id="rtp-metrics">Inbound RTP · G.711</h2>
  {{with .Metrics.RTP}}
    {{if eq .Windows 0}}<p class="muted">No capture windows recorded.</p>
    {{else if eq .Received 0}}<p class="muted">No inbound G.711 packets were captured. Capture windows: {{.Windows}}.</p>
    {{else}}
      <dl class="metrics">
        <div><dt>Packets</dt><dd>{{.Received}} / {{.Lost}}<small>Received / lost</small></dd></div>
        <div><dt>Packet loss</dt><dd>{{if .LossPercent}}{{metric .LossPercent 2}}%{{else}}No samples{{end}}<small>Eligible windows: {{.LossWindows}}/{{.Windows}}</small></dd></div>
        <div><dt>Peak jitter</dt><dd>{{if .JitterMS}}{{metric .JitterMS 2}} ms{{else}}No samples{{end}}<small>Eligible windows: {{.JitterWindows}}/{{.Windows}}</small></dd></div>
        <div><dt>Min. estimated MOS · loss only</dt><dd>{{if .MOS}}{{metric .MOS 2}}{{else}}No samples{{end}}<small>Eligible windows: {{.MOSWindows}}/{{.Windows}}</small></dd></div>
      </dl>
    {{end}}
  {{end}}
</section>
{{with .Gates}}<section class="plate" aria-labelledby="thresholds">
  <h2 id="thresholds">Thresholds</h2>
  <div class="scroll"><table>
    <thead><tr><th scope="col">Threshold</th><th scope="col">Result</th><th scope="col">Observation</th></tr></thead>
    <tbody>{{range $i, $gate := .}}<tr id="gate-{{$i}}" tabindex="-1">
      <th scope="row"><code>{{template "threshold" .}}</code></th>
      <td>{{if .Passed}}<span class="badge pass">PASS</span>{{else}}<span class="badge fail">FAIL</span>{{end}}</td>
      <td class="check-detail">{{template "gate-value" .}}{{with .Reason}} · {{.}}{{end}}</td>
    </tr>{{end}}</tbody>
  </table></div>
</section>{{end}}
<section aria-labelledby="checks">
  <h2 id="checks">Response checks</h2>
  {{if .Checks}}<div class="plate scroll">
  <table>
    <thead><tr><th scope="col">Expected</th><th scope="col">Result</th><th scope="col">Observation</th></tr></thead>
    <tbody>{{range .Checks}}<tr>
      <th scope="row" class="method">{{if hasEvidence $.Evidence .Method}}<a href="#sip-{{.Method}}"><code>{{.Method}} {{.Code}}</code></a>{{else}}<code>{{.Method}} {{.Code}}</code>{{end}}</th>
      <td>{{if .Passed}}<span class="badge pass">PASS</span>{{else}}<span class="badge fail">FAIL</span>{{end}}</td>
      <td class="check-detail">{{template "response-observation" .}}</td>
    </tr>{{end}}</tbody>
  </table>
  </div>{{else}}<p class="muted">No response checks were configured for this run.</p>{{end}}
</section>
{{with .CallChecks}}<section aria-labelledby="call-checks">
  <h2 id="call-checks">Call checks</h2>
  {{range $i, $rule := .}}<article class="plate" id="call-rule-{{$i}}" tabindex="-1">
    <h3><code>{{.Rule}}</code></h3>
    <p>{{if .Passed}}<span class="badge pass">PASS</span>{{else}}<span class="badge fail">FAIL</span>{{end}} {{.PassedCalls}}/{{.Calls}} calls passed{{with .Reason}} · {{.}}{{end}}</p>
    {{with .Failures}}<ul>
      {{range .}}<li><p>Call-ID <code>{{.CallID}}</code> (instance <code>{{.Instance}}</code>) · expected <code>{{.Step}}</code>
        {{with .Observed}} · observed <code>{{.}}</code>{{end}}{{with .ElapsedMS}} · elapsed {{.}} ms{{end}}{{with .LimitMS}} · limit {{.}} ms{{end}} · {{.Reason}}</p></li>{{end}}
    </ul>{{end}}
    {{with .Audio}}<h3>Receive audio samples</h3><ul>
      {{range .}}<li><p>Call-ID <code>{{.CallID}}</code> (instance <code>{{.Instance}}</code>) · {{callAudioSummary .Audio}}</p></li>{{end}}
    </ul>{{end}}
    {{with .PRACKs}}<h3>PRACK samples</h3><ul>
      {{range .}}<li><p><span class="badge {{if eq .Status "acknowledged"}}pass{{else}}fail{{end}}">{{.Status}}</span>
        {{prackDetails .}}</p></li>{{end}}
    </ul>{{end}}{{with .Sessions}}<h3>Session timer samples</h3><ul>
      {{range .}}<li><p><span class="badge {{if or (eq .Status "refreshed") (eq .Status "expired")}}pass{{else}}fail{{end}}">{{.Status}}</span>
        {{sessionTimerDetails .}}</p>
        {{with .Refreshes}}<ul aria-label="Refresh samples">
          {{range .}}<li><p><span class="badge {{if eq .Status "refreshed"}}pass{{else}}fail{{end}}">{{.Status}}</span>
            {{sessionRefreshDetails .}}</p></li>{{end}}
        </ul>{{end}}
      </li>{{end}}
    </ul>{{end}}
    {{with .Links}}<h3>Link samples</h3><ul>
      {{range .}}<li><p>{{if .Passed}}<span class="badge pass">PASS</span>{{else}}<span class="badge fail">FAIL</span>{{end}}
        Outbound Call-ID <code>{{.OutboundCallID}}</code> (instance <code>{{.OutboundInstance}}</code>) &rarr;
        inbound Call-ID <code>{{.InboundCallID}}</code> (instance <code>{{.InboundInstance}}</code>)
        · Request-URI user {{with .Target}}<code>{{.}}</code>{{else}}—{{end}}{{with .ElapsedMS}} · elapsed {{.}} ms{{end}}</p>
        {{range linkAudioDetails .}}{{with .}}<p class="muted">{{.}}</p>{{end}}{{end}}{{with .RoutingChecks}}
        <p class="muted"><strong>Routing and header checks</strong></p>
        <ul aria-label="Routing and header checks">
          {{range .}}<li><p>{{if .Passed}}<span class="badge pass">PASS</span>{{else}}<span class="badge fail">FAIL</span>{{end}}
            {{routingHeaderDetails .}}</p></li>{{end}}
        </ul>{{end}}
      </li>{{end}}
    </ul>{{end}}
    {{with .NATs}}<h3>NAT samples</h3><ul>
      {{range .}}<li>
        <p><span class="badge {{if .Passed}}pass{{else}}fail{{end}}">{{natStatus .Status}}</span></p>
        {{range natDetails .}}<p class="muted">{{.}}</p>{{end}}
      </li>{{end}}
    </ul>{{end}}
    {{with .Transfers}}<h3>Transfer samples</h3><ul>
      {{range .}}<li><p>{{if .Passed}}<span class="badge pass">PASS</span>{{else}}<span class="badge fail">FAIL</span>{{end}}
        Transferor <code>{{.Transferor}}</code> via peer <code>{{.Peer}}</code> to target <code>{{.Target}}</code> · Number <code>{{.Number}}</code></p>
        <p class="muted">Original Call-ID {{with .OriginalCallID}}<code>{{.}}</code>{{else}}—{{end}}
          {{with .ConsultCallID}} · Consultation Call-ID <code>{{.}}</code>{{end}}
          {{with .PeerCallID}} · Peer Call-ID <code>{{.}}</code>{{end}}
          {{with .TargetCallID}} · Target Call-ID <code>{{.}}</code>{{end}}</p>
        {{range transferDetails .}}{{with .}}<p class="muted">{{.}}</p>{{end}}{{end}}
      </li>{{end}}
    </ul>{{end}}{{with .RingGroups}}<h3>Ring group samples</h3><ul>
      {{range .}}<li><p>{{if .Passed}}<span class="badge pass">PASS</span>{{else}}<span class="badge fail">FAIL</span>{{end}}
        Caller <code>{{.Caller}}</code> · Outbound Call-ID <code>{{.OutboundCallID}}</code>
        · Caller confirmation (2xx / ACK): {{if .CallerConfirmed}}Confirmed{{else}}Not confirmed{{end}}
        · Ring skew: {{with .RingSkewMS}}{{.}} ms{{else}}Not measured{{end}}{{with .LimitMS}} · Skew limit: {{.}} ms{{end}}</p>
        <ul>{{range .Branches}}<li>
          <p><strong>{{.Instance}}</strong> · <code>{{.Status}}</code>{{if .Winner}} · Expected winner{{end}}
            · {{if eq .Status "unexpected"}}Request-URI user{{else}}Expected number{{end}}: {{with .Number}}<code>{{.}}</code>{{else}}—{{end}}
            {{with .ObservedNumber}} · Observed number: <code>{{.}}</code>{{end}}
            {{with .CallID}} · Call-ID <code>{{.}}</code>{{end}}</p>
          <p class="muted">180 Ringing: {{if .Ringing}}Observed{{else}}Not observed{{end}} · INVITE ACK: {{if .InviteAck}}Observed{{else}}Not observed{{end}}
            {{with .FinalCode}} · INVITE final: {{.}}{{end}}{{with .CancelCode}} · CANCEL response: {{.}}{{end}}{{with .ByeCode}} · BYE response: {{.}}{{end}}</p>
        </li>{{end}}</ul>
      </li>{{end}}
    </ul>{{end}}
  </article>{{end}}
</section>{{end}}
{{if .Metrics.SIPMessages}}<section aria-labelledby="protocol-checks" class="plate">
  <h2 id="protocol-checks">SIP and SDP checks</h2>
  <p>{{.Metrics.SIPProblems}} problems ({{len .ProtocolChecks}} kinds) in {{.Metrics.SIPMessages}} messages. Each message was checked against RFC 3261, RFC 4566 and the RFC 3264 offer/answer rules.</p>
  {{if .Metrics.ProtocolKindsDropped}}<p class="muted">{{.Metrics.ProtocolKindsDropped}} more kinds not listed</p>{{end}}
  <p class="muted">Problems affect the verdict only when a configured problem threshold fails.</p>
  {{with .ProtocolChecks}}<div class="scroll"><table>
    <thead><tr><th scope="col">Direction</th><th scope="col">Message</th><th scope="col">Problem</th><th scope="col">Count</th><th scope="col">First Call-ID</th></tr></thead>
    <tbody>{{range .}}<tr>
      <td>{{.Direction}}</td><td><code>{{.Message}}</code></td><td>{{.Problem}}{{with .Example}}<p class="muted">Example: <code>{{.}}</code></p>{{end}}</td><td>{{.Count}}</td>
      <td class="call">{{with .CallID}}<code>{{.}}</code>{{else}}—{{end}}</td>
    </tr>{{end}}</tbody>
  </table></div>{{end}}
</section>{{end}}
{{with .Evidence}}<section class="evidence" aria-labelledby="message-evidence">
  <h2 id="message-evidence">SIP message evidence</h2>
  <p class="muted">First sent request and first received message for each response code, grouped by method. Raw headers and bodies are not included.</p>
  {{range $method, $group := .}}<article class="plate" id="sip-{{$method}}" tabindex="-1">
    <h3><code>{{$method}}</code></h3>
    {{with $group}}<div class="scroll"><table>
      <thead><tr><th scope="col">Time (UTC)</th><th scope="col">Direction</th><th scope="col">Message</th><th scope="col">Instance</th><th scope="col">Call-ID</th></tr></thead>
      <tbody>{{range .}}<tr>
        <td>{{with .Time}}<time datetime="{{.}}">{{.}}</time>{{else}}—{{end}}</td>
        <td>{{.Direction}}</td><td>{{if .Code}}<code>{{.Code}}{{with .Reason}} {{.}}{{end}}</code>{{else}}<code>{{$method}}</code> request{{end}}</td>
        <td class="call">{{if .Instance}}{{.Instance}}{{else}}—{{end}}</td><td class="call">{{if .CallID}}<code>{{.CallID}}</code>{{else}}—{{end}}</td>
      </tr>{{end}}</tbody>
    </table></div>{{else}}<p class="muted">No SIP message evidence was observed for this method.</p>{{end}}
  </article>{{end}}
</section>{{end}}
{{with .CallEvidence}}{{template "call-evidence" .}}{{end}}
</main>
</body>
</html>
`
