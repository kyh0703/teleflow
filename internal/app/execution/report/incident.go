package report

import (
	"archive/zip"
	"cmp"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"

	"teleflow/internal/app/runlog"
)

type IncidentBundle struct {
	RunID        string
	Locale       string
	RecordingIDs []string
	WriteWAV     func(runlog.Recording, io.Writer) error
	Capture      *io.SectionReader
}

type incidentRow struct {
	Time, Endpoint, CallID, Text string
}

type incidentFile struct {
	Name, Label string
}

type incidentPage struct {
	Flow, SIP, SDP string
	First, Last    int64
}

type incidentReport struct {
	Locale, Scenario, ID, Outcome, Started, Finished, Error string
	Dropped, Missing                                      int64
	Pages                                                 []incidentPage
	Charts, Attachments                                   []incidentFile
	Registration, Termination, Audio, Findings             []incidentRow
}

func (r *incidentReport) T(en, ko string) string {
	if r.Locale == "ko" {
		return ko
	}
	return en
}

type incidentOutput struct {
	ctx context.Context
	out io.Writer
}

func (o incidentOutput) Write(p []byte) (int, error) {
	if err := o.ctx.Err(); err != nil {
		return 0, err
	}
	return o.out.Write(p)
}

func (b IncidentBundle) Write(ctx context.Context, store runlog.Store, out io.Writer) error {
	detail, err := store.GetRunDetail(ctx, b.RunID)
	if err != nil {
		return err
	}
	if detail.Outcome == "running" {
		return errors.New("cannot export an unfinished incident")
	}
	r := incidentReport{
		Locale: b.Locale, Scenario: maskEvidence(detail.ScenarioName), ID: maskEvidence(detail.ID),
		Outcome: maskEvidence(detail.Outcome), Error: maskEvidence(detail.Error),
		Started: time.UnixMilli(detail.StartedAt).UTC().Format(time.RFC3339Nano),
		Dropped: detail.Dropped + detail.DroppedProtected,
	}
	if detail.FinishedAt != 0 {
		r.Finished = time.UnixMilli(detail.FinishedAt).UTC().Format(time.RFC3339Nano)
	}
	z := zip.NewWriter(incidentOutput{ctx, out})
	if err := r.attach(z, b, detail.Recordings); err != nil {
		return err
	}
	r.diagnoseVerdict(detail.Failure)
	if err := r.writeFlow(ctx, z, store, b.RunID); err != nil {
		return err
	}
	if err := r.writeCharts(ctx, z, store, b.RunID); err != nil {
		return err
	}
	index, err := z.Create("index.html")
	if err != nil {
		return err
	}
	if err := incidentIndex.Execute(index, &r); err != nil {
		return err
	}
	return z.Close()
}

func (r *incidentReport) attach(z *zip.Writer, b IncidentBundle, recordings []runlog.Recording) error {
	if len(b.RecordingIDs) != 0 {
		selected := make(map[string]bool, len(b.RecordingIDs))
		for _, id := range b.RecordingIDs {
			selected[id] = true
		}
		for _, rec := range recordings {
			if !selected[rec.ID] {
				continue
			}
			delete(selected, rec.ID)
			name := fmt.Sprintf("recording-%d.wav", len(r.Attachments)+1)
			w, err := z.Create(name)
			if err != nil {
				return err
			}
			if err := b.WriteWAV(rec, w); err != nil {
				return fmt.Errorf("attach recording: %w", err)
			}
			label := fmt.Sprintf("%s · %s · %s", incidentClock(rec.StartedAt), cmp.Or(rec.InstanceLabel, rec.InstanceID), rec.SIPCallID)
			r.Attachments = append(r.Attachments, incidentFile{name, maskEvidence(label)})
		}
		if len(selected) != 0 {
			return errors.New("selected recording is not available for this run")
		}
	}
	if b.Capture != nil {
		name, err := captureName(b.Capture)
		if err != nil {
			return err
		}
		w, err := z.Create(name)
		if err != nil {
			return err
		}
		if _, err := io.CopyN(w, b.Capture, b.Capture.Size()); err != nil {
			return fmt.Errorf("attach packet capture: %w", err)
		}
		r.Attachments = append(r.Attachments, incidentFile{name, r.T("User-selected file, not correlated to this run", "사용자가 선택한 파일 · 실행과의 연관성 미확인")})
	}
	return nil
}

