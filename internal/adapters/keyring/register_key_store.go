package keyring

import (
	"crypto/rand"
	"encoding/base64"
	"errors"

	oskeyring "github.com/zalando/go-keyring"

	"teleflow/internal/app/registerprofile"
)

const (
	sealingKeyUser  = "sealing-key"
	sealingKeyBytes = 32
)

type registerKeyStore struct {
	scope   string
	backend backend
}

func NewRegisterKeyStore() registerprofile.KeyStore {
	return newKeyStore(registerScope(), systemBackend{})
}

func newKeyStore(scope string, backend backend) *registerKeyStore {
	return &registerKeyStore{scope: scope, backend: backend}
}

func (s *registerKeyStore) Scope() (string, error) {
	if s.scope == "" {
		return "", registerprofile.ErrUnavailable
	}
	return s.scope, nil
}

func (s *registerKeyStore) Key(workspaceID string, create bool) ([]byte, error) {
	service, err := registerService(s.scope, workspaceID)
	if err != nil {
		return nil, err
	}
	key, err := s.read(service)
	if !create || !errors.Is(err, registerprofile.ErrVaultNotFound) {
		return key, err
	}
	key = make([]byte, sealingKeyBytes)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	if err := s.backend.Set(service, sealingKeyUser, base64.StdEncoding.EncodeToString(key)); err != nil {
		return nil, err
	}
	return s.read(service)
}

func (s *registerKeyStore) read(service string) ([]byte, error) {
	value, err := s.backend.Get(service, sealingKeyUser)
	if errors.Is(err, oskeyring.ErrNotFound) {
		return nil, registerprofile.ErrVaultNotFound
	}
	if err != nil {
		return nil, err
	}
	key, err := base64.StdEncoding.DecodeString(value)
	if err != nil || len(key) != sealingKeyBytes {
		return nil, registerprofile.ErrUnavailable
	}
	return key, nil
}
