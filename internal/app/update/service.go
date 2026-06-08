package update

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type State struct {
	AppVersion      string    `json:"appVersion"`
	ManifestURL     string    `json:"manifestUrl"`
	CheckedAt       time.Time `json:"checkedAt,omitempty"`
	Status          string    `json:"status"`
	RemoteVersion   string    `json:"remoteVersion,omitempty"`
	UpdateAvailable bool      `json:"updateAvailable"`
	PlatformKey     string    `json:"platformKey"`
	DownloadURL     string    `json:"downloadUrl,omitempty"`
	Size            int64     `json:"size,omitempty"`
	Checksum        string    `json:"checksum,omitempty"`
	Mandatory       bool      `json:"mandatory"`
	ReleaseNotes    string    `json:"releaseNotes,omitempty"`
	Error           string    `json:"error,omitempty"`
}

type Repository struct {
	db *sql.DB
}

type Service struct {
	repo       *Repository
	appVersion string
	client     *http.Client
}

type manifest struct {
	Version      string                      `json:"version"`
	ReleaseDate  string                      `json:"release_date"`
	ReleaseNotes string                      `json:"release_notes"`
	Platforms    map[string]manifestPlatform `json:"platforms"`
	Minimum      string                      `json:"minimum_version"`
	Mandatory    bool                        `json:"mandatory"`
}

type manifestPlatform struct {
	URL      string `json:"url"`
	Size     int64  `json:"size"`
	Checksum string `json:"checksum"`
}

func NewRepository(dbPath string) (*Repository, error) {
	db, err := sql.Open("sqlite", sqliteDSN(dbPath))
	if err != nil {
		return nil, fmt.Errorf("failed to open update database: %w", err)
	}

	repo := &Repository{db: db}
	if err := repo.initTables(); err != nil {
		_ = db.Close()
		return nil, err
	}

	return repo, nil
}

func NewService(repo *Repository, appVersion string) *Service {
	return &Service{
		repo:       repo,
		appVersion: appVersion,
		client: &http.Client{
			Timeout: 10 * time.Second,
		},
	}
}

