package update

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	updatesqlite "teleflow/internal/adapters/sqlite/update"
	"teleflow/internal/core/update/ports"
)

type fakePrefs struct {
	mu   sync.Mutex
	auto bool
}

func (p *fakePrefs) AutoUpdate() (bool, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.auto, nil
}

func (p *fakePrefs) SaveAutoUpdate(enabled bool) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.auto = enabled
	return nil
}

type fakeDriver struct {
	mu          sync.Mutex
	status      string
	release     *ports.Release
	checkErr    error
	downloadErr error
	restartErr  error
	checks      int
	downloads   int
	restarts    int
}

func (d *fakeDriver) Release() *ports.Release {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.release == nil {
		return nil
	}
	copied := *d.release
	return &copied
}

func (d *fakeDriver) Status() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.status == "" {
		return "idle"
	}
	return d.status
}

func (d *fakeDriver) Check(context.Context) (*ports.Release, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.checks++
	if d.checkErr != nil {
		d.status = "error"
		return nil, d.checkErr
	}
	if d.release == nil {
		d.status = "up-to-date"
		return nil, nil
	}
	d.status = "available"
	copied := *d.release
	return &copied, nil
}

func (d *fakeDriver) DownloadAndInstall(context.Context) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.downloads++
	if d.downloadErr != nil {
		d.status = "error"
		return d.downloadErr
	}
	d.status = "ready"
	return nil
}

func (d *fakeDriver) Restart(context.Context) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.restarts++
	return d.restartErr
}

func newFakeService(t *testing.T, auto bool, driver *fakeDriver) (*Service, *fakePrefs) {
	t.Helper()
	prefs := &fakePrefs{auto: auto}
	return NewService(prefs, driver, "1.0.0"), prefs
}

func TestStateReportsVersionPreferenceAndIdleDriver(t *testing.T) {
	service, _ := newFakeService(t, true, &fakeDriver{})
	state, err := service.State()
	if err != nil {
		t.Fatalf("State() error = %v", err)
	}
	if state.AppVersion != "1.0.0" || !state.AutoUpdate || state.Status != StatusIdle {
		t.Fatalf("unexpected state: %+v", state)
	}
	if state.PlatformKey == "" {
		t.Fatal("PlatformKey is empty")
	}
}

func TestSetAutoUpdatePersistsPreference(t *testing.T) {
	service, prefs := newFakeService(t, true, &fakeDriver{})
	state, err := service.SetAutoUpdate(false)
	if err != nil {
		t.Fatalf("SetAutoUpdate() error = %v", err)
	}
	if state.AutoUpdate {
		t.Fatalf("state did not clear AutoUpdate: %+v", state)
	}
	loaded, err := prefs.AutoUpdate()
	if err != nil || loaded {
		t.Fatalf("preference was not persisted: %v %v", loaded, err)
	}
}

func TestCheckAndInstallReportAvailableAndReadyStates(t *testing.T) {
	driver := &fakeDriver{release: &ports.Release{Version: "1.2.0", Notes: "Bug fixes", Size: 42}}
	service, _ := newFakeService(t, false, driver)
	state, err := service.Check(context.Background())
	if err != nil {
		t.Fatalf("Check() error = %v", err)
	}
	if state.Status != StatusAvailable || !state.UpdateAvailable || state.RemoteVersion != "1.2.0" || state.ReleaseNotes != "Bug fixes" || state.Size != 42 {
		t.Fatalf("unexpected available state: %+v", state)
	}
	if state.CheckedAt.IsZero() {
		t.Fatal("CheckedAt was not recorded")
	}
	state, err = service.DownloadUpdate(context.Background())
	if err != nil {
		t.Fatalf("DownloadUpdate() error = %v", err)
	}
	if state.Status != StatusReady || !state.UpdateAvailable {
		t.Fatalf("unexpected ready state: %+v", state)
	}
	if err := service.RestartToUpdate(context.Background()); err != nil {
		t.Fatalf("RestartToUpdate() error = %v", err)
	}
	if driver.downloads != 1 || driver.restarts != 1 {
		t.Fatalf("downloads=%d restarts=%d", driver.downloads, driver.restarts)
	}
}

func TestCheckReportsUpToDateWhenNoReleaseExists(t *testing.T) {
	service, _ := newFakeService(t, false, &fakeDriver{})
	state, err := service.Check(context.Background())
	if err != nil {
		t.Fatalf("Check() error = %v", err)
	}
	if state.Status != StatusCurrent || state.UpdateAvailable || state.RemoteVersion != "" {
		t.Fatalf("unexpected state: %+v", state)
	}
}

func TestCheckAndDownloadFailuresSurfaceAsErrorState(t *testing.T) {
	driver := &fakeDriver{checkErr: errors.New("network down")}
	service, _ := newFakeService(t, false, driver)
	state, err := service.Check(context.Background())
	if err != nil {
		t.Fatalf("Check() returned transport error instead of state: %v", err)
	}
	if state.Status != StatusError || state.Error == "" || state.UpdateAvailable {
		t.Fatalf("unexpected error state: %+v", state)
	}

	driver = &fakeDriver{
		release:     &ports.Release{Version: "1.2.0"},
		downloadErr: errors.New("checksum mismatch"),
	}
	service, _ = newFakeService(t, false, driver)
	if _, err := service.Check(context.Background()); err != nil {
		t.Fatal(err)
	}
	state, err = service.DownloadUpdate(context.Background())
	if err != nil {
		t.Fatalf("DownloadUpdate() returned transport error instead of state: %v", err)
	}
	if state.Status != StatusError || state.Error == "" {
		t.Fatalf("unexpected download error state: %+v", state)
	}
}

