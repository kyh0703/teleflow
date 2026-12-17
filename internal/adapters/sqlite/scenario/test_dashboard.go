package scenario

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"teleflow/internal/app/execution/testhistory"
)

const dashboardRuns = `WITH runs AS (
	SELECT r.id, r.scenario_id, s.name, r.finished_at, CAST(r.payload AS TEXT) AS verdict
	FROM scenario_test_runs AS r JOIN scenarios AS s ON s.id = r.scenario_id
	WHERE s.project_id = ? AND r.finished_at BETWEEN ? AND ?
)
SELECT id, scenario_id, name, finished_at,
	coalesce(json_extract(verdict, '$.passed'), 0),
	coalesce(json_extract(verdict, '$.execution'), ''),
	coalesce(json_extract(verdict, '$.metrics.attempted'), 0),
	coalesce(json_extract(verdict, '$.metrics.answered'), 0),
	coalesce(json_extract(verdict, '$.metrics.sipProblems'), 0),
	json_extract(verdict, '$.metrics.asr'),
	json_extract(verdict, '$.metrics.p95'),
	json_extract(verdict, '$.metrics.rtp.mos')
FROM runs ORDER BY finished_at DESC, id DESC`

func (r *Repository) GetTestDashboard(ctx context.Context, projectID string, hours int, nowMs int64) (testhistory.Dashboard, error) {
	var count int
	switch hours {
	case 24:
		count = 24
	case 168, 720:
		count = hours / 24
	default:
		return testhistory.Dashboard{}, fmt.Errorf("unsupported dashboard period: %d hours", hours)
	}
	const recentLimit, failureLimit = 8, 5
	d := testhistory.Dashboard{
		From:     nowMs - int64(hours)*time.Hour.Milliseconds(),
		To:       nowMs,
		Buckets:  make([]testhistory.DashboardBucket, count),
		Recent:   make([]testhistory.RecentRun, 0, recentLimit),
		Failures: make([]testhistory.RecentRun, 0, failureLimit),
	}
	width := (d.To - d.From) / int64(count)
	for i := range d.Buckets {
		d.Buckets[i].Start = d.From + int64(i)*width
	}

	rows, err := r.db.QueryContext(ctx, dashboardRuns, projectID, d.From, d.To)
	if err != nil {
		return testhistory.Dashboard{}, fmt.Errorf("query test dashboard: %w", err)
	}
	defer rows.Close()
	var run testhistory.RecentRun
	var attempted, answered, problems int
	var asr, p95, mos, worstP95, lowestMOS sql.NullFloat64
	for rows.Next() {
		if err := rows.Scan(&run.ID, &run.ScenarioID, &run.ScenarioName, &run.FinishedAt, &run.Passed, &run.Execution,
			&attempted, &answered, &problems, &asr, &p95, &mos); err != nil {
			return testhistory.Dashboard{}, fmt.Errorf("scan test dashboard run: %w", err)
		}
		bucket := &d.Buckets[min(int((run.FinishedAt-d.From)/width), count-1)]
		stopped := run.Execution == "stopped"
		keepRecent := len(d.Recent) < recentLimit
		keepFailure := !stopped && !run.Passed && len(d.Failures) < failureLimit
		if keepRecent || keepFailure {
			run.ASR, run.P95, run.MOS = dashboardMetric(asr), dashboardMetric(p95), dashboardMetric(mos)
			if keepRecent {
				d.Recent = append(d.Recent, run)
			}
			if keepFailure {
				d.Failures = append(d.Failures, run)
			}
		}
		if stopped {
			bucket.Stopped++
			d.Stopped++
			continue
		}
		if run.Passed {
			bucket.Passed++
			d.Passed++
		} else {
			bucket.Failed++
			d.Failed++
		}
		d.Attempted += attempted
		d.Answered += answered
		d.SIPProblems += problems
		if p95.Valid && (!worstP95.Valid || p95.Float64 > worstP95.Float64) {
			worstP95 = p95
		}
		if mos.Valid && (!lowestMOS.Valid || mos.Float64 < lowestMOS.Float64) {
			lowestMOS = mos
		}
	}
	if err := rows.Err(); err != nil {
		return testhistory.Dashboard{}, fmt.Errorf("read test dashboard: %w", err)
	}
	d.WorstP95, d.LowestMOS = dashboardMetric(worstP95), dashboardMetric(lowestMOS)
	return d, nil
}

func dashboardMetric(metric sql.NullFloat64) *float64 {
	if !metric.Valid {
		return nil
	}
	return new(metric.Float64)
}
