package runlog

import (
	"archive/zip"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"strings"
	app "teleflow/internal/app/runlog"
	"time"
)

const runColumns = `id,kind,coalesce(scenario_id,''),coalesce(scenario_name,''),test_run_id,coalesce(suite_id,''),started_at,finished_at,coalesce(outcome,''),coalesce(error,''),event_count,dropped,dropped_protected,pinned`

type scanner interface{ Scan(...any) error }

func runFields(r *app.Run) []any {
	return []any{&r.ID, &r.Kind, &r.ScenarioID, &r.ScenarioName, &r.TestRunID, &r.SuiteID, &r.StartedAt, &r.FinishedAt, &r.Outcome, &r.Error, &r.EventCount, &r.Dropped, &r.DroppedProtected, &r.Pinned}
}
func scanRun(row scanner) (r app.Run, err error) {
	err = row.Scan(runFields(&r)...)
	return
}
func (s *Store) GetRun(ctx context.Context, id string) (app.Run, error) {
	return scanRun(s.db.QueryRowContext(ctx, `SELECT `+runColumns+` FROM runs WHERE id=?`, id))
}
func (s *Store) GetRunDetail(ctx context.Context, id string) (app.RunDetail, error) {
	var detail app.RunDetail
	var verdict []byte
	row := s.db.QueryRowContext(ctx, `SELECT `+runColumns+`,CASE WHEN failed=1 THEN verdict END FROM runs WHERE id=?`, id)
	if err := row.Scan(append(runFields(&detail.Run), &verdict)...); err != nil {
		return detail, err
	}
	if len(verdict) > 0 {
		if err := json.Unmarshal(verdict, &detail.Failure); err != nil {
			return detail, fmt.Errorf("decode run verdict: %w", err)
		}
	}
	recordings, err := s.readRecordings(ctx, id)
	if err != nil {
		return detail, fmt.Errorf("read run recordings: %w", err)
	}
	detail.Recordings = recordings
	return detail, nil
}

func (s *Store) ListRuns(ctx context.Context, f app.RunFilter) (app.RunPage, error) {
	limit := f.Limit
	if limit <= 0 {
		limit = 50
	}
	limit = min(limit, 2000)
	query := `SELECT ` + runColumns + ` FROM runs WHERE 1=1`
	args := []any{}
	if f.PinnedOnly {
		query += ` AND pinned=1`
	}
	if f.ScenarioID != "" {
		query += ` AND scenario_id=?`
		args = append(args, f.ScenarioID)
	}
	if f.Outcome != "" {
		query += ` AND outcome=?`
		args = append(args, f.Outcome)
	}
	if f.TestRunID != 0 {
		query += ` AND test_run_id=?`
		args = append(args, f.TestRunID)
	}
	if f.Before > 0 {
		query += ` AND started_at<?`
		args = append(args, f.Before)
	}
	runs, err := s.readRuns(ctx, query+` ORDER BY started_at DESC,id DESC LIMIT ?`, append(args, limit+1))
	if err != nil {
		return app.RunPage{}, err
	}
	p := app.RunPage{Runs: runs}
	if len(runs) <= limit {
		return p, nil
	}
	boundary := runs[limit-1].StartedAt
	p.Runs, err = s.readRuns(ctx, query+` AND started_at>=? ORDER BY started_at DESC,id DESC`, append(args, boundary))
	if err != nil {
		return p, err
	}
	var more bool
	err = s.db.QueryRowContext(ctx, `SELECT EXISTS(`+query+` AND started_at<?)`, append(args, boundary)...).Scan(&more)
	if more {
		p.Next = boundary
	}
	return p, err
}
func (s *Store) readRuns(ctx context.Context, query string, args []any) ([]app.Run, error) {
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	runs := []app.Run{}
	for rows.Next() {
		run, err := scanRun(rows)
		if err != nil {
			return nil, err
		}
		runs = append(runs, run)
	}
	return runs, rows.Err()
}

