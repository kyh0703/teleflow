package report

import "teleflow/internal/app/execution/sipcheck"

type runSummary struct {
	Passed, Total int
	Response      *sipcheck.Check
	Call          *sipcheck.CallCheck
	CallIndex     int
	Gate          *sipcheck.GateCheck
	GateIndex     int
}

func summarize(r *HTML) runSummary {
	s := runSummary{Total: len(r.Checks) + len(r.CallChecks) + len(r.Gates)}
	for i := range r.Checks {
		if r.Checks[i].Passed {
			s.Passed++
		} else if s.Response == nil {
			s.Response = &r.Checks[i]
		}
	}
	for i := range r.CallChecks {
		if r.CallChecks[i].Passed {
			s.Passed++
		} else if s.Call == nil {
			s.Call, s.CallIndex = &r.CallChecks[i], i
		}
	}
	for i := range r.Gates {
		if r.Gates[i].Passed {
			s.Passed++
		} else if s.Gate == nil {
			s.Gate, s.GateIndex = &r.Gates[i], i
		}
	}
	return s
}

func hasEvidence(evidence map[string][]sipcheck.Message, method string) bool {
	_, ok := evidence[method]
	return ok
}

func gateUnit(metric string) string {
	switch metric {
	case "asr", "loss":
		return "%"
	case "p95", "jitter":
		return " ms"
	default:
		return ""
	}
}

const summaryHTML = `{{define "summary"}}
{{$summary := summarize .}}
<header>
  <div class="masthead">
    <div class="label">TeleFlow · SIP regression</div>
    <span class="badge verdict {{if eq .Result "PASS"}}pass{{else if eq .Result "STOPPED"}}stopped{{else}}fail{{end}}">{{.Result}}</span>
  </div>
  <h1>{{.Scenario}}</h1>
  <div class="meta muted"><span>Execution: <code>{{.Execution}}</code></span>{{with .LogRunID}}<span>Log run: <code>{{.}}</code></span>{{end}}</div>
  <div class="scope">
    {{if $summary.Total}}<strong>{{$summary.Passed}} of {{$summary.Total}} checks passed</strong>
    {{with .Checks}}<a href="#checks">Response checks: {{len .}}</a>{{end}}
    {{with .CallChecks}}<a href="#call-checks">Call rules: {{len .}}</a>{{end}}
    {{with .Gates}}<a href="#thresholds">Thresholds: {{len .}}</a>{{end}}
    {{else}}<strong>Execution only</strong><span class="muted">No response checks, call rules or thresholds configured.</span>{{end}}
    {{with .CallEvidence}}{{if .Calls}}<a href="#sip-calls">SIP calls</a>{{end}}{{end}}
  </div>
  {{if ne .Execution "completed"}}<p><strong>Partial run.</strong> Observations may be incomplete. Run the scenario to completion before comparing results.</p>{{end}}
  {{with .Error}}<p class="execution-error {{if eq $.Result "STOPPED"}}stopped{{else}}fail{{end}}">{{.}}</p>{{end}}
</header>
{{if lt $summary.Passed $summary.Total}}
<section class="review" aria-labelledby="review">
  <h2 id="review">First unmet check in each category</h2>
  <dl>
    {{with $summary.Response}}<div>
      <dt>Response</dt>
      <dd>{{template "response-observation" .}}
        {{if not .ObservedCodes}}Check the destination and whether the request was sent.{{end}}
        {{if hasEvidence $.Evidence .Method}}<a href="#sip-{{.Method}}">Inspect {{.Method}} messages</a>{{else}}<a href="#checks">Review response checks</a>{{end}}
      </dd>
    </div>{{end}}
    {{with $summary.Call}}<div>
      <dt>Call rule</dt>
      <dd>{{if .Failures}}{{with index .Failures 0}}
        {{with .CallID}}Call-ID <code>{{.}}</code> · {{end}}{{with .Step}}Expected <code>{{.}}</code> · {{end}}{{.Reason}}
        {{with .Observed}} · observed <code>{{.}}</code>{{end}}{{with .ElapsedMS}} · elapsed {{.}} ms{{end}}{{with .LimitMS}} · limit {{.}} ms{{end}}
      {{end}}{{else}}{{.Rule}}{{with .Reason}} · {{.}}{{end}}{{end}}
        <a href="#call-rule-{{$summary.CallIndex}}">Review the call rule and samples</a>
      </dd>
    </div>{{end}}
    {{with $summary.Gate}}<div>
      <dt>Threshold</dt>
      <dd><a href="#gate-{{$summary.GateIndex}}"><code>{{template "threshold" .}}</code></a> · {{template "gate-value" .}}.
        {{if eq .Metric "problems"}}{{if $.Metrics.SIPMessages}}<a href="#protocol-checks">Inspect SIP and SDP problems</a>{{else}}Check that SIP messages were captured.{{end}}
        {{else if eq .Metric "loss" "jitter" "mos"}}{{with .Reason}}{{.}}. {{end}}<a href="#rtp-metrics">Check inbound RTP and eligible capture windows</a>
        {{else if eq .Metric "asr"}}Check initial outbound INVITEs for a 2xx response.
        {{else if eq .Metric "p95"}}Compare request times with the first matching final responses.
        {{else if eq .Metric "tls-reconnects"}}Check for a new TLS connection to the same peer after disconnecting.{{end}}
      </dd>
    </div>{{end}}
  </dl>
</section>
{{end}}
{{end}}
{{define "response-observation"}}{{if .Reason}}{{.Reason}}{{else if .Passed}}Received <code>{{.Code}}</code>{{else}}Expected <code>{{.Method}} {{.Code}}</code> · {{if .ObservedCodes}}received codes {{.ObservedCodes}}{{else}}no received {{.Method}} responses{{end}}{{end}}{{end}}
{{define "threshold"}}{{.Metric}}{{.Operator}}{{.Limit}}{{gateUnit .Metric}}{{end}}
{{define "gate-value"}}{{if .Actual}}Observed {{if eq .Metric "problems" "tls-reconnects"}}{{metric .Actual 0}}{{else}}{{metric .Actual 2}}{{gateUnit .Metric}}{{end}}{{else}}No samples{{end}}{{end}}`