func captureName(capture *io.SectionReader) (string, error) {
	var h [24]byte
	if _, err := capture.ReadAt(h[:], 0); err == nil {
		var order binary.ByteOrder = binary.BigEndian
		switch binary.BigEndian.Uint32(h[:4]) {
		case 0x0a0d0d0a:
			magic := binary.BigEndian.Uint32(h[8:12])
			if capture.Size() >= 28 && (magic == 0x1a2b3c4d || magic == 0x4d3c2b1a) {
				return "capture.pcapng", nil
			}
		case 0xd4c3b2a1, 0x4d3cb2a1:
			order = binary.LittleEndian
			fallthrough
		case 0xa1b2c3d4, 0xa1b23c4d:
			if order.Uint16(h[4:]) == 2 && order.Uint16(h[6:]) == 4 {
				return "capture.pcap", nil
			}
		}
	}
	return "", errors.New("not a PCAP or PCAPNG capture")
}

func incidentClock(ms int64) string {
	return time.UnixMilli(ms).UTC().Format("15:04:05.000")
}

type incidentSignal struct {
	Sequence int64
	incidentRow
	Peer, Direction, SIP, SDP string
}

func (r *incidentReport) writeFlow(ctx context.Context, z *zip.Writer, store runlog.Store, id string) error {
	const pageRows = 48
	page := make([]incidentSignal, 0, pageRows)
	size := 0
	diagnosis := newIncidentDiagnosis(r)
	err := store.WalkIncidentEvents(ctx, id, func(e runlog.Event, raw string) error {
		row := incidentRow{Time: incidentClock(e.Timestamp), Endpoint: maskEvidence(cmp.Or(e.InstanceLabel, e.InstanceID))}
		switch {
		case e.Kind == "instance-state":
			row.Text = maskEvidence(e.Message)
			r.Registration = append(r.Registration, row)
		case e.NegotiatedAudio != nil:
			a := e.NegotiatedAudio
			row.CallID = maskEvidence(a.CallID)
			row.Text = fmt.Sprintf("%s · %s/%d · PT TX %d / RX %d", r.T("Negotiated", "협상 결과"), maskEvidence(a.Codec), a.ClockRate, a.TxPayload, a.RxPayload)
			r.Audio = append(r.Audio, row)
		case e.RTPDiagnostics != nil:
			d := e.RTPDiagnostics
			row.CallID, row.Text = maskEvidence(d.SIPCallID), fmt.Sprintf("RTP TX %d / RX %d", d.Sent, d.Received)
			r.Audio = append(r.Audio, row)
			diagnosis.media(e, row)
		case e.SIPMessage != nil:
			msg := e.SIPMessage
			if us := numberField(msg, "timestampMicros"); us > 0 {
				row.Time = time.UnixMicro(us).UTC().Format("15:04:05.000000")
			}
			row.CallID = maskEvidence(stringField(msg, "callId"))
			method, direction := stringField(msg, "method"), stringField(msg, "direction")
			code := numberField(msg, "responseCode")
			row.Text = maskEvidence(method)
			if code != 0 {
				row.Text = strings.TrimSpace(fmt.Sprintf("%d %s %s", code, row.Text, maskEvidence(stringField(msg, "reasonPhrase"))))
			}
			if cseq := numberField(msg, "cseq"); cseq > 0 {
				row.Text += " · CSeq " + strconv.FormatInt(cseq, 10)
			}
			if raw == "" {
				r.Missing++
			}
			sip, sdp := maskWire(raw)
			step := incidentSignal{e.Sequence, row, incidentPeer(msg, direction), direction, sip, sdp}
			page = append(page, step)
			diagnosis.signal(e, row, method, code, direction)
			switch direction {
			case "sent":
				row.Text = "TX " + row.Text
			case "received":
				row.Text = "RX " + row.Text
			}
			if codecs := stringField(msg, "audioCodecs"); codecs != "" {
				audio := row
				audio.Text += " · SDP " + maskEvidence(codecs)
				r.Audio = append(r.Audio, audio)
			}
			switch method {
			case "REGISTER":
				row.Text += " · " + step.Peer
				if expires, ok := msg["registrationExpires"].(float64); ok {
					row.Text += fmt.Sprintf(" · Expires: %.0f", expires)
				}
				r.Registration = append(r.Registration, row)
			case "INVITE", "BYE", "CANCEL":
				if method != "INVITE" || code >= 300 {
					if code == 0 {
						switch direction {
						case "sent":
							row.Text += " · " + row.Endpoint + " → " + step.Peer
						case "received":
							row.Text += " · " + step.Peer + " → " + row.Endpoint
						}
					}
					if cause := numberField(msg, "reasonCause"); cause != 0 {
						row.Text += fmt.Sprintf(" · %s %d %s", maskEvidence(stringField(msg, "reasonProtocol")), cause, maskEvidence(stringField(msg, "reasonText")))
					}
					r.Termination = append(r.Termination, row)
				}
			}
			size += len(sip)
			if len(page) == pageRows || size >= 1<<20 {
				if err := r.writePage(z, page); err != nil {
					return err
				}
				clear(page)
				page, size = page[:0], 0
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	diagnosis.finish()
	if len(page) > 0 {
		return r.writePage(z, page)
	}
	return nil
}

func stringField(m map[string]any, name string) string {
	v, _ := m[name].(string)
	return v
}

func numberField(m map[string]any, name string) int64 {
	v, _ := m[name].(float64)
	return int64(v)
}

func incidentPeer(msg map[string]any, direction string) string {
	peer := stringField(msg, "destinationAddr")
	if direction == "received" {
		peer = stringField(msg, "sourceAddr")
	}
	if stringField(msg, "routeKind") == "pbx" {
		peer = strings.TrimSpace("PBX " + peer)
	} else if peer == "" {
		if (direction == "received") == (numberField(msg, "responseCode") == 0) {
			peer = stringField(msg, "from")
		} else {
			peer = stringField(msg, "to")
		}
	}
	return maskEvidence(cmp.Or(peer, "—"))
}

func (r *incidentReport) writePage(z *zip.Writer, signals []incidentSignal) error {
	suffix := ""
	if len(r.Pages) > 0 {
		suffix = "-" + strconv.Itoa(len(r.Pages)+1)
	}
	page := incidentPage{Flow: "flow" + suffix + ".svg", First: signals[0].Sequence, Last: signals[len(signals)-1].Sequence}
	w, err := z.Create(page.Flow)
	if err != nil {
		return err
	}
	if err := writeFlowSVG(w, signals); err != nil {
		return err
	}
	for _, sdp := range []bool{false, true} {
		var text io.Writer
		for _, s := range signals {
			body := s.SIP
			if sdp {
				body = s.SDP
			}
			if body == "" {
				continue
			}
			if text == nil {
				if sdp {
					page.SDP = "sdp" + suffix + ".txt"
					text, err = z.Create(page.SDP)
				} else {
					page.SIP = "sip" + suffix + ".txt"
					text, err = z.Create(page.SIP)
				}
				if err != nil {
					return err
				}
			}
			if _, err := fmt.Fprintf(text, "--- #%d %s UTC · %s · %s · %s · %s ---\n%s\n\n", s.Sequence, s.Time, s.Endpoint, maskEvidence(s.Direction), s.Text, s.CallID, body); err != nil {
				return err
			}
		}
	}
	r.Pages = append(r.Pages, page)
	return nil
}
