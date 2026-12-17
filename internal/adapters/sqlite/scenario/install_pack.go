package scenario

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/uptrace/bun"

	"teleflow/internal/core/scenario/domain"
)

func (r *Repository) InstallScenarioPack(ctx context.Context, id string, build func() ([]domain.Scenario, error)) error {
	return r.db.RunInTx(ctx, &sql.TxOptions{}, func(ctx context.Context, tx bun.Tx) error {
		result, err := tx.NewRaw("INSERT INTO installed_scenario_packs (id) VALUES (?) ON CONFLICT (id) DO NOTHING", id).Exec(ctx)
		if err != nil {
			return fmt.Errorf("claim scenario pack %q: %w", id, err)
		}
		added, err := result.RowsAffected()
		if err != nil || added == 0 {
			return err
		}
		scenarios, err := build()
		if err != nil {
			return fmt.Errorf("build scenario pack %q: %w", id, err)
		}
		now := time.Now()
		for i, entry := range scenarios {
			at := now.Add(-time.Duration(i) * time.Millisecond)
			record := scenarioRecord{ID: entry.ID, ProjectID: entry.ProjectID, Name: entry.Name, FlowData: entry.FlowData, CreatedAt: at, UpdatedAt: at}
			if _, err := tx.NewInsert().Model(&record).On("CONFLICT (id) DO NOTHING").Exec(ctx); err != nil {
				return fmt.Errorf("install scenario %q: %w", entry.ID, err)
			}
		}
		return nil
	})
}
