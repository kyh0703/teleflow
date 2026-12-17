package monitoralerts

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
)

type Settings struct {
	Enabled  bool   `json:"enabled"`
	Provider string `json:"provider"`
}

type destination struct {
	Settings
	Endpoint string `json:"endpoint"`
}

var errSettings = errors.New("monitor alert settings unavailable")

func (s *Service) Settings() (Settings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d, err := s.load()
	return d.Settings, err
}

func (s *Service) load() (destination, error) {
	if s.path == "" {
		return destination{}, errSettings
	}
	info, err := os.Lstat(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return destination{}, nil
	}
	const limit = 32 << 10
	if err != nil || !info.Mode().IsRegular() || info.Size() > limit || (runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0) {
		return destination{}, errSettings
	}
	f, err := os.Open(s.path)
	if err != nil {
		return destination{}, errSettings
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, limit+1))
	var d destination
	if err != nil || len(raw) > limit || json.Unmarshal(raw, &d) != nil || !d.Enabled || !validEndpoint(d.Provider, d.Endpoint) {
		return destination{}, errSettings
	}
	return d, nil
}

func (s *Service) Save(enabled bool, provider, endpoint string) (Settings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.path == "" {
		return Settings{}, errSettings
	}
	var settings Settings
	if enabled {
		if !validEndpoint(provider, endpoint) {
			return Settings{}, errors.New("invalid monitor alert destination")
		}
		settings = Settings{Enabled: true, Provider: provider}
		if err := writeDestination(s.path, destination{settings, endpoint}); err != nil {
			return Settings{}, errSettings
		}
	} else if err := os.Remove(s.path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return Settings{}, errSettings
	}
	for i := range s.recent {
		s.recent[i].cancel()
		s.recent[i].kind = ""
	}
	return settings, nil
}

func writeDestination(path string, d destination) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".monitor-alerts-*")
	if err != nil {
		return err
	}
	encoder := json.NewEncoder(f)
	encoder.SetEscapeHTML(false)
	err = encoder.Encode(d)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), path)
	}
	if err != nil {
		os.Remove(f.Name())
	}
	return err
}
