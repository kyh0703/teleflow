package update

import (
	"context"
	"fmt"
	"net/url"
	"runtime"
	"strconv"
	"strings"
	"time"

	"teleflow/internal/core/update/domain"
	"teleflow/internal/core/update/ports"
)

type State = domain.State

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

func (s *Service) State() (*State, error) {
	return s.repo.State(s.appVersion, platformKey())
}

func (s *Service) SaveManifestURL(manifestURL string) (*State, error) {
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

func (s *Service) Check(ctx context.Context) (*State, error) {
	manifestURL, err := s.repo.ManifestURL()
	if err != nil {
		return nil, err
	}
	manifestURL = strings.TrimSpace(manifestURL)
	if manifestURL == "" {
		state := State{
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

	parsed := result.Manifest
	key := platformKey()
	platform := parsed.Platforms[key]
	updateAvailable := compareVersions(parsed.Version, s.appVersion) > 0
	state := State{
		AppVersion:      s.appVersion,
		ManifestURL:     manifestURL,
		CheckedAt:       time.Now(),
		Status:          domain.StatusCurrent,
		RemoteVersion:   parsed.Version,
		UpdateAvailable: updateAvailable,
		PlatformKey:     key,
		DownloadURL:     platform.URL,
		Size:            platform.Size,
		Checksum:        platform.Checksum,
		Mandatory:       parsed.Mandatory,
		ReleaseNotes:    parsed.ReleaseNotes,
	}
	if updateAvailable {
		state.Status = domain.StatusAvailable
	}
	if parsed.Version == "" {
		state.Status = domain.StatusError
		state.Error = "manifest version is empty"
	}
	if updateAvailable && platform.URL == "" {
		state.Status = domain.StatusError
		state.Error = fmt.Sprintf("manifest has no asset for platform %s", key)
	}

	if err := s.repo.SaveState(state, result.RawManifest); err != nil {
		return nil, err
	}
	return &state, nil
}

func (s *Service) errorState(manifestURL, message string) State {
	return State{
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

func compareVersions(left, right string) int {
	leftCore, leftPre := splitVersion(left)
	rightCore, rightPre := splitVersion(right)
	for i := 0; i < 3; i++ {
		if leftCore[i] > rightCore[i] {
			return 1
		}
		if leftCore[i] < rightCore[i] {
			return -1
		}
	}
	if leftPre == rightPre {
		return 0
	}
	if leftPre == "" {
		return 1
	}
	if rightPre == "" {
		return -1
	}
	return strings.Compare(leftPre, rightPre)
}

func splitVersion(value string) ([3]int, string) {
	var parts [3]int
	trimmed := strings.TrimPrefix(strings.TrimSpace(value), "v")
	core, prerelease, _ := strings.Cut(trimmed, "-")
	for i, item := range strings.Split(core, ".") {
		if i >= len(parts) {
			break
		}
		parsed, _ := strconv.Atoi(item)
		parts[i] = parsed
	}
	return parts, prerelease
}
