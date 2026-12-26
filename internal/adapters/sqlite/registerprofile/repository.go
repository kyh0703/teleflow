package registerprofile

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"

	app "teleflow/internal/app/registerprofile"
)

type Repository struct {
	db *sql.DB
}

func NewRepository(path string) (*Repository, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("resolve register profile database: %w", err)
	}
	db, err := sql.Open(sqliteshim.ShimName, sqliteDSN(absolute))
	if err != nil {
		return nil, fmt.Errorf("failed to open register profile database: %w", err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	repo := &Repository{db: db}
	if err := repo.initTables(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return repo, nil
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
	query.Set("_synchronous", "FULL")
	dsn.RawQuery = query.Encode()
	return dsn.String()
}

func (r *Repository) initTables(ctx context.Context) error {
	statements := []string{
		"PRAGMA foreign_keys = ON",
		"PRAGMA journal_mode = WAL",
		"PRAGMA synchronous = FULL",
		"PRAGMA busy_timeout = 5000",
		`CREATE TABLE IF NOT EXISTS register_profiles (
			scope TEXT NOT NULL,
			id TEXT NOT NULL,
			revision TEXT NOT NULL,
			name TEXT NOT NULL,
			name_key TEXT NOT NULL,
			dn_count INTEGER NOT NULL,
			has_default INTEGER NOT NULL,
			default_auth_id TEXT NOT NULL,
			sealed BLOB NOT NULL,
			updated_at INTEGER NOT NULL,
			PRIMARY KEY (scope, id),
			UNIQUE (scope, name_key)
		)`,
		`CREATE TABLE IF NOT EXISTS register_defaults (
			scope TEXT NOT NULL PRIMARY KEY,
			profile_id TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS register_pins (
			scope TEXT NOT NULL,
			scenario_id TEXT NOT NULL,
			profile_id TEXT NOT NULL,
			PRIMARY KEY (scope, scenario_id)
		)`,
	}
	for _, statement := range statements {
		if _, err := r.db.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("failed to initialize register profile database: %w", err)
		}
	}
	return nil
}

func (r *Repository) Close() error {
	return r.db.Close()
}

func (r *Repository) List(ctx context.Context, scope string) ([]app.Record, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT scope, id, revision, name, name_key, dn_count, has_default, default_auth_id
		FROM register_profiles WHERE scope = ?`, scope)
	if err != nil {
		return nil, fmt.Errorf("failed to list register profiles: %w", err)
	}
	defer rows.Close()
	var records []app.Record
	for rows.Next() {
		var record app.Record
		if err := rows.Scan(&record.Scope, &record.ID, &record.Revision, &record.Name, &record.NameKey, &record.DNCount, &record.HasDefault, &record.DefaultAuthID); err != nil {
			return nil, fmt.Errorf("failed to read register profile: %w", err)
		}
		records = append(records, record)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to list register profiles: %w", err)
	}
	return records, nil
}

func (r *Repository) Get(ctx context.Context, scope, id string) (app.Record, error) {
	var record app.Record
	err := r.db.QueryRowContext(ctx, `
		SELECT scope, id, revision, name, name_key, dn_count, has_default, default_auth_id, sealed
		FROM register_profiles WHERE scope = ? AND id = ?`, scope, id).
		Scan(&record.Scope, &record.ID, &record.Revision, &record.Name, &record.NameKey, &record.DNCount, &record.HasDefault, &record.DefaultAuthID, &record.Sealed)
	if errors.Is(err, sql.ErrNoRows) {
		return app.Record{}, app.ErrRowNotFound
	}
	if err != nil {
		return app.Record{}, fmt.Errorf("failed to load register profile: %w", err)
	}
	return record, nil
}

func (r *Repository) Insert(ctx context.Context, record app.Record) error {
	result, err := r.db.ExecContext(ctx, `
		INSERT INTO register_profiles (scope, id, revision, name, name_key, dn_count, has_default, default_auth_id, sealed, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT DO NOTHING`,
		record.Scope, record.ID, record.Revision, record.Name, record.NameKey, record.DNCount, record.HasDefault, record.DefaultAuthID, record.Sealed, time.Now().UnixNano())
	if err != nil {
		return fmt.Errorf("failed to insert register profile: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to insert register profile: %w", err)
	}
	if changed != 1 {
		return app.ErrRowConflict
	}
	return nil
}

func (r *Repository) Update(ctx context.Context, revision string, record app.Record) error {
	result, err := r.db.ExecContext(ctx, `
		UPDATE register_profiles
		SET revision = ?, name = ?, name_key = ?, dn_count = ?, has_default = ?, default_auth_id = ?, sealed = ?, updated_at = ?
		WHERE scope = ? AND id = ? AND revision = ?
		AND NOT EXISTS (SELECT 1 FROM register_profiles WHERE scope = ? AND name_key = ? AND id <> ?)`,
		record.Revision, record.Name, record.NameKey, record.DNCount, record.HasDefault, record.DefaultAuthID, record.Sealed, time.Now().UnixNano(),
		record.Scope, record.ID, revision, record.Scope, record.NameKey, record.ID)
	if err != nil {
		return fmt.Errorf("failed to update register profile: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to update register profile: %w", err)
	}
	if changed == 1 {
		return nil
	}
	var current int
	if err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM register_profiles WHERE scope = ? AND id = ? AND revision = ?`, record.Scope, record.ID, revision).Scan(&current); err != nil {
		return fmt.Errorf("failed to update register profile: %w", err)
	}
	if current == 1 {
		return app.ErrRowConflict
	}
	return app.ErrRowNotFound
}

func (r *Repository) Delete(ctx context.Context, scope, id, revision string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to delete register profile: %w", err)
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `DELETE FROM register_profiles WHERE scope = ? AND id = ? AND revision = ?`, scope, id, revision)
	if err != nil {
		return fmt.Errorf("failed to delete register profile: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to delete register profile: %w", err)
	}
	if changed != 1 {
		return app.ErrRowNotFound
	}
	for _, statement := range []string{
		`DELETE FROM register_defaults WHERE scope = ? AND profile_id = ?`,
		`DELETE FROM register_pins WHERE scope = ? AND profile_id = ?`,
	} {
		if _, err := tx.ExecContext(ctx, statement, scope, id); err != nil {
			return fmt.Errorf("failed to delete register profile selection: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to delete register profile: %w", err)
	}
	return nil
}

func (r *Repository) Selection(ctx context.Context, scope string) (app.Selection, error) {
	selection := app.Selection{Pins: make(map[string]string)}
	err := r.db.QueryRowContext(ctx, `SELECT profile_id FROM register_defaults WHERE scope = ?`, scope).Scan(&selection.DefaultProfileID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return app.Selection{}, fmt.Errorf("failed to load register profile selection: %w", err)
	}
	rows, err := r.db.QueryContext(ctx, `SELECT scenario_id, profile_id FROM register_pins WHERE scope = ?`, scope)
	if err != nil {
		return app.Selection{}, fmt.Errorf("failed to load register profile selection: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var scenarioID, profileID string
		if err := rows.Scan(&scenarioID, &profileID); err != nil {
			return app.Selection{}, fmt.Errorf("failed to read register profile selection: %w", err)
		}
		selection.Pins[scenarioID] = profileID
	}
	if err := rows.Err(); err != nil {
		return app.Selection{}, fmt.Errorf("failed to load register profile selection: %w", err)
	}
	return selection, nil
}

func (r *Repository) SetDefault(ctx context.Context, scope, profileID string) error {
	if profileID == "" {
		_, err := r.db.ExecContext(ctx, `DELETE FROM register_defaults WHERE scope = ?`, scope)
		return selectionError(err)
	}
	return r.selectProfile(ctx, `
		INSERT INTO register_defaults (scope, profile_id)
		SELECT scope, id FROM register_profiles WHERE scope = ? AND id = ?
		ON CONFLICT (scope) DO UPDATE SET profile_id = excluded.profile_id`, scope, profileID)
}

func (r *Repository) Pin(ctx context.Context, scope, scenarioID, profileID string) error {
	if profileID == "" {
		_, err := r.db.ExecContext(ctx, `DELETE FROM register_pins WHERE scope = ? AND scenario_id = ?`, scope, scenarioID)
		return selectionError(err)
	}
	return r.selectProfile(ctx, `
		INSERT INTO register_pins (scope, scenario_id, profile_id)
		SELECT scope, ?, id FROM register_profiles WHERE scope = ? AND id = ?
		ON CONFLICT (scope, scenario_id) DO UPDATE SET profile_id = excluded.profile_id`, scenarioID, scope, profileID)
}

func (r *Repository) PinIfUnset(ctx context.Context, scope, scenarioID, profileID string) error {
	err := r.selectProfile(ctx, `
		INSERT INTO register_pins (scope, scenario_id, profile_id)
		SELECT scope, ?, id FROM register_profiles WHERE scope = ? AND id = ?
		ON CONFLICT (scope, scenario_id) DO NOTHING`, scenarioID, scope, profileID)
	if !errors.Is(err, app.ErrRowNotFound) {
		return err
	}
	var profiles int
	if err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM register_profiles WHERE scope = ? AND id = ?`, scope, profileID).Scan(&profiles); err != nil {
		return selectionError(err)
	}
	if profiles == 0 {
		return app.ErrRowNotFound
	}
	return nil
}

func (r *Repository) selectProfile(ctx context.Context, statement string, args ...any) error {
	result, err := r.db.ExecContext(ctx, statement, args...)
	if err != nil {
		return selectionError(err)
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return selectionError(err)
	}
	if changed == 0 {
		return app.ErrRowNotFound
	}
	return nil
}

func selectionError(err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("failed to save register profile selection: %w", err)
}
