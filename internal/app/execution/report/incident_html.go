package report

import "html/template"

var incidentIndex = template.Must(template.New("incident").Parse(`<!doctype html>
<html lang="{{if eq .Locale "ko"}}ko{{else}}en{{end}}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>TeleFlow · {{.Scenario}}</title>
<style>
body{font:15px/1.55 system-ui,sans-serif;color:#1c2a42;background:#f4f6fa;margin:0 auto;max-width:1080px;padding:1rem;overflow-wrap:anywhere}
section,header{background:white;padding:1.2rem;margin:.9rem 0;border:1px solid #dbe2ed;border-radius:.7rem}
h1,h2,p{margin:.4rem 0}h2{font-size:1.17rem}a{color:#1453a5}header strong{color:#126453}small,p{color:#455574}
nav{display:flex;gap:1rem;flex-wrap:wrap;margin-top:.8rem}figure{margin:1rem 0}img{width:100%;display:block}figcaption{padding:.4rem 0}figcaption a{margin-right:1rem}
table{border-collapse:collapse;width:100%;font-size:.9rem}td{vertical-align:top;text-align:left;padding:.5rem .3rem;border-top:1px solid #e1e6ec}
td:first-child,code{font:13px/1.6 ui-monospace,monospace}td:first-child{white-space:nowrap}td:last-child{width:55%}.notice{color:#993e00}details{margin:.5rem 0}summary{cursor:pointer}
@media(max-width:640px){td{display:block;border:0;padding:0}td:first-child{border-top:1px solid #dbe2ed;padding-top:.5rem}td:last-child{width:auto;padding-bottom:.5rem}}@media print{figure,tr{break-inside:avoid}}
</style></head><body>
<header><strong>TeleFlow · {{.T "Incident evidence" "장애 증거"}}</strong><h1>{{or .Scenario .ID}}</h1>
<p><code>{{.ID}}</code> · {{.Outcome}} · {{.Started}} → {{or .Finished "—"}}</p>
{{if .Error}}<p class="notice">{{.Error}}</p>{{end}}
{{if .Dropped}}<p class="notice">{{.T "Events not saved" "저장하지 못한 이벤트"}}: {{.Dropped}}</p>{{end}}
<p>{{.T "Times in UTC. Credentials are masked. Numbers, IPs and Call-IDs remain visible. Non-SDP payloads are hidden." "시간은 UTC 기준입니다. 인증 정보는 마스킹했으며 번호, IP, Call-ID는 그대로 표시됩니다. SDP 외 본문은 숨겼습니다."}}</p>
<nav><a href="#diagnosis">{{.T "Diagnosis" "진단"}}</a><a href="#flow">SIP / SDP</a><a href="#registration">REGISTER / DR</a><a href="#end">{{.T "Termination" "종료"}}</a><a href="#audio">{{.T "Codecs" "코덱"}}</a><a href="#rtp">RTP</a>{{if .Attachments}}<a href="#files">{{.T "Attachments" "첨부 파일"}}</a>{{end}}</nav></header>
{{if .Attachments}}<section id="files"><h2>{{.T "Unmasked attachments" "마스킹하지 않은 첨부 파일"}}</h2>
<p class="notice">{{.T "These files may contain conversations, credentials and unrelated traffic." "대화, 인증 정보, 다른 통화의 패킷이 포함될 수 있습니다."}}</p>
{{range .Attachments}}<p><a download href="{{.Name}}">{{.Name}}</a> · {{.Label}}</p>{{end}}</section>{{end}}
<section id="diagnosis"><h2>{{.T "Automatic diagnosis" "자동 장애 진단"}}</h2>
<p>{{.T "Observations and suggested checks, not a confirmed cause or health verdict." "저장된 기록에서 찾은 단서와 확인할 사항입니다. 장애 원인이나 정상 여부를 확정하지 않습니다."}}</p>
{{if .Findings}}{{template "rows" .Findings}}{{else}}<p>{{.T "No matching failure pattern in the stored evidence." "저장된 기록에서 일치하는 장애 패턴을 찾지 못했습니다."}}</p>{{end}}</section>
<section id="registration"><h2>{{.T "REGISTER and DR transitions" "REGISTER 및 DR 전환"}}</h2>{{template "rows" .Registration}}</section>
<section id="end"><h2>{{.T "Termination and negative responses" "종료 및 거절 응답"}}</h2>{{template "rows" .Termination}}</section>
<section id="audio"><h2>{{.T "SDP codecs, negotiated audio and RTP counts" "SDP 코덱, 협상 결과와 RTP 수량"}}</h2>{{template "rows" .Audio}}</section>
<section id="flow"><h2>{{.T "SIP flow and masked originals" "SIP 흐름도와 마스킹한 원문"}}</h2>
{{if .Missing}}<p class="notice">{{.T "Raw SIP unavailable for these observations" "SIP 원문이 없는 메시지 수"}}: {{.Missing}}</p>{{end}}
{{range .Pages}}<figure><figcaption>#{{.First}}–{{.Last}} · <a href="{{.Flow}}">SVG</a>{{if .SIP}}<a href="{{.SIP}}">SIP</a>{{end}}{{if .SDP}}<a href="{{.SDP}}">SDP</a>{{end}}</figcaption><img src="{{.Flow}}" alt="SIP #{{.First}}–{{.Last}}" loading="lazy"></figure>{{else}}<p>{{.T "No stored SIP messages." "저장된 SIP 메시지가 없습니다."}}</p>{{end}}</section>
<section id="rtp"><h2>{{.T "Inbound RTP by call and receiver" "통화·수신 단말별 RTP"}}</h2>
{{range .Charts}}<figure><figcaption><a href="{{.Name}}">{{.Label}}</a></figcaption><img alt="{{.Label}}" src="{{.Name}}" loading="lazy"></figure>{{else}}<p>{{.T "No stored RTP measurements." "저장된 RTP 측정값이 없습니다."}}</p>{{end}}</section>
</body></html>
{{define "rows"}}{{if .}}<table><tbody>{{range .}}<tr><td>{{.Time}}</td><td>{{.Endpoint}}<br><code>{{.CallID}}</code></td><td>{{.Text}}</td></tr>{{end}}</tbody></table>{{else}}<p>—</p>{{end}}{{end}}`))
