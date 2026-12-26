package scenario

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"time"

	"github.com/google/uuid"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/sqlitedialect"
	"github.com/uptrace/bun/driver/sqliteshim"

	"teleflow/internal/core/scenario/domain"
)

type scenarioRecord struct {
	bun.BaseModel `bun:"table:scenarios"`

	ID        string    `bun:"id,pk"`
	ProjectID string    `bun:"project_id,notnull"`
	Name      string    `bun:"name,notnull"`
	FlowData  string    `bun:"flow_data,notnull"`
	CreatedAt time.Time `bun:"created_at"`
	UpdatedAt time.Time `bun:"updated_at"`
}

func (s scenarioRecord) toScenario() *domain.Scenario {
	return &domain.Scenario{
		ID:        s.ID,
		ProjectID: s.ProjectID,
		Name:      s.Name,
		FlowData:  s.FlowData,
		CreatedAt: s.CreatedAt,
		UpdatedAt: s.UpdatedAt,
	}
}

func (s scenarioRecord) toListItem() domain.ScenarioListItem {
	return domain.ScenarioListItem{
		ID:        s.ID,
		ProjectID: s.ProjectID,
		Name:      s.Name,
		CreatedAt: s.CreatedAt,
		UpdatedAt: s.UpdatedAt,
	}
}

// Repository provides CRUD operations for scenarios using Bun with SQLite.
type Repository struct {
	db *bun.DB
}

type scenarioNotFoundError struct {
	id string
}

func (e scenarioNotFoundError) Error() string {
	return fmt.Sprintf("scenario %q not found", e.id)
}

func (e scenarioNotFoundError) Unwrap() error {
	return sql.ErrNoRows
}

func newScenarioNotFoundError(id string) error {
	return scenarioNotFoundError{id: id}
}

func sqliteDSN(dbPath string) string {
	path := filepath.ToSlash(dbPath)
	if filepath.IsAbs(dbPath) && len(path) > 0 && path[0] != '/' {
		path = "/" + path
	}

	dsn := &url.URL{Scheme: "file", Path: path}
	query := dsn.Query()
	query.Set("cache", "shared")
	query.Set("mode", "rwc")
	query.Set("_busy_timeout", "5000")
	query.Set("_foreign_keys", "1")
	query.Set("_journal_mode", "WAL")
	query.Set("_synchronous", "NORMAL")
	dsn.RawQuery = query.Encode()
	return dsn.String()
}

// NewRepository creates a new scenario repository with the given database path
func NewRepository(dbPath string) (*Repository, error) {
	absolute, err := filepath.Abs(dbPath)
	if err != nil {
		return nil, fmt.Errorf("resolve scenario database: %w", err)
	}
	dsn := sqliteDSN(absolute)
	sqldb, err := sql.Open(sqliteshim.ShimName, dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to open database: %w", err)
	}
	sqldb.SetMaxOpenConns(1)
	sqldb.SetMaxIdleConns(1)

	db := bun.NewDB(sqldb, sqlitedialect.New())

	repo := &Repository{db: db}
	ctx := context.Background()
	if err := repo.configureSQLite(ctx); err != nil {
		db.Close()
		return nil, err
	}
	if err := repo.initTables(ctx); err != nil {
		db.Close()
		return nil, err
	}

	return repo, nil
}

func (r *Repository) configureSQLite(ctx context.Context) error {
	statements := []string{
		"PRAGMA foreign_keys = ON",
		"PRAGMA journal_mode = WAL",
		"PRAGMA synchronous = NORMAL",
		"PRAGMA busy_timeout = 5000",
	}

	for _, statement := range statements {
		if _, err := r.db.NewRaw(statement).Exec(ctx); err != nil {
			return fmt.Errorf("failed to configure sqlite: %w", err)
		}
	}

	return nil
}

