package runlog

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	app "teleflow/internal/app/runlog"
)

const (
	maxPoolPoints    = 600
	maxRTPBuckets    = 300
	maxCallRTPPoints = 300
	rtpTrendKind     = "rtp-trend"
)

func insertSeries(stmt *sql.Stmt, e *app.Entry) error {
	if p := e.Pool; p != nil {
		var telemetry []byte
		if p.Telemetry != nil {
			data, err := json.Marshal(p.Telemetry)
			if err != nil {
				return err
			}
			telemetry = data
		}
		_, err := stmt.Exec(e.RunID, "pool", e.Timestamp, e.InstanceID, e.SIPCallID, p.PoolID, p.ElapsedMS, p.TargetCPS, p.CPS, p.Started, p.Active, p.PeakActive, p.Failed, p.Final, nil, nil, nil, nil, nil,
			p.Planned, p.Succeeded, p.TimedOut, p.Canceled, p.NotStarted, p.TargetConcurrency, p.MaxCPS, p.MaxConcurrency, 0, telemetry)
		return err
	}
	kind := "rtp"
	if e.Kind == rtpTrendKind {
		kind = rtpTrendKind
	}
	r := e.RTP
	_, err := stmt.Exec(e.RunID, kind, e.Timestamp, e.InstanceID, e.SIPCallID, nil, nil, nil, nil, nil, nil, nil, nil, nil, r.Received, r.Lost, r.ExpectedForLoss, r.JitterMS, r.MOS,
		nil, nil, nil, nil, nil, 0, 0, 0, e.RTPStartedAt, nil)
	return err
}

func (s *Store) Series(ctx context.Context, runID string) (app.Series, error) {
	var startedAt, finishedAt int64
	if err := s.db.QueryRowContext(ctx, `SELECT started_at,finished_at FROM runs WHERE id=?`, runID).Scan(&startedAt, &finishedAt); err != nil {
		return app.Series{}, err
	}
	pool, err := s.poolSeries(ctx, runID)
	if err != nil {
		return app.Series{}, err
	}
	rtp, err := s.rtpSeries(ctx, runID, startedAt, finishedAt)
	if err != nil {
		return app.Series{}, err
	}
	return app.Series{Pool: pool, RTP: rtp}, nil
}

