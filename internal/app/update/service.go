package update

import (
	"context"
	"fmt"
	"net/url"
	"runtime"
	"strings"
	"time"

	"teleflow/internal/core/update/domain"
	"teleflow/internal/core/update/ports"
)

type Service struct {
	repo       ports.Repository
	fetcher    ports.ManifestFetcher
	appVersion string
}

func NewService(repo ports.Repository, fetcher ports.ManifestFetcher, appVersion string) *Service {
	return &Service{
		repo:       repo,
		fetcher:    fetcher,
		appVersion: appVersion,
	}
}

func (s *Service) CurrentVersion() string {
	return s.appVersion
}

func (s *Service) State() (*domain.State, error) {
	return s.repo.State(s.appVersion, platformKey())
}

func (s *Service) SaveManifestURL(manifestURL string) (*domain.State, error) {
	trimmed := strings.TrimSpace(manifestURL)
	if trimmed != "" {
		parsed, err := url.ParseRequestURI(trimmed)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return nil, fmt.Errorf("manifest URL must be an HTTP or HTTPS URL")
		}
	}
	previous, err := s.repo.ManifestURL()
	if err != nil {
		return nil, fmt.Errorf("failed to load update settings: %w", err)
	}
	if err := s.repo.SaveManifestURL(trimmed); err != nil {
		return nil, err
	}
	if strings.TrimSpace(previous) != trimmed {
		if err := s.repo.ResetState(s.appVersion, platformKey()); err != nil {
			return nil, err
		}
	}
	return s.State()
}

func (s *Service) Check(ctx context.Context) (*domain.State, error) {
	manifestURL, err := s.repo.ManifestURL()
	if err != nil {
		return nil, err
	}
	manifestURL = strings.TrimSpace(manifestURL)
	if manifestURL == "" {
		state := domain.State{
			AppVersion:  s.appVersion,
			ManifestURL: manifestURL,
			CheckedAt:   time.Now(),
			Status:      domain.StatusError,
			PlatformKey: platformKey(),
			Error:       "manifest URL is empty",
		}
		if err := s.repo.SaveState(state, nil); err != nil {
			return nil, err
		}
		return &state, nil
	}

	result, err := s.fetcher.FetchManifest(ctx, manifestURL)
	if err != nil {
		state := s.errorState(manifestURL, err.Error())
		if err := s.repo.SaveState(state, nil); err != nil {
			return nil, err
		}
		return &state, nil
	}

	key := platformKey()
	state := domain.NewCheckedState(s.appVersion, manifestURL, key, time.Now(), result.Manifest)

	if err := s.repo.SaveState(state, result.RawManifest); err != nil {
		return nil, err
	}
	return &state, nil
}

func (s *Service) errorState(manifestURL, message string) domain.State {
	return domain.State{
		AppVersion:  s.appVersion,
		ManifestURL: manifestURL,
		CheckedAt:   time.Now(),
		Status:      domain.StatusError,
		PlatformKey: platformKey(),
		Error:       message,
	}
}

func platformKey() string {
	goos := runtime.GOOS
	if goos == "darwin" {
		goos = "macos"
	}
	return goos + "-" + runtime.GOARCH
}
