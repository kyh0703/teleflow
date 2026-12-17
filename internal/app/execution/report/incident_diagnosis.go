package report

import (
	"cmp"
	"fmt"
	"strings"

	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/runlog"
)

func (r *incidentReport) responseAdvice(code int) string {
	switch code {
	case 401, 407:
		return r.T("Check the Digest realm, credentials and proxy policy.", "Digest realm과 인증 정보, 프록시 정책을 확인하세요.")
	case 403, 404, 410:
		return r.T("Check the destination, permissions and PBX routing.", "목적지 번호와 권한, PBX 경로를 확인하세요.")
	case 408, 504:
		return r.T("Check for a timeout on the SIP path.", "SIP 경로의 응답 지연과 시간 초과를 확인하세요.")
	case 486, 600:
		return r.T("Check whether the called party was busy.", "상대 단말이 통화 중이었는지 확인하세요.")
	case 488:
		return r.T("Compare the SDP codecs, RTP profile and media security policy. 488 alone does not prove a codec mismatch.", "양쪽 SDP 코덱과 RTP 프로필, 미디어 보안 정책을 비교하세요. 488만으로 코덱 불일치를 확정할 수 없습니다.")
	default:
		return r.T("Compare the request and final response in the SIP flow.", "SIP 흐름도에서 요청과 최종 응답을 비교하세요.")
	}
}

func (r *incidentReport) diagnoseVerdict(v *testhistory.Verdict) {
	if v == nil || v.Execution == "stopped" {
		return
	}
	for _, c := range v.Checks {
		if c.Passed {
			continue
		}
		code := 0
		if len(c.ObservedCodes) > 0 {
			code = c.ObservedCodes[len(c.ObservedCodes)-1]
		}
		text := fmt.Sprintf("%s %s %d · %s %v · %s", r.T("Expected", "기대"), maskEvidence(c.Method), c.Code, r.T("Observed", "관측"), c.ObservedCodes, r.responseAdvice(code))
		r.Findings = append(r.Findings, incidentRow{Text: text})
	}
	for _, c := range v.CallChecks {
		if c.Passed {
			continue
		}
		if len(c.Failures) == 0 {
			r.Findings = append(r.Findings, incidentRow{Text: maskEvidence(fmt.Sprintf("%s · %d/%d · %s", c.Rule, c.PassedCalls, c.Calls, c.Reason))})
		}
		for _, f := range c.Failures {
			text := fmt.Sprintf("%s %s · %s %s · %s", r.T("Expected", "기대"), cmp.Or(f.Step, c.Rule), r.T("Observed", "관측"), cmp.Or(f.Observed, "—"), f.Reason)
			r.Findings = append(r.Findings, incidentRow{Endpoint: maskEvidence(f.Instance), CallID: maskEvidence(f.CallID), Text: maskEvidence(text)})
		}
	}
	for _, g := range v.Gates {
		if g.Passed {
			continue
		}
		value := r.T("No samples", "측정값 없음")
		if g.Actual != nil {
			value = fmt.Sprintf("%.2f", *g.Actual)
		}
		text := fmt.Sprintf("%s %s %g · %s %s · %s", g.Metric, g.Operator, g.Limit, r.T("Observed", "관측"), value, g.Reason)
		r.Findings = append(r.Findings, incidentRow{Text: maskEvidence(text)})
	}
	for _, p := range v.ProtocolChecks {
		r.Findings = append(r.Findings, incidentRow{Endpoint: maskEvidence(p.Instance), CallID: maskEvidence(p.CallID), Text: maskEvidence(fmt.Sprintf("%s · %s × %d", p.Message, p.Problem, p.Count))})
	}
}

type incidentLeg struct{ instance, call string }
type incidentTransaction struct {
	incidentLeg
	direction, from, to string
	seq                 int64
}

type incidentObservation struct {
	row     incidentRow
	first   int64
	last    int64
	count   int
	lastSeq int64
}

type incidentDiagnosis struct {
	*incidentReport
	challenges map[incidentTransaction]incidentObservation
	answers    map[incidentTransaction]incidentObservation
	connected  map[incidentLeg]int64
	audioMode  map[incidentLeg]string
}