const storedSIP = `events.kind='sip' AND (events.source!='action' OR json_extract(CAST(events.data AS TEXT),'$.sipMessage.hasRaw')=1 OR NOT EXISTS (
	SELECT 1 FROM events wire WHERE wire.run_id=events.run_id AND wire.sip_call_id=events.sip_call_id AND wire.kind='sip' AND wire.source='sip'
))`

func decodeEventData(payload []byte, e *app.Event) error {
	var data struct {
		SIPMessage      map[string]any       `json:"sipMessage"`
		NegotiatedAudio *app.NegotiatedAudio `json:"negotiatedAudio"`
		RTPDiagnostics  *app.RTPDiagnostics  `json:"rtpDiagnostics"`
	}
	if err := json.Unmarshal(payload, &data); err != nil {
		return err
	}
	e.SIPMessage, e.NegotiatedAudio, e.RTPDiagnostics = data.SIPMessage, data.NegotiatedAudio, data.RTPDiagnostics
	return nil
}

func (s *Store) QueryEvents(ctx context.Context, id string, f app.EventFilter) (app.EventPage, error) {
	limit := f.Limit
	if limit <= 0 {
		limit = 500
	}
	limit = min(limit, 2000)
	query := `SELECT seq,ts,kind,level,source,coalesce(node_id,''),coalesce(instance_id,''),coalesce(instance_label,''),coalesce(call_id,''),message,data FROM events WHERE run_id=? AND seq>?`
	args := []any{id, f.After}
	if f.SIPOnly {
		query += ` AND (`
		if f.IncludeAudio {
			query += `kind IN ('audio-codec','rtp-diagnostics') OR `
		}
		query += storedSIP + `)`
	}
	for _, filter := range []struct {
		query  string
		values []string
	}{
		{` AND EXISTS (SELECT 1 FROM sip_messages m WHERE m.run_id=events.run_id AND m.seq=events.seq AND m.method IN (%s))`, f.SIPMethods},
		{` AND NOT EXISTS (SELECT 1 FROM sip_messages m WHERE m.run_id=events.run_id AND m.seq=events.seq AND m.method IN (%s))`, f.ExcludeSIPMethods},
	} {
		if len(filter.values) > 0 {
			placeholders := strings.TrimSuffix(strings.Repeat("?,", len(filter.values)), ",")
			query += fmt.Sprintf(filter.query, placeholders)
			for _, v := range filter.values {
				args = append(args, v)
			}
		}
	}
	for _, filter := range []struct {
		column string
		values []string
	}{{"level", f.Levels}, {"source", f.Sources}, {"instance_id", f.InstanceIDs}} {
		if len(filter.values) > 0 {
			query += ` AND ` + filter.column + ` IN (` + strings.TrimSuffix(strings.Repeat("?,", len(filter.values)), ",") + `)`
			for _, v := range filter.values {
				args = append(args, v)
			}
		}
	}
	if f.SIPCallID != "" {
		query += ` AND sip_call_id=?`
		args = append(args, f.SIPCallID)
	}
	if f.Text != "" {
		query += ` AND lower(message) LIKE lower(?) ESCAPE '\'`
		args = append(args, containsPattern(f.Text))
	}
	query += ` ORDER BY seq LIMIT ?`
	args = append(args, limit+1)
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return app.EventPage{}, err
	}
	defer rows.Close()
	p := app.EventPage{Events: []app.Event{}}
	for rows.Next() {
		var e app.Event
		var payload []byte
		if err = rows.Scan(&e.Sequence, &e.Timestamp, &e.Kind, &e.Level, &e.Source, &e.NodeID, &e.InstanceID, &e.InstanceLabel, &e.CallID, &e.Message, &payload); err != nil {
			return p, err
		}
		if err = decodeEventData(payload, &e); err != nil {
			return p, err
		}
		p.Events = append(p.Events, e)
	}
	if len(p.Events) > limit {
		p.Events = p.Events[:limit]
		p.Next = p.Events[limit-1].Sequence
	}
	return p, rows.Err()
}

