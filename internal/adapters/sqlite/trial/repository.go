package trial

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"teleflow/internal/core/trial/ports"
)

const schema = `
CREATE TABLE IF NOT EXISTS trial_deliveries (
	code_hash BLOB PRIMARY KEY,
	mailbox_hash BLOB NOT NULL,
	peer_hash BLOB NOT NULL,
	requested_at INTEGER NOT NULL,
	valid_until INTEGER
);
CREATE TABLE IF NOT EXISTS trial_windows (
	mailbox_hash BLOB PRIMARY KEY,
	expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trial_tokens (
	token_hash BLOB PRIMARY KEY,
	expires_at INTEGER NOT NULL
);`

type Repository struct {
	db *sql.DB
}

func New(db *sql.DB) (*Repository, error) {
	if _, err := db.Exec(schema); err != nil {
		return nil, err
	}
	return &Repository{db: db}, nil
}

func (r *Repository) ReserveDelivery(ctx context.Context, now time.Time, codeHash, mailboxHash, peerHash []byte) (bool, error) {
	if _, err := r.db.ExecContext(ctx, `DELETE FROM trial_deliveries WHERE requested_at <= ?`, now.Add(-time.Hour).UnixNano()); err != nil {
		return false, err
	}
	result, err := r.db.ExecContext(ctx, `
		INSERT INTO trial_deliveries (code_hash, mailbox_hash, peer_hash, requested_at)
		SELECT ?1, ?2, ?3, ?4
		WHERE (SELECT COUNT(*) FROM trial_deliveries) < 120
		AND (SELECT COUNT(*) FROM trial_deliveries WHERE requested_at > ?5) < 30
		AND (SELECT COUNT(*) FROM trial_deliveries WHERE peer_hash = ?3 AND requested_at > ?5) < 10
		AND (SELECT COUNT(*) FROM trial_deliveries WHERE mailbox_hash = ?2 AND requested_at > ?6) < 3`,
		codeHash, mailboxHash, peerHash, now.UnixNano(), now.Add(-time.Minute).UnixNano(), now.Add(-30*time.Minute).UnixNano())
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

func (r *Repository) PublishDelivery(ctx context.Context, now time.Time, codeHash []byte) (time.Time, error) {
	var expires int64
	err := r.db.QueryRowContext(ctx, `
		UPDATE trial_deliveries SET valid_until = ? WHERE code_hash = ? RETURNING valid_until`,
		now.Add(30*time.Minute).UnixNano(), codeHash).Scan(&expires)
	return time.Unix(0, expires).UTC(), err
}

func (r *Repository) Activate(ctx context.Context, now time.Time, codeHash, tokenHash []byte, window time.Duration) (ports.Activation, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return ports.Activation{}, err
	}
	defer tx.Rollback()
	var mailbox []byte
	err = tx.QueryRowContext(ctx, `
		UPDATE trial_deliveries SET valid_until = NULL
		WHERE code_hash = ? AND valid_until > ? RETURNING mailbox_hash`, codeHash, now.UnixNano()).Scan(&mailbox)
	if errors.Is(err, sql.ErrNoRows) {
		return ports.Activation{}, ports.ErrInvalidCode
	}
	if err != nil {
		return ports.Activation{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO trial_windows (mailbox_hash, expires_at) VALUES (?, ?)
		ON CONFLICT (mailbox_hash) DO NOTHING`, mailbox, now.Add(window).UnixNano()); err != nil {
		return ports.Activation{}, err
	}
	var expiry int64
	if err := tx.QueryRowContext(ctx, `SELECT expires_at FROM trial_windows WHERE mailbox_hash = ?`, mailbox).Scan(&expiry); err != nil {
		return ports.Activation{}, err
	}
	activation := ports.Activation{ExpiresAt: time.Unix(0, expiry).UTC()}
	if now.UnixNano() < expiry {
		if _, err := tx.ExecContext(ctx, `INSERT INTO trial_tokens (token_hash, expires_at) VALUES (?, ?)`, tokenHash, expiry); err != nil {
			return ports.Activation{}, err
		}
		activation.TokenPersisted = true
	}
	if err := tx.Commit(); err != nil {
		return ports.Activation{}, err
	}
	return activation, nil
}

func (r *Repository) VerifyToken(ctx context.Context, tokenHash []byte) (time.Time, error) {
	var expiry int64
	err := r.db.QueryRowContext(ctx, `SELECT expires_at FROM trial_tokens WHERE token_hash = ?`, tokenHash).Scan(&expiry)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, ports.ErrTokenNotFound
	}
	if err != nil {
		return time.Time{}, err
	}
	return time.Unix(0, expiry).UTC(), nil
}
