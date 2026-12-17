package update

import (
	"context"
	"runtime"
	"sync"
	"time"

	"teleflow/internal/core/update/domain"
	"teleflow/internal/core/update/ports"
)

const (
	StatusIdle        = domain.StatusIdle
	StatusChecking    = domain.StatusChecking
	StatusCurrent     = domain.StatusCurrent
	StatusAvailable   = domain.StatusAvailable
	StatusDownloading = domain.StatusDownloading
	StatusReady       = domain.StatusReady
	StatusError       = domain.StatusError
)

type Service struct {
	repo       ports.Repository
	updater    ports.Updater
	appVersion string
	now        func() time.Time
	mu         sync.Mutex
	release    *ports.Release
	checkedAt  time.Time
	lastError  string
	cancelAuto context.CancelFunc
	autoWake   chan struct{}
	autoDone   chan struct{}
}

func NewService(repo ports.Repository, updater ports.Updater, appVersion string) *Service {
	return &Service{repo: repo, updater: updater, appVersion: appVersion, now: time.Now}
}

func (s *Service) CurrentVersion() string {
	return s.appVersion
}

func (s *Service) State() (*domain.State, error) {
	auto, err := s.repo.AutoUpdate()
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state(auto), nil
}

func (s *Service) state(auto bool) *domain.State {
	state := &domain.State{
		AppVersion:  s.appVersion,
		AutoUpdate:  auto,
		CheckedAt:   s.checkedAt,
		PlatformKey: platformKey(),
	}
	switch s.updater.Status() {
	case string(StatusChecking):
		state.Status = StatusChecking
	case string(StatusDownloading):
		state.Status = StatusDownloading
	case string(StatusReady):
		state.Status = StatusReady
	case string(StatusError):
		state.Status = StatusError
	case string(StatusCurrent):
		state.Status = StatusCurrent
	case string(StatusAvailable):
		state.Status = StatusAvailable
	default:
		state.Status = StatusIdle
	}
	release := s.release
	if release == nil {
		release = s.updater.Release()
	}
	if release != nil {
		state.RemoteVersion = release.Version
		state.ReleaseNotes = release.Notes
		state.Size = release.Size
		state.UpdateAvailable = true
	}
	if s.lastError != "" {
		state.Error = s.lastError
	}
	return state
}

func (s *Service) SetAutoUpdate(enabled bool) (*domain.State, error) {
	previous, err := s.repo.AutoUpdate()
	if err != nil {
		return nil, err
	}
	if err := s.repo.SaveAutoUpdate(enabled); err != nil {
		return nil, err
	}
	if enabled && !previous {
		s.mu.Lock()
		wake := s.autoWake
		s.mu.Unlock()
		if wake != nil {
			select {
			case wake <- struct{}{}:
			default:
			}
		}
	}
	return s.State()
}

func (s *Service) Check(ctx context.Context) (*domain.State, error) {
	if s.updater.Status() == string(StatusReady) {
		return s.State()
	}
	release, err := s.updater.Check(ctx)
	s.mu.Lock()
	s.checkedAt = s.now()
	if err != nil {
		s.lastError = err.Error()
	} else {
		s.lastError = ""
		s.release = release
	}
	s.mu.Unlock()
	if err != nil {
		return s.State()
	}
	return s.State()
}

func (s *Service) DownloadUpdate(ctx context.Context) (*domain.State, error) {
	if err := s.updater.DownloadAndInstall(ctx); err != nil {
		s.mu.Lock()
		s.lastError = err.Error()
		s.mu.Unlock()
		return s.State()
	}
	return s.State()
}

func (s *Service) RestartToUpdate(ctx context.Context) error {
	if err := s.updater.Restart(ctx); err != nil {
		s.mu.Lock()
		s.lastError = err.Error()
		s.mu.Unlock()
		return err
	}
	return nil
}

func (s *Service) CheckAndInstallIfAvailable(ctx context.Context) (*domain.State, error) {
	auto, err := s.repo.AutoUpdate()
	if err != nil {
		return nil, err
	}
	if !auto {
		return s.State()
	}
	state, err := s.Check(ctx)
	if err != nil || state.Status != StatusAvailable {
		return state, err
	}
	return s.DownloadUpdate(ctx)
}

func (s *Service) Stop() {
	s.mu.Lock()
	cancel := s.cancelAuto
	done := s.autoDone
	s.cancelAuto = nil
	s.autoWake = nil
	s.autoDone = nil
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
}

func (s *Service) OnStartup(ctx context.Context) {
	s.Stop()
	autoCtx, cancel := context.WithCancel(ctx)
	wake := make(chan struct{}, 1)
	done := make(chan struct{})
	s.mu.Lock()
	s.cancelAuto = cancel
	s.autoWake = wake
	s.autoDone = done
	s.mu.Unlock()
	go func() {
		defer close(done)
		timer := time.NewTimer(autoUpdateStartupDelay)
		defer timer.Stop()
		for {
			select {
			case <-autoCtx.Done():
				return
			case <-timer.C:
			case <-wake:
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
			}
			_, _ = s.CheckAndInstallIfAvailable(autoCtx)
			timer.Reset(autoUpdateInterval)
		}
	}()
}

var (
	autoUpdateStartupDelay = 10 * time.Second
	autoUpdateInterval     = 6 * time.Hour
)

func platformKey() string {
	goos := runtime.GOOS
	if goos == "darwin" {
		goos = "macos"
	}
	return goos + "-" + runtime.GOARCH
}
