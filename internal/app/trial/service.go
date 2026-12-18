package trial

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"time"

	"teleflow/internal/core/trial/domain"
	"teleflow/internal/core/trial/ports"
)

type Service struct {
	repo   ports.Repository
	mailer ports.Mailer
	now    func() time.Time
}

func New(repo ports.Repository, mailer ports.Mailer, now func() time.Time) *Service {
	if now == nil {
		now = time.Now
	}
	return &Service{repo: repo, mailer: mailer, now: now}
}

func hash(value string) []byte {
	digest := sha256.Sum256([]byte(value))
	return digest[:]
}

func secret() string {
	var data [32]byte
	rand.Read(data[:])
	return base64.RawURLEncoding.EncodeToString(data[:])
}

func (s *Service) RequestCode(ctx context.Context, email, peer string) (domain.Result, error) {
	code := secret()
	codeHash := hash(code)
	reserved, err := s.repo.ReserveDelivery(ctx, s.now(), codeHash, hash(email), hash(peer))
	if err != nil {
		return domain.Result{}, err
	}
	if !reserved {
		return domain.Result{State: domain.StateLimited}, nil
	}
	if err := s.mailer.Send(ctx, email, code); err != nil {
		return domain.Result{}, err
	}
	publish, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	if _, err := s.repo.PublishDelivery(publish, s.now(), codeHash); err != nil {
		return domain.Result{}, err
	}
	return domain.Result{State: domain.StateSent}, nil
}

func (s *Service) Activate(ctx context.Context, code string) (domain.Result, error) {
	now := s.now()
	token := secret()
	activation, err := s.repo.Activate(ctx, now, hash(code), hash(token), domain.TrialDuration)
	if errors.Is(err, ports.ErrInvalidCode) {
		return domain.Result{State: domain.StateInvalid}, nil
	}
	if err != nil {
		return domain.Result{}, err
	}
	result := windowResult(now, activation.ExpiresAt)
	if result.State == domain.StateTrial && activation.TokenPersisted {
		result.Token = token
	}
	return result, nil
}

func (s *Service) Verify(ctx context.Context, token string) (domain.Result, error) {
	expiry, err := s.repo.VerifyToken(ctx, hash(token))
	if errors.Is(err, ports.ErrTokenNotFound) {
		return domain.Result{State: domain.StateInvalid}, nil
	}
	if err != nil {
		return domain.Result{}, err
	}
	return windowResult(s.now(), expiry), nil
}

func windowResult(now, expiry time.Time) domain.Result {
	if now.UnixNano() >= expiry.UnixNano() {
		return domain.Result{State: domain.StateExpired, ExpiresAt: expiry}
	}
	return domain.Result{State: domain.StateTrial, ExpiresAt: expiry}
}
