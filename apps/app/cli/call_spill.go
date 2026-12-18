package main

import (
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"

	"github.com/uptrace/bun/driver/sqliteshim"
)

type callSpill struct {
	path   string
	db     *sql.DB
	tx     *sql.Tx
	insert *sql.Stmt
}

func openCallSpill() (*callSpill, error) {
	f, err := os.CreateTemp("", "teleflow-ci-calls-*.sqlite")
	if err != nil {
		return nil, err
	}
	s := &callSpill{path: f.Name()}
	if err := f.Close(); err != nil {
		return nil, errors.Join(err, s.close())
	}
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(s.path)}
	if s.db, err = sql.Open(sqliteshim.ShimName, u.String()); err != nil {
		return nil, errors.Join(err, s.close())
	}
	s.db.SetMaxOpenConns(1)
	if _, err = s.db.Exec(`PRAGMA journal_mode=OFF;
		PRAGMA temp_store=FILE;
		CREATE TABLE messages(seq INTEGER PRIMARY KEY, call_id TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL,
			ts INTEGER NOT NULL, instance TEXT NOT NULL, direction TEXT NOT NULL, method TEXT NOT NULL, code INTEGER NOT NULL, cseq INTEGER NOT NULL,
			instance_id TEXT NOT NULL, from_tag TEXT NOT NULL, to_tag TEXT NOT NULL, branch TEXT NOT NULL, initial INTEGER NOT NULL,
			has_cseq INTEGER NOT NULL, rtp_observed INTEGER NOT NULL, selected INTEGER NOT NULL, verified_cancel INTEGER NOT NULL);
		CREATE INDEX messages_dialog ON messages(call_id, seq);
		CREATE TABLE failures(call_id TEXT PRIMARY KEY, reason TEXT NOT NULL) WITHOUT ROWID;`); err != nil {
		return nil, errors.Join(err, s.close())
	}
	if s.tx, err = s.db.Begin(); err != nil {
		return nil, errors.Join(err, s.close())
	}
	if s.insert, err = s.tx.Prepare(`INSERT INTO messages(call_id, sender, recipient, ts, instance, direction, method, code, cseq,
		instance_id, from_tag, to_tag, branch, initial, has_cseq, rtp_observed, selected, verified_cancel) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`); err != nil {
		return nil, errors.Join(err, s.close())
	}
	return s, nil
}

func (s *callSpill) add(m callMessage) error {
	_, err := s.insert.Exec(m.id, m.from, m.to, m.at, m.step.Instance, m.step.Direction, m.step.Method, m.step.Code, m.step.CSeq,
		m.instance, m.fromTag, m.toTag, m.branch, m.initial, m.hasCSeq, m.rtpObserved, m.selected, m.verifiedCancel)
	return err
}

func (s *callSpill) fail(failureID, reason string) error {
	_, err := s.tx.Exec(`INSERT OR IGNORE INTO failures(call_id, reason) VALUES(?, ?)`, failureID, reason)
	return err
}

func (s *callSpill) replay(keepSteps bool, visit func(*capturedCall)) error {
	if err := s.tx.Commit(); err != nil {
		return err
	}
	rows, err := s.db.Query(`WITH dialogs AS (
			SELECT call_id, min(seq) AS first FROM messages WHERE method='INVITE' GROUP BY call_id
		)
		SELECT m.call_id, m.sender, m.recipient, m.ts, m.instance, m.direction, m.method, m.code, m.cseq,
			m.instance_id, m.from_tag, m.to_tag, m.branch, m.initial, m.has_cseq, m.rtp_observed, m.selected, m.verified_cancel, f.reason
		FROM dialogs d JOIN messages m ON m.call_id=d.call_id AND m.seq>=d.first
		LEFT JOIN failures f ON f.call_id=d.call_id
		ORDER BY d.first, m.seq`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var call *capturedCall
	for rows.Next() {
		var m callMessage
		var failure sql.NullString
		if err := rows.Scan(&m.id, &m.from, &m.to, &m.at, &m.step.Instance, &m.step.Direction, &m.step.Method, &m.step.Code, &m.step.CSeq,
			&m.instance, &m.fromTag, &m.toTag, &m.branch, &m.initial, &m.hasCSeq, &m.rtpObserved, &m.selected, &m.verifiedCancel, &failure); err != nil {
			return err
		}
		if call == nil || call.ID != m.id {
			if call != nil {
				visit(call)
			}
			call = newCapturedCall(m)
			call.CheckFailed, call.Reason = failure.Valid, failure.String
		}
		call.add(m, keepSteps)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if call != nil {
		visit(call)
	}
	return nil
}

func (s *callSpill) close() error {
	var txErr, dbErr error
	if s.tx != nil {
		txErr = s.tx.Rollback()
		if errors.Is(txErr, sql.ErrTxDone) {
			txErr = nil
		}
	}
	if s.db != nil {
		dbErr = s.db.Close()
	}
	return errors.Join(txErr, dbErr, os.Remove(s.path))
}
