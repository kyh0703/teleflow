package report

import (
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"html/template"
)

type CallEvidence struct {
	Calls             []CallLadder
	Limited           bool
	CaptureIncomplete bool
}

type CallLadder struct {
	ID, From, To string
	CallLifecycle
	CheckFailed          bool
	ForkSelectionUnknown bool
	Reason               string
	Steps                []CallStep
	Open                 bool
}

type CallLifecycle struct {
	FinalCode         int  `json:"finalCode,omitempty"`
	Answered          bool `json:"answered"`
	Cancelled         bool `json:"cancelled,omitempty"`
	ACKObserved       bool `json:"ackObserved"`
	RTPMeasured       bool `json:"rtpMeasured"`
	RTPObserved       bool `json:"rtpObserved"`
	NormalTermination bool `json:"normalTermination"`
}

func (c CallLifecycle) Complete() bool {
	return c.Cancelled && c.FinalCode == 487 || c.Answered && c.ACKObserved && c.NormalTermination && (!c.RTPMeasured || c.RTPObserved)
}

func (c CallLadder) Status() string {
	switch {
	case c.CheckFailed, c.FinalCode >= 300 && !c.Complete():
		return "failed"
	case c.ForkSelectionUnknown, !c.Complete():
		return "incomplete"
	default:
		return "passed"
	}
}

func (c CallLadder) ResultReason() string {
	switch {
	case c.Reason != "":
		return c.Reason
	case c.CheckFailed:
		return "Call check failed"
	case c.Cancelled && c.FinalCode == 487:
		return "CANCEL 200 · INVITE 487 · ACK"
	case c.FinalCode >= 300:
		return fmt.Sprintf("SIP %d", c.FinalCode)
	case c.ForkSelectionUnknown:
		return "Answered forks do not have an identifiable selected dialog"
	case !c.Answered:
		return "No final initial INVITE response"
	case !c.ACKObserved && !c.NormalTermination:
		return "No matching 2xx ACK or BYE/2xx"
	case !c.ACKObserved:
		return "No matching 2xx ACK"
	case !c.NormalTermination:
		return "No matching BYE/2xx"
	case c.RTPMeasured && !c.RTPObserved:
		return "RTP measured but no valid packets observed"
	default:
		return ""
	}
}

type CallStep struct {
	OffsetMS      int64
	Instance      string
	Direction     string
	Method        string
	Code          int
	CSeq          uint32
	OmittedBefore int
}

func callFilterHash() string {
	sum := sha256.Sum256([]byte(callFilterScript))
	return base64.StdEncoding.EncodeToString(sum[:])
}

const callFilterScript = template.JS(`(() => {
  const filters = document.getElementById('call-filters');
  const search = document.getElementById('call-search');
  const status = document.getElementById('call-status');
  const count = document.getElementById('call-count');
  const rows = Array.from(document.querySelectorAll('#sip-call-list tbody'), (row) => ({
    row, status: row.dataset.callStatus, key: row.dataset.callKey.toLowerCase()
  }));
  function filterCalls() {
    const query = search.value.trim().toLowerCase();
    let visible = 0;
    for (const entry of rows) {
      const match = (!status.value || entry.status === status.value) && entry.key.includes(query);
      entry.row.hidden = !match;
      if (match) visible++;
    }
    count.textContent = visible ? visible + ' of ' + rows.length + ' listed calls' : 'No matching calls';
  }
  search.addEventListener('input', filterCalls);
  status.addEventListener('change', filterCalls);
  filters.hidden = false;
  filterCalls();
})();`)

const callEvidenceHTML = `{{define "call-evidence"}}
<section aria-labelledby="sip-calls" class="plate">
  <h2 id="sip-calls">SIP calls</h2>
  <p class="muted">A passing call needs an initial INVITE answer, its matching ACK, and a matching BYE/2xx, or an explicitly verified CANCEL/200 and INVITE/487/ACK. An RTP measurement must contain valid packets when available; unmeasured RTP does not prevent a pass. Per-call checks can fail a call; run-level gates may fail independently. Ladders contain metadata, not raw SIP.</p>
  {{if .Limited}}<p class="muted">Only 500 calls are listed, with failures first, then incomplete and passing calls.</p>{{end}}
  {{if .CaptureIncomplete}}<p class="muted">Call evidence is incomplete because some SIP metadata could not be collected.</p>{{end}}
  {{if .Calls}}
  <div id="call-filters" class="call-filters" hidden>
    <label for="call-search">Call-ID or number</label><input id="call-search" type="search">
    <label for="call-status">Call result</label><select id="call-status"><option value="">All</option><option value="failed">Failed</option><option value="passed">Passed</option><option value="incomplete">Incomplete</option></select>
    <p id="call-count" role="status" class="muted"></p>
  </div>
  <div class="scroll"><table id="sip-call-list">
    <thead><tr><th scope="col">Call-ID</th><th scope="col">From → to</th><th scope="col">Result</th><th scope="col">Initial INVITE final</th></tr></thead>
    {{range .Calls}}<tbody data-call-status="{{.Status}}" data-call-key="{{.ID}} {{.From}} {{.To}}">
      <tr><th scope="row"><code>{{.ID}}</code></th><td>{{or .From "—"}} → {{or .To "—"}}</td>
        <td><span class="badge {{if eq .Status "passed"}}pass{{else if eq .Status "failed"}}fail{{end}}">{{if eq .Status "passed"}}Passed{{else if eq .Status "failed"}}Failed{{else}}Incomplete{{end}}</span></td>
        <td>{{if .ForkSelectionUnknown}}Answered (selected fork unknown){{else if .Answered}}Answered ({{.FinalCode}}){{else if .FinalCode}}{{.FinalCode}}{{else}}—{{end}}</td></tr>
      <tr><td colspan="4">
        {{with .ResultReason}}<p>{{.}}</p>{{end}}
        <details{{if .Open}} open{{end}}>
        <summary aria-label="SIP ladder for {{.ID}}">SIP ladder</summary>
          {{if .Cancelled}}<p>Cancelled before answer. No BYE required.</p>{{else}}<p>2xx ACK: {{if .ACKObserved}}observed{{else}}not observed{{end}} · RTP: {{if .RTPObserved}}valid packets observed{{else if .RTPMeasured}}measured, no valid packets{{else}}not observed{{end}} · BYE/2xx: {{if .NormalTermination}}observed{{else}}not observed{{end}}</p>{{end}}
        <ol class="call-steps" aria-label="SIP messages for {{.ID}}">
          {{range .Steps}}{{if .OmittedBefore}}<li class="muted">{{.OmittedBefore}} messages omitted</li>{{end}}
          <li><span class="muted">+{{.OffsetMS}} ms</span><span>{{or .Instance "—"}}</span>
            <span class="call-direction" data-direction="{{.Direction}}">{{if eq .Direction "sent"}}→ sent{{else}}← received{{end}}</span>
            <code>{{if .Code}}{{.Code}} {{end}}{{.Method}}</code><span class="muted">{{if .CSeq}}CSeq {{.CSeq}}{{end}}</span></li>
          {{end}}
        </ol>
      </details></td></tr>
    </tbody>{{end}}
  </table></div>
  <script>{{callFilter}}</script>
  {{else}}<p class="muted">No SIP INVITE dialogs were captured.</p>{{end}}
</section>
{{end}}`
