package keyring

import (
	"sync"
	"time"

	"teleflow/internal/app/registerprofile"
)

const keyringTimeout = 15 * time.Second

var systemKeyring = newGuardedBackend(systemBackend{}, func() <-chan time.Time { return time.After(keyringTimeout) })

type guardedBackend struct {
	backend backend
	expire  func() <-chan time.Time
	mu      sync.Mutex
	stuck   int
}

func newGuardedBackend(backend backend, expire func() <-chan time.Time) *guardedBackend {
	return &guardedBackend{backend: backend, expire: expire}
}

func (g *guardedBackend) ListUsers(service string) ([]string, error) {
	return guarded(g, func() ([]string, error) { return g.backend.ListUsers(service) })
}

func (g *guardedBackend) Get(service, user string) (string, error) {
	return guarded(g, func() (string, error) { return g.backend.Get(service, user) })
}

func (g *guardedBackend) Set(service, user, value string) error {
	_, err := guarded(g, func() (struct{}, error) { return struct{}{}, g.backend.Set(service, user, value) })
	return err
}

func (g *guardedBackend) Delete(service, user string) error {
	_, err := guarded(g, func() (struct{}, error) { return struct{}{}, g.backend.Delete(service, user) })
	return err
}

func guarded[T any](g *guardedBackend, call func() (T, error)) (T, error) {
	type answer struct {
		value T
		err   error
	}
	var zero T
	g.mu.Lock()
	if g.stuck > 0 {
		g.mu.Unlock()
		return zero, registerprofile.ErrTimeout
	}
	g.mu.Unlock()

	var finished, abandoned bool
	answered := make(chan answer, 1)
	go func() {
		value, err := call()
		g.mu.Lock()
		finished = true
		if abandoned {
			g.stuck--
		}
		g.mu.Unlock()
		answered <- answer{value: value, err: err}
	}()
	select {
	case got := <-answered:
		return got.value, got.err
	case <-g.expire():
	}
	g.mu.Lock()
	if finished {
		g.mu.Unlock()
		got := <-answered
		return got.value, got.err
	}
	abandoned = true
	g.stuck++
	g.mu.Unlock()
	return zero, registerprofile.ErrTimeout
}
