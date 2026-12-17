package runlog

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"

	app "teleflow/internal/app/runlog"
)

const maxCallPage = 500

var callsHeader = []string{"sipCallId", "instanceId", "instanceLabel", "fromUser", "toUser", "firstAt", "lastAt", "finalCode", "result", "reason", "messages", "problems"}

type verdictSummary struct {
	Passed     *bool `json:"passed"`
	CallChecks []struct {
		Failures []struct {
			CallID string `json:"callId"`
			Step   string `json:"step"`
			Reason string `json:"reason"`
		} `json:"failures"`
	} `json:"callChecks"`
	ProtocolChecks []struct {
		CallID string `json:"callId"`
		Count  int    `json:"count"`
	} `json:"protocolChecks"`
}

func decodeVerdict(raw []byte) (verdictSummary, error) {
	var v verdictSummary
	if len(raw) == 0 {
		return v, nil
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		return v, fmt.Errorf("decode run verdict: %w", err)
	}
	return v, nil
}

func (v verdictSummary) failed() bool { return v.Passed != nil && !*v.Passed }

func buildCalls(ctx context.Context, tx *sql.Tx, runID string, v verdictSummary) error {
	failures := map[string]string{}
	for _, check := range v.CallChecks {
		for _, f := range check.Failures {
			if _, seen := failures[f.CallID]; f.CallID == "" || seen {
				continue
			}
			reason := f.Reason
			if f.Step != "" {
				reason = f.Step + ": " + f.Reason
			}
			failures[f.CallID] = reason
		}
	}
	problems := map[string]int{}
	for _, p := range v.ProtocolChecks {
		if p.CallID != "" {
			problems[p.CallID] += p.Count
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM calls WHERE run_id=?`, runID); err != nil {
		return err
	}
	insert, err := tx.PrepareContext(ctx, `INSERT INTO calls(run_id,sip_call_id,instance_id,instance_label,from_user,to_user,first_ts,last_ts,final_code,result,reason,messages,problems) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return err
	}
	defer insert.Close()
	rows, err := tx.QueryContext(ctx, `SELECT m.sip_call_id,coalesce(m.method,''),coalesce(m.code,0),coalesce(m.from_user,''),coalesce(m.to_user,''),e.ts,coalesce(e.instance_id,''),coalesce(e.instance_label,''),
		CASE WHEN m.method='INVITE' AND m.code>=200 THEN coalesce(json_extract(CAST(e.data AS TEXT),'$.sipMessage.reasonPhrase'),'') ELSE '' END,
		CASE WHEN m.method='INVITE' AND m.code=487 THEN EXISTS(
			SELECT 1 FROM events a WHERE a.run_id=m.run_id AND a.sip_call_id=m.sip_call_id
			AND a.kind='action' AND a.source='action' AND a.level='info'
			AND json_extract(CAST(a.data AS TEXT),'$.sipMessage.method')='CANCEL'
			AND json_extract(CAST(a.data AS TEXT),'$.sipMessage.direction')='received'
			AND json_extract(CAST(a.data AS TEXT),'$.sipMessage.responseCode')=200
		) ELSE 0 END
		FROM sip_messages m JOIN events e ON e.run_id=m.run_id AND e.seq=m.seq
		WHERE m.run_id=? AND m.sip_call_id!='' ORDER BY m.sip_call_id,m.seq`, runID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var call app.Call
	var invite, verifiedCancel bool
	var phrase string
	flush := func() error {
		if call.SIPCallID == "" {
			return nil
		}
		failure, failed := failures[call.SIPCallID]
		call.Problems = problems[call.SIPCallID]
		if !invite && !failed && call.Problems == 0 {
			return nil
		}
		switch {
		case failed:
			call.Result, call.Reason = "failed", failure
		case verifiedCancel && call.FinalCode == 487:
			call.Result, call.Reason = "passed", "CANCEL 200 · INVITE 487 · ACK"
		case call.FinalCode >= 300:
			call.Result, call.Reason = "failed", strings.TrimSpace(fmt.Sprintf("SIP %d %s", call.FinalCode, phrase))
		case call.FinalCode == 0:
			call.Result = "incomplete"
		default:
			call.Result = "passed"
		}
		_, err := insert.ExecContext(ctx, runID, call.SIPCallID, call.InstanceID, call.InstanceLabel, call.FromUser, call.ToUser, call.FirstAt, call.LastAt, call.FinalCode, call.Result, call.Reason, call.Messages, call.Problems)
		return err
	}
	for rows.Next() {
		var id, method, from, to, instance, label, reason string
		var code int
		var ts int64
		var cancelled bool
		if err = rows.Scan(&id, &method, &code, &from, &to, &ts, &instance, &label, &reason, &cancelled); err != nil {
			return err
		}
		if id != call.SIPCallID {
			if err = flush(); err != nil {
				return err
			}
			call, invite, phrase, verifiedCancel = app.Call{SIPCallID: id, FirstAt: ts, LastAt: ts}, false, "", false
		}
		call.Messages++
		call.FirstAt, call.LastAt = min(call.FirstAt, ts), max(call.LastAt, ts)
		if call.InstanceID == "" && instance != "" {
			call.InstanceID, call.InstanceLabel = instance, label
		}
		if call.FromUser == "" {
			call.FromUser = from
		}
		if call.ToUser == "" {
			call.ToUser = to
		}
		if method == "INVITE" {
			invite = true
			if code >= 200 {
				call.FinalCode, phrase, verifiedCancel = code, reason, cancelled
			}
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if err = flush(); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE runs SET calls_built=1 WHERE id=?`, runID)
	return err
}

const callColumns = `sip_call_id,coalesce(instance_id,''),coalesce(instance_label,''),coalesce(from_user,''),coalesce(to_user,''),first_ts,last_ts,final_code,result,coalesce(reason,''),messages,problems`

func callFields(c *app.Call) []any {
	return []any{&c.SIPCallID, &c.InstanceID, &c.InstanceLabel, &c.FromUser, &c.ToUser, &c.FirstAt, &c.LastAt, &c.FinalCode, &c.Result, &c.Reason, &c.Messages, &c.Problems}
}

func validateCallResult(result string) error {
	switch result {
	case "", "passed", "failed", "incomplete":
		return nil
	}
	return fmt.Errorf("unknown call result %q", result)
}

func (s *Store) ListCalls(ctx context.Context, runID string, f app.CallFilter) (app.CallPage, error) {
	if err := validateCallResult(f.Result); err != nil {
		return app.CallPage{}, err
	}
	query := `SELECT ` + callColumns + ` FROM calls WHERE run_id=?`
	args := []any{runID}
	if f.After != "" {
		firstAt, callID, err := decodeCallCursor(f.After)
		if err != nil {
			return app.CallPage{}, err
		}
		query += ` AND (first_ts>? OR (first_ts=? AND sip_call_id>?))`
		args = append(args, firstAt, firstAt, callID)
	}
	var outcome string
	var built bool
	if err := s.db.QueryRowContext(ctx, `SELECT coalesce(outcome,''),calls_built FROM runs WHERE id=?`, runID).Scan(&outcome, &built); err != nil {
		return app.CallPage{}, err
	}
	page := app.CallPage{Calls: []app.Call{}}
	if outcome == "running" {
		page.Pending = true
		return page, nil
	}
	if !built {
		if err := s.buildCallsLater(ctx, runID); err != nil {
			return app.CallPage{}, err
		}
	}
	if f.Result != "" {
		query += ` AND result=?`
		args = append(args, f.Result)
	}
	if f.Query != "" {
		query += ` AND (lower(sip_call_id) LIKE lower(?) ESCAPE '\' OR lower(from_user) LIKE lower(?) ESCAPE '\' OR lower(to_user) LIKE lower(?) ESCAPE '\')`
		pattern := containsPattern(f.Query)
		args = append(args, pattern, pattern, pattern)
	}
	limit := f.Limit
	if limit <= 0 || limit > maxCallPage {
		limit = maxCallPage
	}
	rows, err := s.db.QueryContext(ctx, query+` ORDER BY first_ts,sip_call_id LIMIT ?`, append(args, limit+1)...)
	if err != nil {
		return app.CallPage{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var c app.Call
		if err = rows.Scan(callFields(&c)...); err != nil {
			return app.CallPage{}, err
		}
		page.Calls = append(page.Calls, c)
	}
	if len(page.Calls) > limit {
		page.Calls = page.Calls[:limit]
		last := page.Calls[limit-1]
		page.Next = base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(last.FirstAt, 10) + ":" + last.SIPCallID))
	}
	return page, rows.Err()
}

func (s *Store) buildCallsLater(ctx context.Context, runID string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var built bool
	var raw []byte
	if err = tx.QueryRowContext(ctx, `SELECT calls_built,verdict FROM runs WHERE id=?`, runID).Scan(&built, &raw); err != nil || built {
		return err
	}
	verdict, err := decodeVerdict(raw)
	if err != nil {
		return err
	}
	if err = buildCalls(ctx, tx, runID, verdict); err != nil {
		return fmt.Errorf("summarize calls of run %s: %w", runID, err)
	}
	return tx.Commit()
}

func decodeCallCursor(cursor string) (int64, string, error) {
	invalid := errors.New("invalid calls cursor")
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return 0, "", invalid
	}
	firstAt, callID, found := strings.Cut(string(raw), ":")
	if !found {
		return 0, "", invalid
	}
	ts, err := strconv.ParseInt(firstAt, 10, 64)
	if err != nil {
		return 0, "", invalid
	}
	return ts, callID, nil
}

func containsPattern(text string) string {
	return "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(text) + "%"
}

func (s *Store) writeCallsCSV(ctx context.Context, runID string, out io.Writer) error {
	w := csv.NewWriter(out)
	if err := w.Write(callsHeader); err != nil {
		return err
	}
	for after := ""; ; {
		p, err := s.ListCalls(ctx, runID, app.CallFilter{After: after, Limit: maxCallPage})
		if err != nil {
			return err
		}
		for _, c := range p.Calls {
			if err = w.Write([]string{c.SIPCallID, c.InstanceID, c.InstanceLabel, c.FromUser, c.ToUser, strconv.FormatInt(c.FirstAt, 10), strconv.FormatInt(c.LastAt, 10), strconv.Itoa(c.FinalCode), c.Result, c.Reason, strconv.Itoa(c.Messages), strconv.Itoa(c.Problems)}); err != nil {
				return err
			}
		}
		if p.Next == "" {
			break
		}
		after = p.Next
	}
	w.Flush()
	return w.Error()
}
