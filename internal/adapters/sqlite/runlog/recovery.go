package runlog

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"

	"github.com/google/uuid"
)

func (s *Store) runOwner() (string, error) {
	if s.owner != nil {
		return filepath.Base(s.owner.Name()), nil
	}
	if err := os.MkdirAll(s.ownerDir, 0700); err != nil {
		return "", err
	}
	id, err := uuid.NewRandom()
	if err != nil {
		return "", err
	}
	path := filepath.Join(s.ownerDir, id.String())
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return "", err
	}
	locked, err := tryLockOwner(f)
	if !locked {
		if err == nil {
			err = errors.New("new run owner lock is already held")
		}
		return "", errors.Join(err, f.Close(), os.Remove(path))
	}
	s.owner = f
	return id.String(), nil
}

func (s *Store) releaseRunOwner() {
	if s.owner == nil {
		return
	}
	path := s.owner.Name()
	var running bool
	err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM runs WHERE outcome='running' AND owner=?)`, filepath.Base(path)).Scan(&running)
	if err := errors.Join(err, s.owner.Close()); err != nil {
		slog.Warn("cannot clean up run log ownership marker", "error", err)
		return
	}
	if !running {
		removeOwnerMarker(path)
	}
}

func (s *Store) recoverRuns(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `SELECT DISTINCT owner FROM runs WHERE outcome='running' AND owner!=''`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var owners []string
	for rows.Next() {
		var owner string
		if err := rows.Scan(&owner); err != nil {
			return err
		}
		owners = append(owners, owner)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, owner := range owners {
		id, err := uuid.Parse(owner)
		if err != nil || id.String() != owner {
			continue
		}
		if err := s.recoverOwner(ctx, owner); err != nil {
			return fmt.Errorf("recover interrupted run logs: %w", err)
		}
	}
	return nil
}

func (s *Store) recoverOwner(ctx context.Context, owner string) error {
	path := filepath.Join(s.ownerDir, owner)
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	locked, err := tryLockOwner(f)
	if err != nil || !locked {
		return errors.Join(err, f.Close())
	}
	_, err = s.db.ExecContext(ctx, `UPDATE runs SET outcome='stopped', owner='',
		error='Log writer exited before recording run completion',
		finished_at=max(started_at,
			coalesce((SELECT max(ts) FROM events WHERE run_id=runs.id), started_at),
			coalesce((SELECT max(ts) FROM series WHERE run_id=runs.id), started_at)),
		event_count=(SELECT count(*) FROM events WHERE run_id=runs.id)
		WHERE outcome='running' AND owner=?`, owner)
	if err := errors.Join(err, f.Close()); err != nil {
		return err
	}
	removeOwnerMarker(path)
	return nil
}

func removeOwnerMarker(path string) {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Warn("cannot remove run log ownership marker", "error", err)
	}
}
