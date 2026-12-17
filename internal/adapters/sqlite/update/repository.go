package update

import (
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"
)

type Repository struct {
	db *sql.DB
}

func NewRepository(dbPath string) (*Repository, error) {
	db, err := sql.Open(sqliteshim.ShimName, sqliteDSN(dbPath))
	if err != nil {
		return nil, fmt.Errorf("failed to open update database: %w", err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	repo := &Repository{db: db}
	if err := repo.initTables(); err != nil {
		_ = db.Close()
		return nil, err
	}

	return repo, nil
}

func sqliteDSN(dbPath string) string {
	path := filepath.ToSlash(dbPath)
	if filepath.IsAbs(path) && len(path) > 0 && path[0] != '/' {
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

func (r *Repository) initTables() error {
	schema := `
	CREATE TABLE IF NOT EXISTS update_preferences (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		auto_update INTEGER NOT NULL DEFAULT 1,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);

	INSERT OR IGNORE INTO update_preferences (id, auto_update) VALUES (1, 1);
	`
	if _, err := r.db.Exec(schema); err != nil {
		return fmt.Errorf("failed to initialize update tables: %w", err)
	}
	return nil
}

func (r *Repository) Close() error {
	if r.db != nil {
		return r.db.Close()
	}
	return nil
}

func (r *Repository) AutoUpdate() (bool, error) {
	var auto bool
	err := r.db.QueryRow(`SELECT auto_update FROM update_preferences WHERE id = 1`).Scan(&auto)
	if err != nil {
		return false, fmt.Errorf("failed to load update settings: %w", err)
	}
	return auto, nil
}

func (r *Repository) SaveAutoUpdate(enabled bool) error {
	_, err := r.db.Exec(
		`UPDATE update_preferences SET auto_update = ?, updated_at = ? WHERE id = 1`,
		enabled,
		time.Now(),
	)
	if err != nil {
		return fmt.Errorf("failed to save update settings: %w", err)
	}
	return nil
}
