package runlog

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	app "teleflow/internal/app/runlog"
)

const (
	minSearchQuery    = 2
	defaultSearchHits = 100
	maxSearchHits     = 200
)

type searchCursor struct {
	StartedAt int64  `json:"s"`
	RunID     string `json:"r"`
	FirstAt   int64  `json:"f"`
	SIPCallID string `json:"c"`
}

func (s *Store) SearchCalls(ctx context.Context, q app.CallSearch) (app.CallHitPage, error) {
	text := strings.TrimSpace(q.Query)
	if utf8.RuneCountInString(text) < minSearchQuery {
		return app.CallHitPage{}, errors.New("call search needs at least 2 characters")
	}
	if err := validateCallResult(q.Result); err != nil {
		return app.CallHitPage{}, err
	}
	query := `WITH saved AS (SELECT id FROM runs WHERE outcome!='running'`
	var args []any
	if q.ScenarioID != "" {
		query += ` AND scenario_id=?`
		args = append(args, q.ScenarioID)
	}
	var cursor searchCursor
	if q.Before != "" {
		var err error
		cursor, err = decodeSearchCursor(q.Before)
		if err != nil {
			return app.CallHitPage{}, err
		}
		query += ` AND (started_at,id)<=(?,?)`
		args = append(args, cursor.StartedAt, cursor.RunID)
	}
	match, matchArgs := searchMatch(text)
	query += `)` + searchDialogs + `
	SELECT ` + runColumns + `,` + callColumns + `,c.method,` + match + ` AS matched_endpoint
	FROM runs r JOIN dialogs c ON c.run_id=r.id WHERE 1=1`
	args = append(args, matchArgs...)
	if q.Result != "" {
		query += ` AND c.result=?`
		args = append(args, q.Result)
	}
	if q.Before != "" {
		query += ` AND (r.id!=? OR (c.first_ts,c.sip_call_id)>(?,?))`
		args = append(args, cursor.RunID, cursor.FirstAt, cursor.SIPCallID)
	}
	query += ` AND matched_endpoint IS NOT NULL ORDER BY r.started_at DESC,r.id DESC,c.first_ts,c.sip_call_id LIMIT ?`
	limit := q.Limit
	if limit <= 0 {
		limit = defaultSearchHits
	}
	limit = min(limit, maxSearchHits)
	if err := s.buildMissingCalls(ctx, q.ScenarioID); err != nil {
		return app.CallHitPage{}, err
	}
	rows, err := s.db.QueryContext(ctx, query, append(args, limit+1)...)
	if err != nil {
		return app.CallHitPage{}, err
	}
	defer rows.Close()
	page := app.CallHitPage{Hits: []app.CallHit{}}
	var h app.CallHit
	fields := append(runFields(&h.Run), callFields(&h.Call)...)
	fields = append(fields, &h.Method, &h.MatchedEndpoint)
	for rows.Next() {
		if err = rows.Scan(fields...); err != nil {
			return app.CallHitPage{}, err
		}
		page.Hits = append(page.Hits, h)
	}
	if err = rows.Err(); err != nil {
		return app.CallHitPage{}, err
	}
	if len(page.Hits) > limit {
		page.Hits = page.Hits[:limit]
		last := page.Hits[limit-1]
		cursor, err := json.Marshal(searchCursor{StartedAt: last.Run.StartedAt, RunID: last.Run.ID, FirstAt: last.Call.FirstAt, SIPCallID: last.Call.SIPCallID})
		if err != nil {
			return app.CallHitPage{}, err
		}
		page.Next = base64.RawURLEncoding.EncodeToString(cursor)
	}
	return page, nil
}

func decodeSearchCursor(text string) (searchCursor, error) {
	var cursor searchCursor
	raw, err := base64.RawURLEncoding.DecodeString(text)
	if err == nil {
		err = json.Unmarshal(raw, &cursor)
	}
	if err != nil {
		return searchCursor{}, errors.New("invalid call search cursor")
	}
	return cursor, nil
}

func (s *Store) buildMissingCalls(ctx context.Context, scenarioID string) error {
	query := `SELECT id FROM runs WHERE calls_built=0 AND outcome!='running'`
	args := []any{}
	if scenarioID != "" {
		query += ` AND scenario_id=?`
		args = append(args, scenarioID)
	}
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err = errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, id := range ids {
		if err = s.buildCallsLater(ctx, id); err != nil {
			return err
		}
	}
	return nil
}