// initTables creates the database schema and seeds default project
func (r *Repository) initTables(ctx context.Context) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS projects (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS scenarios (
			id TEXT PRIMARY KEY,
			project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			flow_data TEXT NOT NULL DEFAULT '{}',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS scenario_test_runs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			scenario_id TEXT NOT NULL REFERENCES scenarios(id) ON DELETE CASCADE,
			started_at INTEGER NOT NULL,
			finished_at INTEGER NOT NULL,
			revision TEXT NOT NULL,
			payload BLOB NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS scenario_test_runs_latest ON scenario_test_runs(scenario_id, id DESC)`,
		`CREATE TABLE IF NOT EXISTS scenario_test_baselines (
			scenario_id TEXT PRIMARY KEY REFERENCES scenarios(id) ON DELETE CASCADE,
			run_id INTEGER NOT NULL REFERENCES scenario_test_runs(id) ON DELETE CASCADE
		)`,
		`CREATE TABLE IF NOT EXISTS installed_scenario_packs (
			id TEXT PRIMARY KEY
		)`,
		"INSERT OR IGNORE INTO projects (id, name) VALUES ('default', 'Default Project')",
	}

	for _, statement := range statements {
		if _, err := r.db.NewRaw(statement).Exec(ctx); err != nil {
			return fmt.Errorf("failed to initialize tables: %w", err)
		}
	}

	return nil
}

func checkScenarioMutationResult(result sql.Result, err error, id, failureMessage string) error {
	if err != nil {
		return fmt.Errorf("%s: %w", failureMessage, err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return newScenarioNotFoundError(id)
	}

	return nil
}

// CreateScenario creates a new scenario with the given name
func (r *Repository) CreateScenario(ctx context.Context, projectID, name string) (*domain.Scenario, error) {
	return r.CreateScenarioWithFlowData(ctx, projectID, name, "{}")
}

func (r *Repository) CreateScenarioWithFlowData(ctx context.Context, projectID, name, flowData string) (*domain.Scenario, error) {
	id := uuid.New().String()
	now := time.Now()

	record := &scenarioRecord{
		ID:        id,
		ProjectID: projectID,
		Name:      name,
		FlowData:  flowData,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if _, err := r.db.NewInsert().Model(record).Exec(ctx); err != nil {
		return nil, fmt.Errorf("failed to create scenario: %w", err)
	}

	return record.toScenario(), nil
}

// SaveScenario updates the flow data for an existing scenario
func (r *Repository) SaveScenario(ctx context.Context, id, flowData string) error {
	result, err := r.db.NewUpdate().
		Model((*scenarioRecord)(nil)).
		Set("flow_data = ?", flowData).
		Set("updated_at = ?", time.Now()).
		Where("id = ?", id).
		Returning("NULL").
		Exec(ctx)

	return checkScenarioMutationResult(result, err, id, "failed to save scenario")
}
func (r *Repository) ReplaceRegisterFlow(ctx context.Context, id, previous, clean string) error {
	result, err := r.db.NewRaw(
		"UPDATE scenarios SET flow_data = ?, updated_at = ? WHERE id = ? AND flow_data = ?",
		clean, time.Now(), id, previous,
	).Exec(ctx)
	if err != nil {
		return fmt.Errorf("failed to replace legacy register flow: %w", err)
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}
	if rows != 1 {
		return errors.New("register_profile_changed")
	}
	return nil
}

// LoadScenario retrieves a scenario by ID
func (r *Repository) LoadScenario(ctx context.Context, id string) (*domain.Scenario, error) {
	record := new(scenarioRecord)
	if err := r.db.NewSelect().
		Model(record).
		Where("id = ?", id).
		Scan(ctx); err != nil {
		return nil, err
	}

	return record.toScenario(), nil
}

// ListScenarios retrieves all scenarios for a project, ordered by updated_at DESC
func (r *Repository) ListScenarios(ctx context.Context, projectID string) ([]domain.ScenarioListItem, error) {
	var records []scenarioRecord
	if err := r.db.NewSelect().
		Model(&records).
		Column("id", "project_id", "name", "created_at", "updated_at").
		Where("project_id = ?", projectID).
		Order("updated_at DESC").
		Scan(ctx); err != nil {
		return nil, fmt.Errorf("failed to list scenarios: %w", err)
	}

	scenarios := make([]domain.ScenarioListItem, 0, len(records))
	for _, record := range records {
		scenarios = append(scenarios, record.toListItem())
	}

	return scenarios, nil
}

// DeleteScenario removes a scenario by ID
func (r *Repository) DeleteScenario(ctx context.Context, id string) error {
	result, err := r.db.NewDelete().
		Model((*scenarioRecord)(nil)).
		Where("id = ?", id).
		Returning("NULL").
		Exec(ctx)

	return checkScenarioMutationResult(result, err, id, "failed to delete scenario")
}

// RenameScenario updates the name of a scenario
func (r *Repository) RenameScenario(ctx context.Context, id, newName string) error {
	result, err := r.db.NewUpdate().
		Model((*scenarioRecord)(nil)).
		Set("name = ?", newName).
		Set("updated_at = ?", time.Now()).
		Where("id = ?", id).
		Returning("NULL").
		Exec(ctx)

	return checkScenarioMutationResult(result, err, id, "failed to rename scenario")
}

// Close closes the database connection
func (r *Repository) Close() error {
	if r.db != nil {
		return r.db.Close()
	}
	return nil
}
