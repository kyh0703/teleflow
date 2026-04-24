package settings

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/sqlitedialect"
	"github.com/uptrace/bun/driver/sqliteshim"
)

type pbxInstanceRecord struct {
	bun.BaseModel `bun:"table:pbx_instances"`

	ID               string    `bun:"id,pk"`
	Name             string    `bun:"name,notnull"`
	Host             string    `bun:"host,notnull"`
	Port             string    `bun:"port,notnull"`
	Transport        string    `bun:"transport,notnull"`
	RegisterInterval string    `bun:"register_interval,notnull"`
	CreatedAt        time.Time `bun:"created_at"`
	UpdatedAt        time.Time `bun:"updated_at"`
}

func (r pbxInstanceRecord) toPBXInstance() PBXInstance {
	return PBXInstance{
		ID:               r.ID,
		Name:             r.Name,
		Host:             r.Host,
		Port:             r.Port,
		Transport:        r.Transport,
		RegisterInterval: r.RegisterInterval,
		CreatedAt:        r.CreatedAt,
		UpdatedAt:        r.UpdatedAt,
	}
}

type Repository struct {
	db *bun.DB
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

func NewRepository(dbPath string) (*Repository, error) {
	sqldb, err := sql.Open(sqliteshim.ShimName, sqliteDSN(dbPath))
	if err != nil {
		return nil, fmt.Errorf("failed to open settings database: %w", err)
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
			return fmt.Errorf("failed to configure settings sqlite: %w", err)
		}
	}

	return nil
}

func (r *Repository) initTables(ctx context.Context) error {
	_, err := r.db.NewRaw(`
		CREATE TABLE IF NOT EXISTS pbx_instances (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			host TEXT NOT NULL DEFAULT '',
			port TEXT NOT NULL DEFAULT '5060',
			transport TEXT NOT NULL DEFAULT 'UDP',
			register_interval TEXT NOT NULL DEFAULT '300',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)
	`).Exec(ctx)
	if err != nil {
		return fmt.Errorf("failed to initialize pbx_instances table: %w", err)
	}

	return nil
}

func normalizeTransport(value string) string {
	if strings.EqualFold(strings.TrimSpace(value), "TCP") {
		return "TCP"
	}
	return "UDP"
}

func normalizePBXInstance(input PBXInstance) PBXInstance {
	if strings.TrimSpace(input.Name) == "" {
		input.Name = "SIP"
	}
	input.Host = strings.TrimSpace(input.Host)
	if strings.TrimSpace(input.Port) == "" {
		input.Port = "5060"
	} else {
		input.Port = strings.TrimSpace(input.Port)
	}
	input.Transport = normalizeTransport(input.Transport)
	if strings.TrimSpace(input.RegisterInterval) == "" {
		input.RegisterInterval = "300"
	} else {
		input.RegisterInterval = strings.TrimSpace(input.RegisterInterval)
	}
	return input
}

func (r *Repository) ListPBXInstances() ([]PBXInstance, error) {
	var records []pbxInstanceRecord
	if err := r.db.NewSelect().
		Model(&records).
		Order("created_at ASC", "id ASC").
		Scan(context.Background()); err != nil {
		return nil, fmt.Errorf("failed to list PBX instances: %w", err)
	}

	instances := make([]PBXInstance, 0, len(records))
	for _, record := range records {
		instances = append(instances, record.toPBXInstance())
	}
	return instances, nil
}

func (r *Repository) CreatePBXInstance() (*PBXInstance, error) {
	existing, err := r.ListPBXInstances()
	if err != nil {
		return nil, err
	}

	now := time.Now()
	record := &pbxInstanceRecord{
		ID:               uuid.New().String(),
		Name:             fmt.Sprintf("SIP %d", len(existing)+1),
		Host:             "",
		Port:             "5060",
		Transport:        "UDP",
		RegisterInterval: "300",
		CreatedAt:        now,
		UpdatedAt:        now,
	}

	if _, err := r.db.NewInsert().Model(record).Exec(context.Background()); err != nil {
		return nil, fmt.Errorf("failed to create PBX instance: %w", err)
	}

	instance := record.toPBXInstance()
	return &instance, nil
}

func (r *Repository) UpdatePBXInstance(instance PBXInstance) (*PBXInstance, error) {
	instance = normalizePBXInstance(instance)
	now := time.Now()

	result, err := r.db.NewUpdate().
		Model((*pbxInstanceRecord)(nil)).
		Set("name = ?", instance.Name).
		Set("host = ?", instance.Host).
		Set("port = ?", instance.Port).
		Set("transport = ?", instance.Transport).
		Set("register_interval = ?", instance.RegisterInterval).
		Set("updated_at = ?", now).
		Where("id = ?", instance.ID).
		Returning("NULL").
		Exec(context.Background())
	if err != nil {
		return nil, fmt.Errorf("failed to update PBX instance: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return nil, fmt.Errorf("failed to get rows affected: %w", err)
	}
	if rows == 0 {
		return nil, fmt.Errorf("PBX instance %q not found", instance.ID)
	}

	instance.UpdatedAt = now
	return &instance, nil
}

func (r *Repository) DeletePBXInstance(id string) error {
	result, err := r.db.NewDelete().
		Model((*pbxInstanceRecord)(nil)).
		Where("id = ?", id).
		Returning("NULL").
		Exec(context.Background())
	if err != nil {
		return fmt.Errorf("failed to delete PBX instance: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}
	if rows == 0 {
		return fmt.Errorf("PBX instance %q not found", id)
	}

	return nil
}

func (r *Repository) GetPBXInstance(id string) (*PBXInstance, error) {
	record := new(pbxInstanceRecord)
	if err := r.db.NewSelect().
		Model(record).
		Where("id = ?", id).
		Scan(context.Background()); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to load PBX instance: %w", err)
	}

	instance := record.toPBXInstance()
	return &instance, nil
}

func (r *Repository) Close() error {
	if r.db != nil {
		return r.db.Close()
	}
	return nil
}
