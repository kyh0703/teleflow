package main

import (
	"crypto/rand"
	"sync"

	"teleflow/internal/app/registerprofile"
)

type memoryRegisterKeys struct {
	mu   sync.Mutex
	keys map[string][]byte
}

func newMemoryRegisterKeys() *memoryRegisterKeys {
	return &memoryRegisterKeys{keys: make(map[string][]byte)}
}

func (k *memoryRegisterKeys) Scope() (string, error) {
	return "desktop", nil
}

func (k *memoryRegisterKeys) Key(workspaceID string, create bool) ([]byte, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if key, ok := k.keys[workspaceID]; ok {
		return key, nil
	}
	if !create {
		return nil, registerprofile.ErrVaultNotFound
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	k.keys[workspaceID] = key
	return key, nil
}

type emptyRegisterLegacy struct{}

func (emptyRegisterLegacy) ListUsers(string) ([]string, error) {
	return []string{}, nil
}

func (emptyRegisterLegacy) Get(string, string) (string, error) {
	return "", registerprofile.ErrVaultNotFound
}

func (emptyRegisterLegacy) Delete(string, string) error {
	return registerprofile.ErrVaultNotFound
}
