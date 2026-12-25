package registerprofile

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/json"
)

const sealingKeyBytes = 32

func sealEntries(key []byte, workspaceID, id, revision string, value entries) ([]byte, error) {
	aead, binding, err := sealer(key, workspaceID, id, revision)
	if err != nil {
		return nil, ErrUnavailable
	}
	plain, err := json.Marshal(value)
	if err != nil {
		return nil, ErrInvalid
	}
	return aead.Seal(nil, nil, plain, binding), nil
}

func openEntries(key []byte, workspaceID string, record Record) (entries, error) {
	aead, binding, err := sealer(key, workspaceID, record.ID, record.Revision)
	if err != nil {
		return entries{}, ErrUnavailable
	}
	plain, err := aead.Open(nil, nil, record.Sealed, binding)
	if err != nil {
		return entries{}, ErrInvalid
	}
	var value entries
	if err := json.Unmarshal(plain, &value); err != nil {
		return entries{}, ErrInvalid
	}
	return value, nil
}

func sealer(key []byte, workspaceID, id, revision string) (cipher.AEAD, []byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, err
	}
	aead, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, nil, err
	}
	binding, err := json.Marshal([]string{workspaceID, id, revision})
	return aead, binding, err
}