func (s *Store) WalkIncidentEvents(ctx context.Context, runID string, visit func(app.Event, string) error) error {
	rows, err := s.db.QueryContext(ctx, `
		SELECT events.seq,ts,kind,coalesce(instance_id,''),coalesce(instance_label,''),message,data,r.body
		FROM events
		LEFT JOIN sip_messages m ON m.run_id=events.run_id AND m.seq=events.seq
		LEFT JOIN raw_messages r ON r.run_id=m.run_id AND r.hash=m.raw_hash
		WHERE events.run_id=? AND (kind IN ('instance-state','audio-codec','rtp-diagnostics') OR `+storedSIP+`)
		ORDER BY events.seq`, runID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var e app.Event
		var payload, body sql.RawBytes
		if err := rows.Scan(&e.Sequence, &e.Timestamp, &e.Kind, &e.InstanceID, &e.InstanceLabel, &e.Message, &payload, &body); err != nil {
			return err
		}
		if err := decodeEventData(payload, &e); err != nil {
			return err
		}
		var raw string
		if body != nil {
			raw, err = decodeRaw(body)
			if err != nil {
				return err
			}
		}
		if err := visit(e, raw); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (s *Store) WalkIncidentRTP(ctx context.Context, runID string, visit func(string, app.CallRTPPoint) error) error {
	rows, err := s.db.QueryContext(ctx, `
		SELECT coalesce(sip_call_id,''),coalesce(instance_id,''),ts,rtp_started_at,received,lost,
			CASE WHEN expected>0 THEN 100.0*lost/expected END,jitter_ms,mos,kind='rtp'
		FROM series WHERE run_id=? AND kind IN ('rtp','rtp-trend')
		ORDER BY sip_call_id,instance_id,ts,rowid`, runID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var p app.CallRTPPoint
		if err := rows.Scan(&id, &p.InstanceID, &p.At, &p.StartedAt, &p.Received, &p.Lost, &p.LossPercent, &p.JitterMS, &p.MOS, &p.Final); err != nil {
			return err
		}
		if err := visit(id, p); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (s *Store) RawMessage(ctx context.Context, id string, seq int64) (string, error) {
	var hash, body []byte
	err := s.db.QueryRowContext(ctx, `SELECT m.raw_hash,r.body FROM sip_messages m LEFT JOIN raw_messages r ON r.run_id=m.run_id AND r.hash=m.raw_hash WHERE m.run_id=? AND m.seq=?`, id, seq).Scan(&hash, &body)
	if err != nil {
		return "", err
	}
	if hash == nil {
		return "", ErrRawNotStored
	}
	return decodeRaw(body)
}
func (s *Store) SetPinned(ctx context.Context, id string, pinned bool) error {
	res, err := s.db.ExecContext(ctx, `UPDATE runs SET pinned=? WHERE id=?`, pinned, id)
	return changed(res, err)
}
func (s *Store) Delete(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM runs WHERE id=? AND outcome!='running'`, id)
	if err := changed(res, err); err != nil {
		return err
	}
	return s.removeDetachedRecordings(ctx)
}
func changed(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return sql.ErrNoRows
	}
	return err
}
func (s *Store) Retain(ctx context.Context, now time.Time, age time.Duration, maxBytes int64) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM runs WHERE pinned=0 AND baseline=0 AND outcome!='running' AND started_at<? AND id NOT IN (SELECT id FROM runs WHERE failed=1 ORDER BY started_at DESC,id DESC LIMIT ?)`, now.Add(-age).UnixMilli(), keptFailedRuns); err != nil {
		return err
	}
	if days := s.currentRetention().RecordingDays; days > 0 {
		cutoff := now.Add(-time.Duration(days) * retentionPeriod).UnixMilli()
		if _, err := s.db.ExecContext(ctx, `UPDATE recordings SET run_id=NULL WHERE started_at<? AND EXISTS (
			SELECT 1 FROM runs WHERE id=recordings.run_id AND outcome!='running'
		)`, cutoff); err != nil {
			return fmt.Errorf("expire run recordings: %w", err)
		}
	}
	for {
		if err := s.removeDetachedRecordings(ctx); err != nil {
			return err
		}
		used, err := s.usedBytes(ctx)
		if err != nil {
			return err
		}
		if used <= maxBytes {
			break
		}
		res, err := s.db.ExecContext(ctx, `DELETE FROM runs WHERE id=(SELECT id FROM runs WHERE pinned=0 AND baseline=0 AND outcome!='running' ORDER BY started_at LIMIT 1)`)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			break
		}
	}
	return s.reclaim(ctx)
}
func (s *Store) Export(ctx context.Context, id string, out io.Writer) error {
	r, err := s.GetRun(ctx, id)
	if err != nil {
		return err
	}
	z := zip.NewWriter(out)
	defer z.Close()
	meta, err := z.Create("run.json")
	if err != nil {
		return err
	}
	var verdict []byte
	if err = s.db.QueryRowContext(ctx, `SELECT verdict FROM runs WHERE id=?`, id).Scan(&verdict); err != nil {
		return err
	}
	payload := struct {
		app.Run
		Verdict json.RawMessage `json:"verdict,omitempty"`
	}{r, verdict}
	if err = json.NewEncoder(meta).Encode(payload); err != nil {
		return err
	}
	events, err := z.Create("events.ndjson")
	if err != nil {
		return err
	}
	for after := int64(0); ; {
		p, err := s.QueryEvents(ctx, id, app.EventFilter{After: after, Limit: 2000})
		if err != nil {
			return err
		}
		for _, e := range p.Events {
			if err = json.NewEncoder(events).Encode(e); err != nil {
				return err
			}
		}
		if p.Next == 0 {
			break
		}
		after = p.Next
	}
	calls, err := z.Create("calls.csv")
	if err != nil {
		return err
	}
	if err = s.writeCallsCSV(ctx, id, calls); err != nil {
		return err
	}
	sip, err := z.Create("sip.txt")
	if err != nil {
		return err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT e.ts,m.direction,r.body FROM sip_messages m JOIN events e ON e.run_id=m.run_id AND e.seq=m.seq JOIN raw_messages r ON r.run_id=m.run_id AND r.hash=m.raw_hash WHERE m.run_id=? ORDER BY e.seq`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var ts int64
		var direction string
		var body []byte
		if err = rows.Scan(&ts, &direction, &body); err != nil {
			return err
		}
		raw, decodeErr := decodeRaw(body)
		if decodeErr != nil {
			return decodeErr
		}
		if _, err = fmt.Fprintf(sip, "--- %s %s ---\n%s\n", time.UnixMilli(ts).UTC().Format(time.RFC3339Nano), direction, raw); err != nil {
			return err
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	return z.Close()
}

var cryptoLine = regexp.MustCompile(`(?im)a=crypto:[^\r\n]*`)
var inlineKey = regexp.MustCompile(`(?i)inline:[^\s;|]+`)

func redact(value string) string {
	value = cryptoLine.ReplaceAllString(value, "a=crypto:[redacted]")
	value = inlineKey.ReplaceAllString(value, "inline:[redacted]")
	lines := strings.SplitAfter(value, "\n")
	hidden := false
	for i, line := range lines {
		content := strings.TrimRight(line, "\r\n")
		if content == "" {
			hidden = false
			continue
		}
		if content[0] == ' ' || content[0] == '\t' {
			if hidden {
				lines[i] = ""
			}
			continue
		}
		name, _, found := strings.Cut(content, ":")
		hidden = found && (strings.EqualFold(strings.TrimSpace(name), "Authorization") || strings.EqualFold(strings.TrimSpace(name), "Proxy-Authorization"))
		if hidden {
			lines[i] = name + ": [redacted]" + line[len(content):]
		}
	}
	return strings.Join(lines, "")
}
