package runlog

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	app "teleflow/internal/app/runlog"
)

const (
	retentionKey    = "retention"
	keptFailedRuns  = 50
	minRetainBytes  = 64 << 20
	maxRetainBytes  = 1 << 40
	maxRetainDays   = 3650
	retentionPeriod = 24 * time.Hour
)

var ErrRawNotStored = errors.New("raw SIP message not stored: raw storage was off when it was recorded")

var defaultRetention = app.Retention{Days: 30, MaxBytes: 2 << 30, StoreRaw: true}

func validateRetention(r app.Retention) error {
	if r.Days < 1 || r.Days > maxRetainDays {
		return fmt.Errorf("retention days must be between 1 and %d, got %d", maxRetainDays, r.Days)
	}
	if r.RecordingDays < 0 || r.RecordingDays > maxRetainDays {
		return fmt.Errorf("recording retention days must be between 0 and %d, got %d", maxRetainDays, r.RecordingDays)
	}
	if r.MaxBytes < minRetainBytes || r.MaxBytes > maxRetainBytes {
		return fmt.Errorf("retention size must be between 64 MiB and 1 TiB, got %d bytes", r.MaxBytes)
	}
	return nil
}

func loadRetention(db *sql.DB) (app.Retention, error) {
	var value string
	err := db.QueryRow(`SELECT value FROM settings WHERE key=?`, retentionKey).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return defaultRetention, nil
	}
	if err != nil {
		return app.Retention{}, fmt.Errorf("read log retention: %w", err)
	}
	var r app.Retention
	if err = json.Unmarshal([]byte(value), &r); err == nil {
		err = validateRetention(r)
	}
	if err != nil {
		return app.Retention{}, fmt.Errorf("read log retention: %w", err)
	}
	return r, nil
}

func (s *Store) currentRetention() app.Retention {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.retention
}

func (s *Store) SetRetention(ctx context.Context, r app.Retention) (app.Storage, error) {
	if err := validateRetention(r); err != nil {
		return app.Storage{}, err
	}
	value, err := json.Marshal(r)
	if err != nil {
		return app.Storage{}, err
	}
	if _, err = s.db.ExecContext(ctx, `INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, retentionKey, string(value)); err != nil {
		return app.Storage{}, fmt.Errorf("save log retention: %w", err)
	}
	s.mu.Lock()
	s.retention = r
	s.mu.Unlock()
	if err = s.Retain(ctx, time.Now(), time.Duration(r.Days)*retentionPeriod, r.MaxBytes); err != nil {
		return app.Storage{}, err
	}
	return s.Storage(ctx)
}

func (s *Store) Storage(ctx context.Context) (app.Storage, error) {
	st := app.Storage{Path: s.path, Retention: s.currentRetention()}
	var err error
	if st.Bytes, err = s.usedBytes(ctx); err != nil {
		return app.Storage{}, err
	}
	if err = s.db.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(pinned),0) FROM runs`).Scan(&st.Runs, &st.Pinned); err != nil {
		return app.Storage{}, err
	}
	return st, nil
}

func (s *Store) Clear(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM runs WHERE outcome!='running'`); err != nil {
		return err
	}
	if err := s.removeDetachedRecordings(ctx); err != nil {
		return err
	}
	return s.reclaim(ctx)
}

func (s *Store) usedBytes(ctx context.Context) (int64, error) {
	var pages, free, size int64
	if err := s.db.QueryRowContext(ctx, `PRAGMA page_count`).Scan(&pages); err != nil {
		return 0, err
	}
	if err := s.db.QueryRowContext(ctx, `PRAGMA freelist_count`).Scan(&free); err != nil {
		return 0, err
	}
	if err := s.db.QueryRowContext(ctx, `PRAGMA page_size`).Scan(&size); err != nil {
		return 0, err
	}
	return (pages - free) * size, nil
}

func (s *Store) reclaim(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `PRAGMA incremental_vacuum`); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`)
	return err
}
