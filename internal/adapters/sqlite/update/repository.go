package update

import (
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"

	"teleflow/internal/core/update/domain"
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

func (r *Repository) initTables() error {
	schema := `
	CREATE TABLE IF NOT EXISTS update_settings (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		manifest_url TEXT NOT NULL DEFAULT '',
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);

	CREATE TABLE IF NOT EXISTS update_checks (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		checked_at DATETIME,
		status TEXT NOT NULL DEFAULT 'idle',
		app_version TEXT NOT NULL DEFAULT '',
		remote_version TEXT NOT NULL DEFAULT '',
		update_available INTEGER NOT NULL DEFAULT 0,
		platform_key TEXT NOT NULL DEFAULT '',
		download_url TEXT NOT NULL DEFAULT '',
		size INTEGER NOT NULL DEFAULT 0,
		checksum TEXT NOT NULL DEFAULT '',
		mandatory INTEGER NOT NULL DEFAULT 0,
		release_notes TEXT NOT NULL DEFAULT '',
		error TEXT NOT NULL DEFAULT '',
		raw_manifest TEXT NOT NULL DEFAULT ''
	);

	INSERT OR IGNORE INTO update_settings (id, manifest_url) VALUES (1, '');
	INSERT OR IGNORE INTO update_checks (id, status) VALUES (1, ?);
	`
	if _, err := r.db.Exec(schema, string(domain.StatusIdle)); err != nil {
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

func (r *Repository) ManifestURL() (string, error) {
	var manifestURL string
	err := r.db.QueryRow(`SELECT manifest_url FROM update_settings WHERE id = 1`).Scan(&manifestURL)
	return manifestURL, err
}

func (r *Repository) SaveManifestURL(manifestURL string) error {
	_, err := r.db.Exec(
		`UPDATE update_settings SET manifest_url = ?, updated_at = ? WHERE id = 1`,
		strings.TrimSpace(manifestURL),
		time.Now(),
	)
	if err != nil {
		return fmt.Errorf("failed to save update manifest URL: %w", err)
	}
	return nil
}

func (r *Repository) ResetState(appVersion, platformKey string) error {
	_, err := r.db.Exec(`
		UPDATE update_checks
		SET checked_at = NULL, status = ?, app_version = ?, remote_version = '',
			update_available = 0, platform_key = ?, download_url = '', size = 0,
			checksum = '', mandatory = 0, release_notes = '', error = '', raw_manifest = ''
		WHERE id = 1
	`, string(domain.StatusIdle), appVersion, platformKey)
	if err != nil {
		return fmt.Errorf("failed to reset update check state: %w", err)
	}
	return nil
}

func (r *Repository) State(appVersion, platformKey string) (*domain.State, error) {
	manifestURL, err := r.ManifestURL()
	if err != nil {
		return nil, fmt.Errorf("failed to load update settings: %w", err)
	}

	state := &domain.State{
		AppVersion:  appVersion,
		ManifestURL: manifestURL,
		Status:      domain.StatusIdle,
		PlatformKey: platformKey,
	}

	var checkedAt sql.NullTime
	var status string
	var updateAvailable, mandatory int
	err = r.db.QueryRow(`
		SELECT checked_at, status, remote_version, update_available, platform_key,
			download_url, size, checksum, mandatory, release_notes, error
		FROM update_checks
		WHERE id = 1
	`).Scan(
		&checkedAt,
		&status,
		&state.RemoteVersion,
		&updateAvailable,
		&state.PlatformKey,
		&state.DownloadURL,
		&state.Size,
		&state.Checksum,
		&mandatory,
		&state.ReleaseNotes,
		&state.Error,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to load update check state: %w", err)
	}
	if checkedAt.Valid {
		state.CheckedAt = checkedAt.Time
	}
	state.Status = domain.Status(status)
	state.UpdateAvailable = updateAvailable != 0
	state.Mandatory = mandatory != 0
	if state.PlatformKey == "" {
		state.PlatformKey = platformKey
	}
	return state, nil
}

func (r *Repository) SaveState(state domain.State, rawManifest []byte) error {
	_, err := r.db.Exec(`
		UPDATE update_checks
		SET checked_at = ?, status = ?, app_version = ?, remote_version = ?,
			update_available = ?, platform_key = ?, download_url = ?, size = ?,
			checksum = ?, mandatory = ?, release_notes = ?, error = ?, raw_manifest = ?
		WHERE id = 1
	`,
		state.CheckedAt,
		string(state.Status),
		state.AppVersion,
		state.RemoteVersion,
		boolInt(state.UpdateAvailable),
		state.PlatformKey,
		state.DownloadURL,
		state.Size,
		state.Checksum,
		boolInt(state.Mandatory),
		state.ReleaseNotes,
		state.Error,
		string(rawManifest),
	)
	if err != nil {
		return fmt.Errorf("failed to save update check state: %w", err)
	}
	return nil
}

func boolInt(value bool) int {
	if value {
		return 1
	}
	return 0
}
