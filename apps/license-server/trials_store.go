package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"net/http"
	"time"
)

const trialSchema = `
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

func trialHash(value string) []byte {
	digest := sha256.Sum256([]byte(value))
	return digest[:]
}

func trialSecret() string {
	var data [32]byte
	rand.Read(data[:])
	return base64.RawURLEncoding.EncodeToString(data[:])
}

func trialUnavailable() (int, trialResponse) {
	return http.StatusServiceUnavailable, trialResponse{Status: "unavailable"}
}

func (h *trialHandler) issue(ctx context.Context, email, peer string) (int, trialResponse) {
	now := h.now()
	if _, err := h.db.ExecContext(ctx, `DELETE FROM trial_deliveries WHERE requested_at <= ?`, now.Add(-time.Hour).UnixNano()); err != nil {
		return trialUnavailable()
	}
	code := trialSecret()
	digest := trialHash(code)
	result, err := h.db.ExecContext(ctx, `
		INSERT INTO trial_deliveries (code_hash, mailbox_hash, peer_hash, requested_at)
		SELECT ?1, ?2, ?3, ?4
		WHERE (SELECT COUNT(*) FROM trial_deliveries) < 120
		AND (SELECT COUNT(*) FROM trial_deliveries WHERE requested_at > ?5) < 30
		AND (SELECT COUNT(*) FROM trial_deliveries WHERE peer_hash = ?3 AND requested_at > ?5) < 10
		AND (SELECT COUNT(*) FROM trial_deliveries WHERE mailbox_hash = ?2 AND requested_at > ?6) < 3`,
		digest, trialHash(email), trialHash(peer), now.UnixNano(), now.Add(-time.Minute).UnixNano(), now.Add(-30*time.Minute).UnixNano())
	if err != nil {
		return trialUnavailable()
	}
	count, err := result.RowsAffected()
	if err != nil {
		return trialUnavailable()
	}
	if count == 0 {
		return http.StatusTooManyRequests, trialResponse{Status: "limited"}
	}
	if err := h.send(ctx, email, code); err != nil {
		return trialUnavailable()
	}
	publish, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	var expires int64
	err = h.db.QueryRowContext(publish, `
		UPDATE trial_deliveries SET valid_until = ? WHERE code_hash = ? RETURNING valid_until`,
		h.now().Add(30*time.Minute).UnixNano(), digest).Scan(&expires)
	if err != nil {
		return trialUnavailable()
	}
	return http.StatusAccepted, trialResponse{Status: "sent"}
}

func (h *trialHandler) activate(ctx context.Context, code string) (int, trialResponse) {
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return trialUnavailable()
	}
	defer tx.Rollback()
	now := h.now()
	var mailbox []byte
	err = tx.QueryRowContext(ctx, `
		UPDATE trial_deliveries SET valid_until = NULL
		WHERE code_hash = ? AND valid_until > ? RETURNING mailbox_hash`, trialHash(code), now.UnixNano()).Scan(&mailbox)
	if errors.Is(err, sql.ErrNoRows) {
		return http.StatusUnauthorized, trialResponse{Status: "invalid"}
	}
	if err != nil {
		return trialUnavailable()
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO trial_windows (mailbox_hash, expires_at) VALUES (?, ?)
		ON CONFLICT (mailbox_hash) DO NOTHING`, mailbox, now.Add(7*24*time.Hour).UnixNano())
	if err != nil {
		return trialUnavailable()
	}
	var expiry int64
	err = tx.QueryRowContext(ctx, `SELECT expires_at FROM trial_windows WHERE mailbox_hash = ?`, mailbox).Scan(&expiry)
	if err != nil {
		return trialUnavailable()
	}
	status, response := trialWindow(now, expiry)
	if status == http.StatusOK {
		response.Token = trialSecret()
		_, err = tx.ExecContext(ctx, `INSERT INTO trial_tokens (token_hash, expires_at) VALUES (?, ?)`, trialHash(response.Token), expiry)
		if err != nil {
			return trialUnavailable()
		}
	}
	if err := tx.Commit(); err != nil {
		return trialUnavailable()
	}
	return status, response
}

func (h *trialHandler) verify(ctx context.Context, token string) (int, trialResponse) {
	var expiry int64
	err := h.db.QueryRowContext(ctx, `SELECT expires_at FROM trial_tokens WHERE token_hash = ?`, trialHash(token)).Scan(&expiry)
	if errors.Is(err, sql.ErrNoRows) {
		return http.StatusUnauthorized, trialResponse{Status: "invalid"}
	}
	if err != nil {
		return trialUnavailable()
	}
	return trialWindow(h.now(), expiry)
}

func trialWindow(now time.Time, expiry int64) (int, trialResponse) {
	end := time.Unix(0, expiry).UTC().Format(time.RFC3339Nano)
	if now.UnixNano() >= expiry {
		return http.StatusGone, trialResponse{Status: "expired", ExpiresAt: end}
	}
	return http.StatusOK, trialResponse{Status: "trial", ExpiresAt: end}
}
