package keyring

import (
	"bytes"
	"encoding/base64"
	"errors"
	"runtime"
	"sync"
	"testing"
	"time"

	oskeyring "github.com/zalando/go-keyring"

	"teleflow/internal/app/registerprofile"
)

type slowBackend struct {
	mu      sync.Mutex
	values  map[string]string
	calls   int
	entered chan string
	release map[string]chan struct{}
}

func newSlowBackend() *slowBackend {
	return &slowBackend{values: map[string]string{}, entered: make(chan string, 16), release: map[string]chan struct{}{}}
}

func (b *slowBackend) hold(operation string) chan struct{} {
	b.mu.Lock()
	defer b.mu.Unlock()
	gate := make(chan struct{})
	b.release[operation] = gate
	return gate
}

func (b *slowBackend) enter(operation string) {
	b.mu.Lock()
	b.calls++
	gate := b.release[operation]
	delete(b.release, operation)
	b.mu.Unlock()
	if gate != nil {
		b.entered <- operation
		<-gate
	}
}

func (b *slowBackend) started() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.calls
}

func (b *slowBackend) ListUsers(service string) ([]string, error) {
	b.enter("list")
	b.mu.Lock()
	defer b.mu.Unlock()
	users := []string{}
	for key := range b.values {
		if user, ok := bytes.CutPrefix([]byte(key), []byte(service+"\x00")); ok {
			users = append(users, string(user))
		}
	}
	return users, nil
}

func (b *slowBackend) Get(service, user string) (string, error) {
	b.enter("get")
	b.mu.Lock()
	defer b.mu.Unlock()
	value, ok := b.values[service+"\x00"+user]
	if !ok {
		return "", oskeyring.ErrNotFound
	}
	return value, nil
}

func (b *slowBackend) Set(service, user, value string) error {
	b.enter("set")
	b.mu.Lock()
	defer b.mu.Unlock()
	b.values[service+"\x00"+user] = value
	return nil
}

func (b *slowBackend) Delete(service, user string) error {
	b.enter("delete")
	b.mu.Lock()
	defer b.mu.Unlock()
	if _, ok := b.values[service+"\x00"+user]; !ok {
		return oskeyring.ErrNotFound
	}
	delete(b.values, service+"\x00"+user)
	return nil
}

func untilRecovered[T any](t *testing.T, call func() (T, error)) (T, error) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		value, err := call()
		if !errors.Is(err, registerprofile.ErrTimeout) {
			return value, err
		}
		if time.Now().After(deadline) {
			t.Fatal("keyring guard never recovered after the stuck call returned")
		}
		runtime.Gosched()
	}
}

func TestRegisterOverlayKeyringGuardPassesAnswersThrough(t *testing.T) {
	backend := newSlowBackend()
	guard := newGuardedBackend(backend, func() <-chan time.Time { return nil })
	if err := guard.Set("service", "user", "value"); err != nil {
		t.Fatal(err)
	}
	if value, err := guard.Get("service", "user"); err != nil || value != "value" {
		t.Fatalf("Get() = %q, %v", value, err)
	}
	if users, err := guard.ListUsers("service"); err != nil || len(users) != 1 || users[0] != "user" {
		t.Fatalf("ListUsers() = %v, %v", users, err)
	}
	if err := guard.Delete("service", "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := guard.Get("service", "user"); !errors.Is(err, oskeyring.ErrNotFound) {
		t.Fatalf("Get() after delete error = %v, want the backend's not-found error", err)
	}
	if err := guard.Delete("service", "user"); !errors.Is(err, oskeyring.ErrNotFound) {
		t.Fatalf("Delete() of a missing entry error = %v", err)
	}
}

