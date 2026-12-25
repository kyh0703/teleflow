package keyring

import (
	"bytes"
	"encoding/base64"
	"errors"
	"testing"

	oskeyring "github.com/zalando/go-keyring"

	"teleflow/internal/app/registerprofile"
)

type fakeBackend struct {
	values   map[string]map[string]string
	listErr  error
	getErr   error
	setErr   error
	delErr   error
	sets     int
	dropSet  bool
	afterSet func(service, user string)
}

func newFakeBackend() *fakeBackend {
	return &fakeBackend{values: map[string]map[string]string{}}
}

func (b *fakeBackend) ListUsers(service string) ([]string, error) {
	if b.listErr != nil {
		return nil, b.listErr
	}
	users := make([]string, 0, len(b.values[service]))
	for user := range b.values[service] {
		users = append(users, user)
	}
	return users, nil
}

func (b *fakeBackend) Get(service, user string) (string, error) {
	if b.getErr != nil {
		return "", b.getErr
	}
	value, ok := b.values[service][user]
	if !ok {
		return "", oskeyring.ErrNotFound
	}
	return value, nil
}

func (b *fakeBackend) Set(service, user, value string) error {
	b.sets++
	if b.setErr != nil {
		return b.setErr
	}
	if b.dropSet {
		return nil
	}
	if b.values[service] == nil {
		b.values[service] = map[string]string{}
	}
	b.values[service][user] = value
	if b.afterSet != nil {
		b.afterSet(service, user)
	}
	return nil
}

func (b *fakeBackend) Delete(service, user string) error {
	if b.delErr != nil {
		return b.delErr
	}
	if _, ok := b.values[service][user]; !ok {
		return oskeyring.ErrNotFound
	}
	delete(b.values[service], user)
	return nil
}

func TestRegisterProfileVaultUsesWorkspaceService(t *testing.T) {
	backend := newFakeBackend()
	backend.values["com.overthinker.teleflow.register.server.scope.workspace-a"] = map[string]string{"profile-id": "private-a"}
	backend.values["com.overthinker.teleflow.register.server.scope.workspace-b"] = map[string]string{"profile-id": "private-b"}
	vault := newVault("server.scope", backend)
	if users, err := vault.ListUsers("workspace-a"); err != nil || len(users) != 1 || users[0] != "profile-id" {
		t.Fatalf("scoped list: %v %v", users, err)
	}
	if value, err := vault.Get("workspace-b", "profile-id"); err != nil || value != "private-b" {
		t.Fatalf("scoped get: %q %v", value, err)
	}
	if err := vault.Delete("workspace-a", "profile-id"); err != nil {
		t.Fatal(err)
	}
	if len(backend.values["com.overthinker.teleflow.register.server.scope.workspace-a"]) != 0 || len(backend.values["com.overthinker.teleflow.register.server.scope.workspace-b"]) != 1 {
		t.Fatalf("delete crossed workspaces: %v", backend.values)
	}
}

func TestRegisterProfileVaultMapsMissingEntries(t *testing.T) {
	vault := newVault("desktop", &fakeBackend{listErr: oskeyring.ErrNotFound, getErr: oskeyring.ErrNotFound, delErr: oskeyring.ErrNotFound})
	if users, err := vault.ListUsers("workspace"); err != nil || users == nil || len(users) != 0 {
		t.Fatalf("missing service was not an empty list: %#v %v", users, err)
	}
	if _, err := vault.Get("workspace", "profile"); !errors.Is(err, registerprofile.ErrVaultNotFound) {
		t.Fatalf("missing entry was not classified: %v", err)
	}
	if err := vault.Delete("workspace", "profile"); !errors.Is(err, registerprofile.ErrVaultNotFound) {
		t.Fatalf("missing delete was not classified: %v", err)
	}
}

func TestRegisterProfileVaultWithoutServerScopeIsUnavailable(t *testing.T) {
	backend := newFakeBackend()
	vault := newVault("", backend)
	if _, err := vault.ListUsers("workspace"); !errors.Is(err, registerprofile.ErrUnavailable) {
		t.Fatalf("unscoped server vault was available: %v", err)
	}
	keys := newKeyStore("", backend)
	if _, err := keys.Key("workspace", true); !errors.Is(err, registerprofile.ErrUnavailable) || backend.sets != 0 {
		t.Fatalf("unscoped server key store was available: %v, writes %d", err, backend.sets)
	}
	if scope, err := keys.Scope(); !errors.Is(err, registerprofile.ErrUnavailable) || scope != "" {
		t.Fatalf("unscoped server reported scope %q: %v", scope, err)
	}
}