func (s *Store) poolSeries(ctx context.Context, runID string) ([]app.PoolPoint, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT pool_id,elapsed_ms,target_cps,cps,started,active,peak_active,failed,final,planned,succeeded,timed_out,canceled,not_started,target_concurrency,max_cps,max_concurrency,pool_telemetry FROM series WHERE run_id=? AND kind='pool' ORDER BY pool_id,elapsed_ms,final,rowid`, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []app.PoolPoint
	for rows.Next() {
		var p app.PoolPoint
		var telemetry sql.RawBytes
		if err = rows.Scan(&p.PoolID, &p.ElapsedMS, &p.TargetCPS, &p.CPS, &p.Started, &p.Active, &p.PeakActive, &p.Failed, &p.Final,
			&p.Planned, &p.Succeeded, &p.TimedOut, &p.Canceled, &p.NotStarted, &p.TargetConcurrency, &p.MaxCPS, &p.MaxConcurrency, &telemetry); err != nil {
			return nil, err
		}
		if len(telemetry) > 0 {
			if err := json.Unmarshal(telemetry, &p.Telemetry); err != nil {
				return nil, err
			}
		}
		all = append(all, p)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	points := make([]app.PoolPoint, 0, min(len(all), maxPoolPoints))
	for start := 0; start < len(all); {
		end := start + 1
		for end < len(all) && all[end].PoolID == all[start].PoolID {
			end++
		}
		points = appendDownsampled(points, all[start:end], maxPoolPoints)
		start = end
	}
	slices.SortStableFunc(points, func(a, b app.PoolPoint) int { return cmp.Compare(a.ElapsedMS, b.ElapsedMS) })
	return points, nil
}

func appendDownsampled(dst, points []app.PoolPoint, limit int) []app.PoolPoint {
	n := len(points)
	if n <= limit {
		return append(dst, points...)
	}
	for i := range limit {
		dst = append(dst, points[i*(n-1)/(limit-1)])
	}
	return dst
}

func (s *Store) rtpSeries(ctx context.Context, runID string, startedAt, finishedAt int64) ([]app.RTPPoint, error) {
	points := []app.RTPPoint{}
	var first, last sql.NullInt64
	if err := s.db.QueryRowContext(ctx, `SELECT min(ts),max(ts) FROM series WHERE run_id=? AND kind='rtp'`, runID).Scan(&first, &last); err != nil || !first.Valid {
		return points, err
	}
	start, end := min(startedAt, first.Int64), max(finishedAt, last.Int64)
	width := (end-start)/maxRTPBuckets + 1
	rows, err := s.db.QueryContext(ctx, `SELECT (ts-?)/? AS bucket,count(*),sum(received),sum(lost),sum(expected),avg(jitter_ms),avg(mos),min(mos) FROM series WHERE run_id=? AND kind='rtp' GROUP BY bucket ORDER BY bucket`, start, width, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var bucket, expected int64
		var jitter, mos, minMOS sql.NullFloat64
		var p app.RTPPoint
		if err = rows.Scan(&bucket, &p.Windows, &p.Received, &p.Lost, &expected, &jitter, &mos, &minMOS); err != nil {
			return nil, err
		}
		p.At = start + bucket*width
		if expected > 0 {
			p.LossPercent = new(float64(p.Lost) / float64(expected) * 100)
		}
		p.JitterMS, p.MOS, p.MinMOS = nullableFloat(jitter), nullableFloat(mos), nullableFloat(minMOS)
		points = append(points, p)
	}
	return points, rows.Err()
}

func (s *Store) CallRTP(ctx context.Context, runID, sipCallID string) ([]app.CallRTPPoint, error) {
	if strings.TrimSpace(runID) == "" || strings.TrimSpace(sipCallID) == "" {
		return nil, errors.New("run ID and SIP Call-ID are required")
	}
	rows, err := s.db.QueryContext(ctx, `
		WITH ranked AS (
			SELECT rowid AS id, instance_id, row_number() OVER receiver - 1 AS position, count(*) OVER receiver - 1 AS span,
				first_value(rowid) OVER (side ORDER BY CASE WHEN expected>0 THEN 100.0*lost/expected END DESC,ts,rowid) AS peak_loss,
				first_value(rowid) OVER (side ORDER BY jitter_ms DESC,ts,rowid) AS peak_jitter,
				first_value(rowid) OVER (side ORDER BY mos ASC NULLS LAST,ts,rowid) AS lowest_mos
			FROM series
			WHERE run_id=?1 AND sip_call_id=?2 AND kind IN ('rtp','rtp-trend')
			WINDOW side AS (PARTITION BY instance_id),
				receiver AS (side ORDER BY ts,rowid ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
		), candidates AS (
			SELECT id, row_number() OVER (PARTITION BY instance_id ORDER BY
				(position IN (0,span) OR id IN (peak_loss,peak_jitter,lowest_mos)) DESC, position) AS priority
			FROM ranked
			WHERE position=0 OR id IN (peak_loss,peak_jitter,lowest_mos)
				OR position*(?3-1)/span > (position-1)*(?3-1)/span
		)
		SELECT ts,rtp_started_at,coalesce(instance_id,''),received,lost,
			CASE WHEN expected>0 THEN 100.0*lost/expected END,jitter_ms,mos,kind='rtp'
		FROM candidates JOIN series ON series.rowid=candidates.id
		WHERE priority<=?3
		ORDER BY ts,id`, runID, sipCallID, maxCallRTPPoints)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	points := []app.CallRTPPoint{}
	for rows.Next() {
		var p app.CallRTPPoint
		if err := rows.Scan(&p.At, &p.StartedAt, &p.InstanceID, &p.Received, &p.Lost, &p.LossPercent, &p.JitterMS, &p.MOS, &p.Final); err != nil {
			return nil, err
		}
		points = append(points, p)
	}
	return points, rows.Err()
}

func nullableFloat(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	return new(v.Float64)
}
