package keyring

import (
	"errors"

	oskeyring "github.com/zalando/go-keyring"

	"teleflow/internal/app/registerprofile"
)

type backend interface {
	ListUsers(service string) ([]string, error)
	Get(service, user string) (string, error)
	Set(service, user, value string) error
	Delete(service, user string) error
}

type systemBackend struct{}

func (systemBackend) ListUsers(service string) ([]string, error) {
	return oskeyring.ListUsers(service)
}

func (systemBackend) Get(service, user string) (string, error) {
	return oskeyring.Get(service, user)
}

func (systemBackend) Set(service, user, value string) error {
	return oskeyring.Set(service, user, value)
}

func (systemBackend) Delete(service, user string) error {
	return oskeyring.Delete(service, user)
}

type registerVault struct {
	scope   string
	backend backend
}

func NewRegisterVault() registerprofile.LegacyVault {
	return newVault(registerScope(), systemBackend{})
}

func newVault(scope string, backend backend) *registerVault {
	return &registerVault{scope: scope, backend: backend}
}

func (v *registerVault) ListUsers(workspaceID string) ([]string, error) {
	service, err := registerService(v.scope, workspaceID)
	if err != nil {
		return nil, err
	}
	users, err := v.backend.ListUsers(service)
	if errors.Is(err, oskeyring.ErrNotFound) {
		return []string{}, nil
	}
	return users, err
}

func (v *registerVault) Get(workspaceID, user string) (string, error) {
	service, err := registerService(v.scope, workspaceID)
	if err != nil {
		return "", err
	}
	value, err := v.backend.Get(service, user)
	if errors.Is(err, oskeyring.ErrNotFound) {
		return "", registerprofile.ErrVaultNotFound
	}
	return value, err
}

func (v *registerVault) Delete(workspaceID, user string) error {
	service, err := registerService(v.scope, workspaceID)
	if err != nil {
		return err
	}
	err = v.backend.Delete(service, user)
	if errors.Is(err, oskeyring.ErrNotFound) {
		return registerprofile.ErrVaultNotFound
	}
	return err
}

func registerService(scope, workspaceID string) (string, error) {
	if scope == "" || workspaceID == "" {
		return "", registerprofile.ErrUnavailable
	}
	return "com.overthinker.teleflow.register." + scope + "." + workspaceID, nil
}