func sqliteDSN(dbPath string) string {
	path := filepath.ToSlash(dbPath)
	if filepath.IsAbs(dbPath) && len(path) > 0 && path[0] != '/' {
		path = "/" + path
	}

	dsn := &url.URL{Scheme: "file", Path: path}
	query := dsn.Query()
	query.Add("_pragma", "foreign_keys(1)")
	query.Add("_pragma", "journal_mode(WAL)")
	query.Add("_pragma", "synchronous(NORMAL)")
	query.Add("_pragma", "busy_timeout(5000)")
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
	INSERT OR IGNORE INTO update_checks (id, status) VALUES (1, 'idle');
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

func (r *Repository) ResetState(appVersion string) error {
	_, err := r.db.Exec(`
		UPDATE update_checks
		SET checked_at = NULL, status = 'idle', app_version = ?, remote_version = '',
			update_available = 0, platform_key = ?, download_url = '', size = 0,
			checksum = '', mandatory = 0, release_notes = '', error = '', raw_manifest = ''
		WHERE id = 1
	`, appVersion, platformKey())
	if err != nil {
		return fmt.Errorf("failed to reset update check state: %w", err)
	}
	return nil
}

func (r *Repository) State(appVersion string) (*State, error) {
	manifestURL, err := r.ManifestURL()
	if err != nil {
		return nil, fmt.Errorf("failed to load update settings: %w", err)
	}

	state := &State{
		AppVersion:  appVersion,
		ManifestURL: manifestURL,
		Status:      "idle",
		PlatformKey: platformKey(),
	}

	var checkedAt sql.NullTime
	var updateAvailable, mandatory int
	err = r.db.QueryRow(`
		SELECT checked_at, status, remote_version, update_available, platform_key,
			download_url, size, checksum, mandatory, release_notes, error
		FROM update_checks
		WHERE id = 1
	`).Scan(
		&checkedAt,
		&state.Status,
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
	state.UpdateAvailable = updateAvailable != 0
	state.Mandatory = mandatory != 0
	if state.PlatformKey == "" {
		state.PlatformKey = platformKey()
	}
	return state, nil
}

func (r *Repository) SaveState(state State, rawManifest []byte) error {
	_, err := r.db.Exec(`
		UPDATE update_checks
		SET checked_at = ?, status = ?, app_version = ?, remote_version = ?,
			update_available = ?, platform_key = ?, download_url = ?, size = ?,
			checksum = ?, mandatory = ?, release_notes = ?, error = ?, raw_manifest = ?
		WHERE id = 1
	`,
		state.CheckedAt,
		state.Status,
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

func (s *Service) CurrentVersion() string {
	return s.appVersion
}

func (s *Service) State() (*State, error) {
	return s.repo.State(s.appVersion)
}

func (s *Service) SaveManifestURL(manifestURL string) (*State, error) {
	trimmed := strings.TrimSpace(manifestURL)
	if trimmed != "" {
		parsed, err := url.ParseRequestURI(trimmed)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return nil, fmt.Errorf("manifest URL must be an HTTP or HTTPS URL")
		}
	}
	previous, err := s.repo.ManifestURL()
	if err != nil {
		return nil, fmt.Errorf("failed to load update settings: %w", err)
	}
	if err := s.repo.SaveManifestURL(trimmed); err != nil {
		return nil, err
	}
	if strings.TrimSpace(previous) != trimmed {
		if err := s.repo.ResetState(s.appVersion); err != nil {
			return nil, err
		}
	}
	return s.State()
}

func (s *Service) Check(ctx context.Context) (*State, error) {
	manifestURL, err := s.repo.ManifestURL()
	if err != nil {
		return nil, err
	}
	manifestURL = strings.TrimSpace(manifestURL)
	if manifestURL == "" {
		state := State{
			AppVersion:  s.appVersion,
			ManifestURL: manifestURL,
			CheckedAt:   time.Now(),
			Status:      "error",
			PlatformKey: platformKey(),
			Error:       "manifest URL is empty",
		}
		if err := s.repo.SaveState(state, nil); err != nil {
			return nil, err
		}
		return &state, nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, manifestURL, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to create update manifest request: %w", err)
	}

	res, err := s.client.Do(req)
	if err != nil {
		state := s.errorState(manifestURL, err.Error())
		if err := s.repo.SaveState(state, nil); err != nil {
			return nil, err
		}
		return &state, nil
	}
	defer res.Body.Close()

	if res.StatusCode < 200 || res.StatusCode >= 300 {
		state := s.errorState(manifestURL, fmt.Sprintf("manifest request failed with status %d", res.StatusCode))
		if err := s.repo.SaveState(state, nil); err != nil {
			return nil, err
		}
		return &state, nil
	}

	var parsed manifest
	decoder := json.NewDecoder(res.Body)
	if err := decoder.Decode(&parsed); err != nil {
		state := s.errorState(manifestURL, fmt.Sprintf("failed to parse manifest: %v", err))
		if err := s.repo.SaveState(state, nil); err != nil {
			return nil, err
		}
		return &state, nil
	}

	rawManifest, _ := json.Marshal(parsed)
	key := platformKey()
	platform := parsed.Platforms[key]
	updateAvailable := compareVersions(parsed.Version, s.appVersion) > 0
	state := State{
		AppVersion:      s.appVersion,
		ManifestURL:     manifestURL,
		CheckedAt:       time.Now(),
		Status:          "current",
		RemoteVersion:   parsed.Version,
		UpdateAvailable: updateAvailable,
		PlatformKey:     key,
		DownloadURL:     platform.URL,
		Size:            platform.Size,
		Checksum:        platform.Checksum,
		Mandatory:       parsed.Mandatory,
		ReleaseNotes:    parsed.ReleaseNotes,
	}
	if updateAvailable {
		state.Status = "available"
	}
	if parsed.Version == "" {
		state.Status = "error"
		state.Error = "manifest version is empty"
	}
	if updateAvailable && platform.URL == "" {
		state.Status = "error"
		state.Error = fmt.Sprintf("manifest has no asset for platform %s", key)
	}

	if err := s.repo.SaveState(state, rawManifest); err != nil {
		return nil, err
	}
	return &state, nil
}

func (s *Service) errorState(manifestURL, message string) State {
	return State{
		AppVersion:  s.appVersion,
		ManifestURL: manifestURL,
		CheckedAt:   time.Now(),
		Status:      "error",
		PlatformKey: platformKey(),
		Error:       message,
	}
}

func platformKey() string {
	goos := runtime.GOOS
	if goos == "darwin" {
		goos = "macos"
	}
	return goos + "-" + runtime.GOARCH
}

func boolInt(value bool) int {
	if value {
		return 1
	}
	return 0
}

func compareVersions(left, right string) int {
	leftCore, leftPre := splitVersion(left)
	rightCore, rightPre := splitVersion(right)
	for i := 0; i < 3; i++ {
		if leftCore[i] > rightCore[i] {
			return 1
		}
		if leftCore[i] < rightCore[i] {
			return -1
		}
	}
	if leftPre == rightPre {
		return 0
	}
	if leftPre == "" {
		return 1
	}
	if rightPre == "" {
		return -1
	}
	return strings.Compare(leftPre, rightPre)
}

func splitVersion(value string) ([3]int, string) {
	var parts [3]int
	trimmed := strings.TrimPrefix(strings.TrimSpace(value), "v")
	core, prerelease, _ := strings.Cut(trimmed, "-")
	for i, item := range strings.Split(core, ".") {
		if i >= len(parts) {
			break
		}
		parsed, _ := strconv.Atoi(item)
		parts[i] = parsed
	}
	return parts, prerelease
}
