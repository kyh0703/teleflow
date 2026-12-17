package report

const reportStyles = `
:root {
  color-scheme:light dark;
  --page:#f2f5f8; --panel:#fff; --ink:#142438; --muted:#516079; --edge:#d6dfe8; --accent:#145594;
  --pass:#065b41; --pass-bg:#e3f5ed; --fail:#982628; --fail-bg:#fff0ef; --warn:#834603; --warn-bg:#fff5df
}
@media screen and (prefers-color-scheme:dark) {
  :root {
    --page:#101922; --panel:#18232f; --ink:#e4edf8; --muted:#afc2d8; --edge:#384a60; --accent:#a5caff;
    --pass:#a6e7cb; --pass-bg:#183b30; --fail:#ffc5c5; --fail-bg:#502a31; --warn:#ffda9e; --warn-bg:#48341c
  }
}
* {box-sizing:border-box}
body {margin:0;background:var(--page);color:var(--ink);font:1rem/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
main {max-width:70rem;margin:auto;padding:clamp(1rem,4vw,3rem)}
h1,h2,h3 {line-height:1.25;margin:0 0 .65rem;letter-spacing:-.015em}
h1 {font-size:clamp(1.65rem,4vw,2.4rem);letter-spacing:-.035em}
h2 {font-size:1.18rem}
h3 {font-size:1rem}
p {margin:.35rem 0 .7rem}
p:last-child,.plate:last-child,ul:last-child {margin-bottom:0}
dl,dd {margin:0}
ul {padding-left:1.4rem}
code,time {font-family:ui-monospace,monospace;font-size:.92em}
a,summary {color:var(--accent);text-underline-offset:.2em}
a:hover,summary:hover {text-decoration:underline;text-decoration-thickness:2px}
:focus-visible,.plate:target {outline:2px solid var(--accent);outline-offset:3px}
[id] {scroll-margin-top:1rem}
h2:target {color:var(--accent)}
tr:target {background:var(--warn-bg);outline-offset:-2px}
header {padding:1rem 0;border-top:3px solid currentColor;border-bottom:1px solid var(--edge)}
.masthead,.meta,.scope {display:flex;align-items:center;flex-wrap:wrap;gap:.4rem 1.25rem}
.masthead {justify-content:space-between;margin-bottom:.7rem}
.meta,.scope {font-size:.9rem}
.scope {margin-top:1rem}
.label {font-size:.8rem;font-weight:750;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
.muted,.metrics dt,.metrics small {color:var(--muted)}
.badge {display:inline-block;padding:.12rem .5rem;border-radius:.3rem;font-size:.76rem;font-weight:800;letter-spacing:.045em;white-space:nowrap}
.verdict {font-size:1.18rem;border:1px solid;padding:.16rem .85rem}
.pass {color:var(--pass);background:var(--pass-bg)}
.fail {color:var(--fail);background:var(--fail-bg)}
.stopped,[data-call-status="incomplete"] .badge {color:var(--warn);background:var(--warn-bg)}
.execution-error {margin-top:.7rem;padding:.6rem .8rem}
section {margin-top:1.35rem}
.plate,.review {background:var(--panel);border:1px solid var(--edge);border-radius:.55rem;margin-top:1rem;padding:clamp(.85rem,2vw,1.3rem)}
.review {border-left:4px solid var(--warn)}
.review dl>div {display:grid;grid-template-columns:7rem 1fr;gap:.25rem 1rem;padding-top:.5rem;font-size:.94rem}
.review dl>div+div {margin-top:.5rem;border-top:1px solid var(--edge)}
.review dt {font-weight:650;color:var(--muted)}
.metrics {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem;margin-top:1rem}
.metrics>div {border-left:2px solid var(--edge);padding-left:.8rem}
.metrics dt {font-size:.85rem;font-weight:600}
.metrics dd {font-size:1.3rem;font-weight:700}
.metrics small {display:block;font-size:.81rem;font-weight:400}
.scroll {overflow-x:auto}
table {border-collapse:collapse;width:100%;text-align:left;font-size:.91rem}
td,th {padding:.6rem .65rem;border-bottom:1px solid var(--edge);vertical-align:top}
thead th {font-size:.8rem;color:var(--muted);background:var(--page)}
tbody:last-child tr:last-child>* {border-bottom:0}
.method {white-space:nowrap}
.call {min-width:6rem}
.check-detail {min-width:12rem}
.call-filters:not([hidden]) {display:flex;align-items:center;gap:.4rem .75rem;flex-wrap:wrap;margin:1rem 0;font-size:.9rem}
.call-filters input,.call-filters select {max-width:100%;padding:.35rem .5rem;border-radius:.3rem;border:1px solid var(--muted);background:var(--panel);color:var(--ink);font:inherit}
.call-filters p {margin:0 0 0 auto}
#sip-call-list tbody+tbody {border-top:2px solid var(--edge)}
summary {width:fit-content;cursor:pointer;font-weight:600}
.call-steps {list-style:none;margin:.6rem 0 0;padding:0;border-left:2px solid var(--edge)}
.call-steps li {display:grid;grid-template-columns:9ch minmax(7rem,1fr) 12ch minmax(7rem,1fr) auto;gap:.5rem;padding:.25rem .6rem;font-size:.85rem}
.call-steps li.muted {display:block}
.call-steps li:nth-child(even) {background:var(--page)}
.call-direction {font-weight:650;color:var(--accent)}
.call-direction[data-direction="received"] {color:var(--ink)}
@media screen and (max-width:54rem) {
  .metrics {grid-template-columns:repeat(2,minmax(0,1fr))}
  .call-steps li {grid-template-columns:8ch minmax(4rem,1fr) 11ch}
  .call-steps li code {grid-column:2}
}
@media screen and (max-width:38rem) {
  .review dl>div {grid-template-columns:1fr}
  .meta,.scope {gap:.4rem .8rem}
  .scope strong,.call-filters label {width:100%}
  .call-filters p {margin:0}
  .metrics {gap:.75rem .45rem}
  .metrics>div {padding-left:.45rem}
  .metrics dd {font-size:1.08rem}
  .scroll table {min-width:26rem}
  .evidence table,#sip-call-list {min-width:33rem}
}
@page {margin:15mm}
@media print {
  :root {color-scheme:light;--page:white;--ink:#111;--muted:#333;--edge:#bbb;--accent:#163856}
  body {font-size:10pt;orphans:3;widows:3}
  html {font-size:12px}
  main {padding:0;max-width:none}
  header,.plate,.review {padding:8pt 0;border-radius:0;border-width:1px 0 0}
  header {border-width:2px 0 0}
  .review {border-color:var(--warn)}
  .plate,.review,section {margin-top:8pt}
  .metrics {margin-top:6pt;gap:6pt}
  .metrics dd {font-size:13pt}
  a {color:inherit;text-decoration:none}
  .badge {border:1px solid}
  .plate:target,:focus-visible {outline:none}
  .scroll {overflow:visible}
  table {table-layout:fixed}
  td,th {padding:4pt}
  .call,.check-detail {min-width:0}
  .method,.badge {white-space:normal}
  thead {display:table-header-group}
  h1,h2,h3,summary,thead,#sip-call-list tbody tr:first-child {break-after:avoid}
  header,.metrics,.review dl>div,tr,.call-steps li,li>p {break-inside:avoid}
  #sip-call-list tbody tr:last-child {break-inside:auto}
  .call-filters label,.call-filters input,.call-filters select,details:not([open]) summary {display:none}
  .call-filters p {margin:0}
}
`
