package report

import (
	"archive/zip"
	"cmp"
	"context"
	"fmt"
	"html/template"
	"io"
	"strconv"
	"strings"
	"unicode/utf8"

	"teleflow/internal/app/runlog"
)

func shortLabel(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	return string([]rune(s)[:limit-1]) + "…"
}

var flowDiagram = template.Must(template.New("flow").Funcs(template.FuncMap{
	"short": shortLabel,
	"y":     func(i int) int { return 69 + 50*i },
}).Parse(`<svg xmlns="http://www.w3.org/2000/svg" width="1060" height="{{.Height}}" viewBox="0 0 1060 {{.Height}}" font-family="monospace" font-size="13" fill="#203450">
<title>TeleFlow · SIP</title>
<rect width="1060" height="{{.Height}}" fill="white"/>
<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#203450"/></marker></defs>
<g font-weight="bold"><text x="12" y="25"># · UTC</text><text x="318" y="25" text-anchor="end">TeleFlow</text><text x="495" y="25" text-anchor="middle">SIP</text><text x="675" y="25">Peer</text><text x="860" y="25">Call-ID</text></g>
<path d="M326 36 V{{.Height}} M666 36 V{{.Height}}" stroke="#93a8bc" stroke-dasharray="5 5"/>
{{range $i, $s := .Rows}}<g transform="translate(0 {{y $i}})">
<title>#{{.Sequence}} · {{.Endpoint}} · {{.Text}} · {{.Peer}} · {{.CallID}}</title>
<text x="12" y="-9">#{{.Sequence}}</text><text x="12" y="8">{{.Time}}</text>
<text x="318" y="3" text-anchor="end">{{short .Endpoint 22}}</text><text x="675" y="3">{{short .Peer 22}}</text>
<text x="860" y="3">{{short .CallID 24}}</text><text x="496" y="-6" text-anchor="middle">{{short .Text 41}}</text>
{{if eq .Direction "sent"}}<line x1="326" x2="666" stroke="#146c5b" stroke-width="2" marker-end="url(#head)"/>
{{else if eq .Direction "received"}}<line x1="666" x2="326" stroke="#3062a0" stroke-width="2" marker-end="url(#head)"/>{{end}}
</g>{{end}}</svg>`))

func writeFlowSVG(out io.Writer, rows []incidentSignal) error {
	return flowDiagram.Execute(out, struct {
		Height int
		Rows   []incidentSignal
	}{50*len(rows) + 48, rows})
}

type qualityDot struct {
	X, Y        float64
	Time, Value string
}

type qualityLine struct {
	Name, Path, Top string
	Offset          int
	Dots            []qualityDot
}

var qualityDiagram = template.Must(template.New("quality").Parse(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="420" viewBox="0 0 960 420" font-family="monospace" font-size="13" fill="#203450">
<title>{{.Label}}</title><rect width="960" height="420" fill="white"/>
<text x="12" y="22">{{.Start}} UTC</text><text x="945" y="22" text-anchor="end">{{.End}} UTC</text>
{{range .Lines}}<g transform="translate(0 {{.Offset}})"><text x="12" y="41" font-weight="bold">{{.Name}}</text>
<path d="M171 8 H940 M171 78 H940" stroke="#d4ddea"/>
{{if .Dots}}<text x="161" y="13" text-anchor="end">{{.Top}}</text><text x="161" y="82" text-anchor="end">0</text>
<path d="{{.Path}}" fill="none" stroke="#166b64" stroke-width="2"/>
{{range .Dots}}<circle cx="{{printf "%.2f" .X}}" cy="{{printf "%.2f" .Y}}" r="3" fill="#146c5b"><title>{{.Time}} · {{.Value}}</title></circle>{{end}}
{{else}}<text x="171" y="41">—</text>{{end}}</g>{{end}}</svg>`))

func (r *incidentReport) writeCharts(ctx context.Context, z *zip.Writer, store runlog.Store, id string) error {
	var call string
	var points []runlog.CallRTPPoint
	flush := func() error {
		if len(points) == 0 {
			return nil
		}
		last := points[len(points)-1]
		label := fmt.Sprintf("%s · %s · RX %d / %s %d", maskEvidence(cmp.Or(call, "—")), maskEvidence(last.InstanceID), last.Received, r.T("lost", "손실"), last.Lost)
		name := "rtp-" + strconv.Itoa(len(r.Charts)+1) + ".svg"
		w, err := z.Create(name)
		if err != nil {
			return err
		}
		r.Charts = append(r.Charts, incidentFile{name, label})
		return qualityDiagram.Execute(w, struct {
			Label, Start, End string
			Lines             []qualityLine
		}{label, incidentClock(points[0].At), incidentClock(last.At), []qualityLine{
			qualitySeries(points, 36, r.T("Loss %", "손실률 %"), func(p *runlog.CallRTPPoint) (float64, bool) { return qualityValue(p.LossPercent) }),
			qualitySeries(points, 131, r.T("Jitter ms", "지터 ms"), func(p *runlog.CallRTPPoint) (float64, bool) { return qualityValue(p.JitterMS) }),
			qualitySeries(points, 226, "MOS", func(p *runlog.CallRTPPoint) (float64, bool) { return qualityValue(p.MOS) }),
			qualitySeries(points, 321, r.T("RX packets", "수신 패킷"), func(p *runlog.CallRTPPoint) (float64, bool) { return float64(p.Received), true }),
		}})
	}
	err := store.WalkIncidentRTP(ctx, id, func(callID string, p runlog.CallRTPPoint) error {
		if len(points) != 0 && (call != callID || points[0].InstanceID != p.InstanceID || len(points) == 300) {
			if err := flush(); err != nil {
				return err
			}
			points = points[:0]
		}
		call = callID
		points = append(points, p)
		return nil
	})
	if err != nil {
		return err
	}
	return flush()
}

func qualityValue(v *float64) (float64, bool) {
	if v == nil {
		return 0, false
	}
	return *v, true
}

func qualitySeries(points []runlog.CallRTPPoint, offset int, name string, sample func(*runlog.CallRTPPoint) (float64, bool)) qualityLine {
	line := qualityLine{Name: name, Offset: offset}
	peak := 1.0
	for i := range points {
		if value, ok := sample(&points[i]); ok {
			peak = max(peak, value)
		}
	}
	line.Top = strconv.FormatFloat(peak, 'f', 2, 64)
	start := points[0].At
	span := points[len(points)-1].At - start
	var path strings.Builder
	command := 'M'
	for i := range points {
		p := &points[i]
		v, ok := sample(p)
		if !ok {
			command = 'M'
			continue
		}
		x := 171.0
		if span > 0 {
			x += 769 * float64(p.At-start) / float64(span)
		}
		y := 78 - 70*v/peak
		fmt.Fprintf(&path, "%c%.2f %.2f", command, x, y)
		line.Dots = append(line.Dots, qualityDot{x, y, incidentClock(p.At), strconv.FormatFloat(v, 'f', 2, 64)})
		command = 'L'
	}
	line.Path = path.String()
	return line
}
