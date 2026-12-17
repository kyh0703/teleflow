package runlog

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"

	app "teleflow/internal/app/runlog"
)

var recordingName = regexp.MustCompile(`^call-[0-9]+\.wav$`)

func (s *Store) recordingDir() string {
	return filepath.Join(filepath.Dir(s.path), "recordings")
}

func (s *Store) recordingPath(name string) string {
	if !recordingName.MatchString(name) {
		return ""
	}
	dir := s.recordingDir()
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return ""
	}
	path := filepath.Join(dir, name)
	file, err := os.Lstat(path)
	if err != nil || !file.Mode().IsRegular() {
		return ""
	}
	return path
}

func (s *Store) insertRecording(tx *sql.Tx, runID string, rec *app.Recording) error {
	name := filepath.Base(rec.Path)
	if rec.ID == "" || rec.Path == "" || rec.Path != s.recordingPath(name) {
		slog.Warn("ignoring unmanaged run recording")
		return nil
	}
	_, err := tx.Exec(`INSERT INTO recordings(id,run_id,sip_call_id,instance_id,instance_label,started_at,filename)
		VALUES(?,?,?,?,?,?,?) ON CONFLICT(filename) DO NOTHING`, rec.ID, runID, rec.SIPCallID, rec.InstanceID, rec.InstanceLabel, rec.StartedAt, name)
	return err
}

func (s *Store) readRecordings(ctx context.Context, runID string) ([]app.Recording, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,sip_call_id,instance_id,instance_label,started_at,filename
		FROM recordings WHERE run_id=? ORDER BY started_at,id`, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	recordings := []app.Recording{}
	for rows.Next() {
		var rec app.Recording
		var name string
		if err := rows.Scan(&rec.ID, &rec.SIPCallID, &rec.InstanceID, &rec.InstanceLabel, &rec.StartedAt, &name); err != nil {
			return nil, err
		}
		rec.Path = s.recordingPath(name)
		if rec.Path != "" {
			recordings = append(recordings, rec)
		}
	}
	return recordings, rows.Err()
}

func (s *Store) DeleteRecording(ctx context.Context, runID, recordingID string) error {
	res, err := s.db.ExecContext(ctx, `UPDATE recordings SET run_id=NULL WHERE run_id=? AND id=?`, runID, recordingID)
	if err := changed(res, err); err != nil {
		return err
	}
	return s.removeDetachedRecordings(ctx)
}

func (s *Store) removeDetachedRecordings(ctx context.Context) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `DELETE FROM recordings WHERE run_id IS NULL RETURNING filename`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var root *os.Root
	var removeErr error
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return err
		}
		if !recordingName.MatchString(name) {
			continue
		}
		if root == nil {
			root, err = openRecordingDir(s.recordingDir())
			if err != nil {
				return err
			}
			if root == nil {
				continue
			}
			defer root.Close()
		}
		info, err := root.Lstat(name)
		if err == nil && info.Mode().IsRegular() {
			err = root.Remove(name)
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) && removeErr == nil {
			removeErr = fmt.Errorf("remove detached recording: %w", err)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if removeErr != nil {
		return removeErr
	}
	return tx.Commit()
}

func openRecordingDir(dir string) (*os.Root, error) {
	info, err := os.Lstat(dir)
	if errors.Is(err, os.ErrNotExist) || err == nil && !info.IsDir() {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	opened, err := root.Stat(".")
	if err != nil || !os.SameFile(info, opened) {
		root.Close()
		return nil, err
	}
	return root, nil
}