func TestRegisterOverlayKeyringGuardFailsFastWhileACallIsStuckAndRecovers(t *testing.T) {
	backend := newSlowBackend()
	expire := make(chan time.Time)
	guard := newGuardedBackend(backend, func() <-chan time.Time { return expire })
	keys := newKeyStore("desktop", guard)
	vault := newVault("desktop", guard)
	const service = "com.overthinker.teleflow.register.desktop.workspace"
	backend.values[service+"\x00"+"4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817"] = "legacy"

	stuck := backend.hold("get")
	first := make(chan error, 1)
	go func() {
		_, err := vault.Get("workspace", "4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817")
		first <- err
	}()
	<-backend.entered
	expire <- time.Time{}
	if err := <-first; !errors.Is(err, registerprofile.ErrTimeout) {
		t.Fatalf("stuck call error = %v, want ErrTimeout", err)
	}

	started := backend.started()
	const callers = 12
	failures := make(chan error, callers)
	var group sync.WaitGroup
	for caller := range callers {
		group.Go(func() {
			var err error
			switch caller % 4 {
			case 0:
				_, err = keys.Key("workspace", true)
			case 1:
				_, err = vault.ListUsers("workspace")
			case 2:
				_, err = vault.Get("workspace", "4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817")
			default:
				err = vault.Delete("workspace", "4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817")
			}
			failures <- err
		})
	}
	group.Wait()
	close(failures)
	for err := range failures {
		if !errors.Is(err, registerprofile.ErrTimeout) {
			t.Fatalf("call during the stuck helper error = %v, want ErrTimeout", err)
		}
	}
	if backend.started() != started {
		t.Fatalf("%d more keyring helpers started while one was stuck", backend.started()-started)
	}
	if scope, err := keys.Scope(); err != nil || scope != "desktop" {
		t.Fatalf("Scope() while stuck = %q, %v; want it to stay available", scope, err)
	}

	close(stuck)
	value, err := untilRecovered(t, func() (string, error) { return vault.Get("workspace", "4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817") })
	if err != nil || value != "legacy" {
		t.Fatalf("Get() after recovery = %q, %v", value, err)
	}
	if key, err := keys.Key("workspace", true); err != nil || len(key) != 32 {
		t.Fatalf("Key() after recovery = %d bytes, %v", len(key), err)
	}
}

func TestRegisterOverlayKeyStorePicksUpKeyStoredLateByTimedOutSet(t *testing.T) {
	backend := newSlowBackend()
	expire := make(chan time.Time)
	guard := newGuardedBackend(backend, func() <-chan time.Time { return expire })
	keys := newKeyStore("desktop", guard)

	stuck := backend.hold("set")
	first := make(chan error, 1)
	go func() {
		_, err := keys.Key("workspace", true)
		first <- err
	}()
	<-backend.entered
	expire <- time.Time{}
	if err := <-first; !errors.Is(err, registerprofile.ErrTimeout) {
		t.Fatalf("Key() with a stuck Set error = %v, want ErrTimeout", err)
	}
	if _, err := keys.Key("workspace", true); !errors.Is(err, registerprofile.ErrTimeout) {
		t.Fatalf("Key() while the Set is still running error = %v, want ErrTimeout", err)
	}

	close(stuck)
	key, err := untilRecovered(t, func() ([]byte, error) { return keys.Key("workspace", true) })
	if err != nil {
		t.Fatal(err)
	}
	stored := backend.values["com.overthinker.teleflow.register.desktop.workspace\x00sealing-key"]
	if decoded, err := base64.StdEncoding.DecodeString(stored); err != nil || !bytes.Equal(decoded, key) {
		t.Fatalf("returned key differs from the stored one: %v", err)
	}
	if backend.started() != 3 {
		t.Fatalf("keyring was called %d times, want read, late write, read: the late key must not be replaced", backend.started())
	}
}

func TestRegisterOverlaySystemAdaptersShareOneGuard(t *testing.T) {
	keys, ok := NewRegisterKeyStore().(*registerKeyStore)
	if !ok {
		t.Fatal("unexpected key store type")
	}
	vault, ok := NewRegisterVault().(*registerVault)
	if !ok {
		t.Fatal("unexpected vault type")
	}
	guard, ok := keys.backend.(*guardedBackend)
	if !ok || vault.backend != backend(guard) {
		t.Fatal("key store and legacy vault do not share one guarded keyring backend")
	}
}