func TestRegisterOverlayKeyStoreCreatesOneKeyPerWorkspace(t *testing.T) {
	backend := newFakeBackend()
	keys := newKeyStore("desktop", backend)
	if _, err := keys.Key("workspace-a", false); !errors.Is(err, registerprofile.ErrVaultNotFound) || backend.sets != 0 {
		t.Fatalf("missing key without create = %v, writes %d; want ErrVaultNotFound and no write", err, backend.sets)
	}
	first, err := keys.Key("workspace-a", true)
	if err != nil || len(first) != 32 {
		t.Fatalf("created key = %d bytes, %v", len(first), err)
	}
	stored := backend.values["com.overthinker.teleflow.register.desktop.workspace-a"]["sealing-key"]
	if decoded, err := base64.StdEncoding.DecodeString(stored); err != nil || !bytes.Equal(decoded, first) {
		t.Fatalf("stored key %q does not decode to the returned key: %v", stored, err)
	}
	for _, create := range []bool{false, true} {
		again, err := keys.Key("workspace-a", create)
		if err != nil || !bytes.Equal(again, first) || backend.sets != 1 {
			t.Fatalf("existing key was not reused: %v, writes %d", err, backend.sets)
		}
	}
	other, err := keys.Key("workspace-b", true)
	if err != nil || len(other) != 32 || bytes.Equal(other, first) {
		t.Fatalf("second workspace key = %d bytes, %v; want its own random key", len(other), err)
	}
	if backend.values["com.overthinker.teleflow.register.desktop.workspace-b"]["sealing-key"] == "" {
		t.Fatal("second workspace key was stored under another service")
	}
}

func TestRegisterOverlayKeyStoreNeverReplacesAnUnusableKey(t *testing.T) {
	const service = "com.overthinker.teleflow.register.desktop.workspace"
	for name, value := range map[string]string{
		"not base64": "not base64!",
		"short key":  base64.StdEncoding.EncodeToString([]byte("short")),
		"empty":      "",
	} {
		backend := newFakeBackend()
		backend.values[service] = map[string]string{"sealing-key": value}
		if _, err := newKeyStore("desktop", backend).Key("workspace", true); !errors.Is(err, registerprofile.ErrUnavailable) {
			t.Fatalf("%s: Key() error = %v, want ErrUnavailable", name, err)
		}
		if backend.sets != 0 || backend.values[service]["sealing-key"] != value {
			t.Fatalf("%s: unusable key was overwritten", name)
		}
	}
}

func TestRegisterOverlayKeyStoreReportsBackendFailures(t *testing.T) {
	locked := errors.New("keychain locked")
	backend := newFakeBackend()
	backend.getErr = locked
	keys := newKeyStore("desktop", backend)
	if _, err := keys.Key("workspace", true); !errors.Is(err, locked) || backend.sets != 0 {
		t.Fatalf("locked read = %v, writes %d; want the backend failure and no write", err, backend.sets)
	}
	backend.getErr = nil
	backend.setErr = locked
	if _, err := keys.Key("workspace", true); !errors.Is(err, locked) {
		t.Fatalf("failed write error = %v", err)
	}
	backend.setErr = nil
	backend.dropSet = true
	if _, err := keys.Key("workspace", true); err == nil {
		t.Fatal("key that was not stored was returned")
	}
}

func TestRegisterOverlayKeyStoreScopeNeverReadsTheKeyring(t *testing.T) {
	backend := newFakeBackend()
	backend.getErr = errors.New("keychain locked")
	backend.listErr = backend.getErr
	for _, want := range []string{"desktop", "server.4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817"} {
		scope, err := newKeyStore(want, backend).Scope()
		if err != nil || scope != want {
			t.Fatalf("Scope() = %q, %v; want %q", scope, err, want)
		}
	}
}

func TestRegisterOverlayKeyStoreConvergesOnTheStoredKeyAfterACreationRace(t *testing.T) {
	backend := newFakeBackend()
	winner := bytes.Repeat([]byte{9}, 32)
	backend.afterSet = func(service, user string) {
		backend.afterSet = nil
		backend.values[service][user] = base64.StdEncoding.EncodeToString(winner)
	}
	keys := newKeyStore("desktop", backend)
	created, err := keys.Key("workspace", true)
	if err != nil || !bytes.Equal(created, winner) {
		t.Fatalf("created key = %x, %v; want the key another process stored last", created, err)
	}
	again, err := keys.Key("workspace", false)
	if err != nil || !bytes.Equal(again, winner) || backend.sets != 1 {
		t.Fatalf("later read = %x, %v after %d writes", again, err, backend.sets)
	}
}
