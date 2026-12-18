package ports

import (
	"context"
	"errors"
	"time"
)

var (
	ErrInvalidCode   = errors.New("invalid trial code")
	ErrTokenNotFound = errors.New("trial token not found")
)

type Repository interface {
	ReserveDelivery(ctx context.Context, now time.Time, codeHash, mailboxHash, peerHash []byte) (bool, error)
	PublishDelivery(ctx context.Context, now time.Time, codeHash []byte) (time.Time, error)
	Activate(ctx context.Context, now time.Time, codeHash, tokenHash []byte, window time.Duration) (Activation, error)
	VerifyToken(ctx context.Context, tokenHash []byte) (time.Time, error)
}

type Activation struct {
	ExpiresAt      time.Time
	TokenPersisted bool
}

type Mailer interface {
	Send(ctx context.Context, recipient, code string) error
}