func newIncidentDiagnosis(r *incidentReport) *incidentDiagnosis {
	return &incidentDiagnosis{r, make(map[incidentTransaction]incidentObservation), make(map[incidentTransaction]incidentObservation), make(map[incidentLeg]int64), make(map[incidentLeg]string)}
}

func (d *incidentDiagnosis) signal(e runlog.Event, row incidentRow, method string, code int64, direction string) {
	m := e.SIPMessage
	leg := incidentLeg{e.InstanceID, stringField(m, "callId")}
	if leg.call == "" {
		return
	}
	if mode := stringField(m, "audioDirection"); mode != "" {
		d.audioMode[leg] = strings.ToLower(mode)
	}
	if (method == "INVITE" || method == "REGISTER") && code >= 400 && code != 401 && code != 407 && code != 487 {
		finding := row
		finding.Text += " · " + d.responseAdvice(int(code))
		d.Findings = append(d.Findings, finding)
	}
	seq := numberField(m, "cseq")
	accepted := code >= 200 && code < 300
	key := incidentTransaction{leg, direction, stringField(m, "fromTag"), stringField(m, "toTag"), seq}
	switch method {
	case "REGISTER":
		if accepted {
			for _, challenge := range []int64{401, 407} {
				delete(d.challenges, incidentTransaction{incidentLeg: leg, direction: direction, seq: challenge})
			}
		} else if (code == 401 || code == 407) && seq != 0 {
			k := incidentTransaction{incidentLeg: leg, direction: direction, seq: code}
			v := d.challenges[k]
			if v.count == 0 {
				v.first, v.row = e.Timestamp, row
			}
			if seq > v.lastSeq {
				v.count++
				v.last, v.lastSeq = e.Timestamp, seq
				d.challenges[k] = v
			}
		}
	case "INVITE":
		if accepted {
			if _, ok := d.connected[leg]; !ok {
				d.connected[leg] = e.Timestamp
			}
			if seq != 0 {
				v := d.answers[key]
				if v.count == 0 {
					v.first, v.row = e.Timestamp, row
				}
				v.count++
				v.last = e.Timestamp
				d.answers[key] = v
			}
		}
	case "ACK":
		if direction == "received" {
			key.direction = "sent"
		} else {
			key.direction = "received"
		}
		delete(d.answers, key)
	case "BYE":
		if at, ok := d.connected[leg]; ok && code == 0 {
			if ms := e.Timestamp - at; ms >= 30000 && ms <= 34000 {
				row.Text = fmt.Sprintf("INVITE 2xx → BYE %.2f s · %s", float64(ms)/1000, d.T("Check ACK routing and call timers near 32 seconds.", "약 32초에 종료되었습니다. ACK 경로와 통화 타이머를 확인하세요."))
				d.Findings = append(d.Findings, row)
			}
			delete(d.connected, leg)
		}
	}
}

func (d *incidentDiagnosis) media(e runlog.Event, row incidentRow) {
	m := e.RTPDiagnostics
	leg := incidentLeg{e.InstanceID, m.SIPCallID}
	start := numberField(m.Media, "firstTxAt")
	mode := d.audioMode[leg]
	if m.Sent > 0 && m.Received == 0 && start > 0 && e.Timestamp-start >= 3000 && m.Media["monitored"] == true && m.Media["rxEnabled"] == true && m.Media["txEnabled"] != false && (mode == "" || mode == "sendrecv") {
		row.Text += " · " + d.T("No inbound RTP observed. Check the peer, SDP addresses, NAT and media relay.", "수신 RTP가 관측되지 않았습니다. 상대 단말과 SDP 주소, NAT, 미디어 릴레이를 확인하세요.")
		d.Findings = append(d.Findings, row)
	}
}

func (d *incidentDiagnosis) finish() {
	for _, v := range d.challenges {
		if v.count >= 2 && v.last-v.first >= 500 {
			v.row.Text += fmt.Sprintf(" × %d · %s", v.count, d.responseAdvice(401))
			d.Findings = append(d.Findings, v.row)
		}
	}
	for _, v := range d.answers {
		if v.count >= 2 && v.last-v.first >= 500 {
			v.row.Text += fmt.Sprintf(" × %d · %s", v.count, d.T("No matching ACK observed. Check Contact, Record-Route and NAT.", "대응 ACK가 없습니다. Contact, Record-Route와 NAT를 확인하세요."))
			d.Findings = append(d.Findings, v.row)
		}
	}
}