func TestAutoCheckAndInstallOnlyWhenEnabled(t *testing.T) {
	driver := &fakeDriver{release: &ports.Release{Version: "1.2.0"}}
	disabled, _ := newFakeService(t, false, driver)
	if _, err := disabled.CheckAndInstallIfAvailable(context.Background()); err != nil {
		t.Fatal(err)
	}
	if driver.checks != 0 || driver.downloads != 0 {
		t.Fatalf("disabled auto update called driver: checks=%d downloads=%d", driver.checks, driver.downloads)
	}

	driver = &fakeDriver{release: &ports.Release{Version: "1.2.0"}}
	enabled, _ := newFakeService(t, true, driver)
	state, err := enabled.CheckAndInstallIfAvailable(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if state.Status != StatusReady || driver.checks != 1 || driver.downloads != 1 {
		t.Fatalf("expected check and install: state=%+v checks=%d downloads=%d", state, driver.checks, driver.downloads)
	}
}

func TestAutoCheckSkipsDownloadWhenUpToDateOrFailing(t *testing.T) {
	upToDate, _ := newFakeService(t, true, &fakeDriver{})
	if _, err := upToDate.CheckAndInstallIfAvailable(context.Background()); err != nil {
		t.Fatal(err)
	}
	failing, _ := newFakeService(t, true, &fakeDriver{checkErr: errors.New("offline")})
	if state, err := failing.CheckAndInstallIfAvailable(context.Background()); err != nil || state.Status != StatusError {
		t.Fatalf("failing auto check = %+v, %v", state, err)
	}
}

func TestDriverDownloadingStatusIsExposed(t *testing.T) {
	driver := &fakeDriver{status: "downloading"}
	service, _ := newFakeService(t, false, driver)
	state, err := service.State()
	if err != nil {
		t.Fatal(err)
	}
	if state.Status != StatusDownloading {
		t.Fatalf("Status = %q, want downloading", state.Status)
	}
}

func TestCheckAfterUpdateIsReadyKeepsReadyState(t *testing.T) {
	driver := &fakeDriver{status: "ready", release: &ports.Release{Version: "1.2.0"}}
	service, _ := newFakeService(t, false, driver)
	state, err := service.Check(t.Context())
	if err != nil {
		t.Fatalf("Check() error = %v", err)
	}
	if state.Status != StatusReady || state.RemoteVersion != "1.2.0" {
		t.Fatalf("unexpected state: %+v", state)
	}
	driver.mu.Lock()
	checks := driver.checks
	driver.mu.Unlock()
	if checks != 0 {
		t.Fatalf("ready update re-checked upstream %d times", checks)
	}
}

func TestEnablingAutoUpdateAfterDisabledLaunchChecksWithoutRestart(t *testing.T) {
	previousDelay, previousInterval := autoUpdateStartupDelay, autoUpdateInterval
	autoUpdateStartupDelay, autoUpdateInterval = 20*time.Millisecond, time.Hour
	t.Cleanup(func() {
		autoUpdateStartupDelay, autoUpdateInterval = previousDelay, previousInterval
	})

	driver := &fakeDriver{release: &ports.Release{Version: "1.2.0"}}
	service, repo := newFakeService(t, false, driver)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	service.OnStartup(ctx)
	t.Cleanup(service.Stop)

	time.Sleep(80 * time.Millisecond)
	driver.mu.Lock()
	checks := driver.checks
	driver.mu.Unlock()
	if checks != 0 {
		t.Fatalf("disabled launch performed %d checks", checks)
	}

	state, err := service.SetAutoUpdate(true)
	if err != nil {
		t.Fatalf("SetAutoUpdate() error = %v", err)
	}
	persisted, err := repo.AutoUpdate()
	if err != nil || !state.AutoUpdate || !persisted {
		t.Fatalf("auto-update was not enabled: state=%+v persisted=%v err=%v", state, persisted, err)
	}

	deadline := time.Now().Add(time.Second)
	for {
		driver.mu.Lock()
		checks, downloads := driver.checks, driver.downloads
		status := driver.status
		driver.mu.Unlock()
		if checks >= 1 && downloads == 1 && status == "ready" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("enabling auto-update did not check/download: checks=%d downloads=%d status=%q", checks, downloads, status)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAutoUpdatePreferenceSurvivesRepositoryReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "updates.db")
	repo, err := updatesqlite.NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	auto, err := repo.AutoUpdate()
	if err != nil || !auto {
		t.Fatalf("default AutoUpdate = %v, %v, want true", auto, err)
	}
	if err := repo.SaveAutoUpdate(false); err != nil {
		t.Fatal(err)
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := updatesqlite.NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	auto, err = reopened.AutoUpdate()
	if err != nil || auto {
		t.Fatalf("persisted AutoUpdate = %v, %v, want false", auto, err)
	}
	state, err := NewService(reopened, &fakeDriver{}, "1.0.0").State()
	if err != nil || state.AutoUpdate || state.AppVersion != "1.0.0" {
		t.Fatalf("service with reopened repo = %+v, %v", state, err)
	}
	_ = time.Now()
}
