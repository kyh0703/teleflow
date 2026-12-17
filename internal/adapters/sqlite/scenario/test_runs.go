package scenario

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/uptrace/bun"

	"teleflow/internal/app/execution/testhistory"
)

const testRunPageSize = 25
const recentTestRunLimit = 12

type testRunRecord struct {
	bun.BaseModel `bun:"table:scenario_test_runs"`

	ID         int64  `bun:"id,pk,autoincrement"`
	ScenarioID string `bun:"scenario_id,notnull"`
	StartedAt  int64  `bun:"started_at,notnull"`
	FinishedAt int64  `bun:"finished_at,notnull"`
	Revision   string `bun:"revision,notnull"`
	Payload    []byte `bun:"payload,notnull"`
}

func (r *Repository) SaveTestRun(ctx context.Context, run testhistory.Run) error {
	_, err := r.SaveTestRunWithID(ctx, run)
	return err
}

func (r *Repository) SaveTestRunWithID(ctx context.Context, run testhistory.Run) (int64, error) {
	payload, err := json.Marshal(run.Verdict)
	if err != nil {
		return 0, fmt.Errorf("encode test run: %w", err)
	}
	row := testRunRecord{ScenarioID: run.ScenarioID, StartedAt: run.StartedAt, FinishedAt: run.FinishedAt, Revision: run.Revision, Payload: payload}
	if _, err := r.db.NewInsert().Model(&row).Exec(ctx); err != nil {
		return 0, fmt.Errorf("save test run: %w", err)
	}
	return row.ID, nil
}

func (r *Repository) ListTestRuns(ctx context.Context, scenarioID string, before int64) (testhistory.Page, error) {
	var rows []testRunRecord
	query := r.db.NewSelect().Model(&rows).Where("scenario_id = ?", scenarioID).OrderExpr("id DESC").Limit(testRunPageSize + 1)
	if before > 0 {
		query.Where("id < ?", before)
	}
	if err := query.Scan(ctx); err != nil {
		return testhistory.Page{}, fmt.Errorf("list test runs: %w", err)
	}
	page := testhistory.Page{}
	if len(rows) > testRunPageSize {
		rows = rows[:testRunPageSize]
		page.NextBefore = rows[len(rows)-1].ID
	}
	page.Runs = make([]testhistory.Run, 0, len(rows))
	for _, row := range rows {
		run, err := row.decodeRun()
		if err != nil {
			return testhistory.Page{}, err
		}
		page.Runs = append(page.Runs, run)
	}
	var baseline testRunRecord
	err := r.db.NewRaw(`SELECT r.* FROM scenario_test_baselines AS b
		JOIN scenario_test_runs AS r ON r.id = b.run_id AND r.scenario_id = b.scenario_id
		WHERE b.scenario_id = ?`, scenarioID).Scan(ctx, &baseline)
	if errors.Is(err, sql.ErrNoRows) {
		return page, nil
	}
	if err != nil {
		return testhistory.Page{}, fmt.Errorf("load pinned baseline: %w", err)
	}
	run, err := baseline.decodeRun()
	if err != nil {
		return testhistory.Page{}, err
	}
	page.PinnedBaseline = &run
	return page, nil
}

func (row testRunRecord) decodeRun() (testhistory.Run, error) {
	run := testhistory.Run{ID: row.ID, ScenarioID: row.ScenarioID, StartedAt: row.StartedAt, FinishedAt: row.FinishedAt, Revision: row.Revision}
	if err := json.Unmarshal(row.Payload, &run.Verdict); err != nil {
		return testhistory.Run{}, fmt.Errorf("decode test run %d: %w", row.ID, err)
	}
	return run, nil
}

func (r *Repository) ListTestBaselineRunIDs(ctx context.Context) ([]int64, error) {
	var ids []int64
	if err := r.db.NewRaw(`SELECT run_id FROM scenario_test_baselines`).Scan(ctx, &ids); err != nil {
		return nil, fmt.Errorf("list test baselines: %w", err)
	}
	return ids, nil
}

func (r *Repository) SetTestBaseline(ctx context.Context, scenarioID string, runID int64) error {
	if runID == 0 {
		if _, err := r.db.NewRaw(`DELETE FROM scenario_test_baselines WHERE scenario_id = ?`, scenarioID).Exec(ctx); err != nil {
			return fmt.Errorf("clear pinned baseline: %w", err)
		}
		return nil
	}
	result, err := r.db.NewRaw(`INSERT INTO scenario_test_baselines(scenario_id, run_id)
		SELECT scenario_id, id FROM scenario_test_runs
		WHERE scenario_id = ? AND id = ?
			AND json_extract(CAST(payload AS TEXT), '$.passed') = 1
			AND json_extract(CAST(payload AS TEXT), '$.execution') = 'completed'
		ON CONFLICT(scenario_id) DO UPDATE SET run_id = excluded.run_id`, scenarioID, runID).Exec(ctx)
	if err != nil {
		return fmt.Errorf("pin test baseline: %w", err)
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("check pinned baseline: %w", err)
	}
	if rows == 0 {
		return errors.New("baseline must be a completed passing run of this scenario")
	}
	return nil
}

func (r *Repository) ListRecentTestRuns(ctx context.Context, projectID string) ([]testhistory.RecentRun, error) {
	var rows []struct {
		ID           int64
		ScenarioID   string
		ScenarioName string
		FinishedAt   int64
		Payload      []byte
	}
	err := r.db.NewRaw(`SELECT r.id, r.scenario_id, s.name AS scenario_name, r.finished_at, r.payload
		FROM scenario_test_runs AS r JOIN scenarios AS s ON s.id = r.scenario_id
		WHERE s.project_id = ? ORDER BY r.id DESC LIMIT ?`, projectID, recentTestRunLimit).Scan(ctx, &rows)
	if err != nil {
		return nil, fmt.Errorf("list recent SIP tests: %w", err)
	}
	runs := make([]testhistory.RecentRun, 0, len(rows))
	for _, row := range rows {
		var verdict struct {
			Passed    bool
			Execution string
			Metrics   struct {
				ASR *float64
				P95 *float64
				RTP struct{ MOS *float64 }
			}
		}
		if err := json.Unmarshal(row.Payload, &verdict); err != nil {
			return nil, fmt.Errorf("decode test run %d: %w", row.ID, err)
		}
		runs = append(runs, testhistory.RecentRun{
			ID: row.ID, ScenarioID: row.ScenarioID, ScenarioName: row.ScenarioName, FinishedAt: row.FinishedAt,
			Passed: verdict.Passed, Execution: verdict.Execution, ASR: verdict.Metrics.ASR, P95: verdict.Metrics.P95, MOS: verdict.Metrics.RTP.MOS,
		})
	}
	return runs, nil
}
