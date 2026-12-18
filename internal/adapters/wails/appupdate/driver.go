package appupdate

import (
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"

	"teleflow/internal/core/update/ports"
)

const Repository = "kyh0703/teleflow"

var (
	ErrUnavailable     = errors.New("auto-update is not configured")
	ErrMissingChecksum = errors.New("update release is missing the SHA256SUMS digest")
)

func requireChecksum(release *updater.Release) error {
	if release == nil {
		return nil
	}
	if release.Verification == nil || release.Verification.DigestAlgo != "sha256" || len(release.Verification.Digest) != sha256.Size {
		return ErrMissingChecksum
	}
	return nil
}

type checksumProvider struct {
	inner updater.Provider
}

func (p checksumProvider) Name() string { return p.inner.Name() }

func (p checksumProvider) Check(ctx context.Context, req updater.CheckRequest) (*updater.Release, error) {
	release, err := p.inner.Check(ctx, req)
	if err != nil {
		return nil, err
	}
	if err := requireChecksum(release); err != nil {
		return nil, err
	}
	return release, nil
}

func (p checksumProvider) Download(ctx context.Context, release *updater.Release, dst io.Writer, onProgress func(written, total int64)) error {
	if err := requireChecksum(release); err != nil {
		return err
	}
	return p.inner.Download(ctx, release, dst, onProgress)
}

func providerConfig() github.Config {
	return github.Config{
		Repository:    Repository,
		AssetMatcher:  AssetMatcher,
		ChecksumAsset: "SHA256SUMS",
	}
}

func newProvider() (updater.Provider, error) {
	provider, err := github.New(providerConfig())
	if err != nil {
		return nil, err
	}
	return checksumProvider{inner: provider}, nil
}

func Configure(target *updater.Updater, currentVersion string) error {
	provider, err := newProvider()
	if err != nil {
		return err
	}
	return target.Init(updater.Config{
		CurrentVersion: currentVersion,
		Providers:      []updater.Provider{provider},
		Window:         updater.WindowNone,
	})
}

func AssetMatcher(req updater.CheckRequest, assets []github.ReleaseAsset) int {
	platform := strings.ToLower(req.Platform)
	arch := strings.ToLower(req.Arch)
	platforms := []string{"-" + platform + "-"}
	if platform == "darwin" {
		platforms = append(platforms, "-macos-")
	}
	for index, asset := range assets {
		name := strings.ToLower(asset.Name)
		if !strings.HasSuffix(name, "-update.zip") {
			continue
		}
		if !strings.Contains(name, "-"+arch+"-") {
			continue
		}
		for _, candidate := range platforms {
			if strings.Contains(name, candidate) {
				return index
			}
		}
	}
	return -1
}

type Driver struct {
	mu      sync.Mutex
	release *ports.Release
	target  *updater.Updater
}

func New() *Driver {
	return &Driver{}
}

func newDriver(target *updater.Updater) *Driver {
	return &Driver{target: target}
}

func (d *Driver) current() (*updater.Updater, error) {
	if d.target != nil {
		if d.target.State() == updater.StateUnconfigured {
			return nil, ErrUnavailable
		}
		return d.target, nil
	}
	app := application.Get()
	if app == nil || app.Updater == nil || app.Updater.State() == updater.StateUnconfigured {
		return nil, ErrUnavailable
	}
	return app.Updater, nil
}

func (d *Driver) Status() string {
	target, err := d.current()
	if err != nil {
		return "error"
	}
	switch target.State() {
	case updater.StateChecking:
		return "checking"
	case updater.StateUpToDate:
		return "up-to-date"
	case updater.StateAvailable:
		return "available"
	case updater.StateDownloading, updater.StateVerifying, updater.StateInstalling:
		return "downloading"
	case updater.StateReady:
		return "ready"
	case updater.StateError:
		return "error"
	default:
		return "idle"
	}
}

func (d *Driver) Release() *ports.Release {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.release == nil {
		return nil
	}
	copied := *d.release
	return &copied
}

func (d *Driver) setRelease(release *updater.Release) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if release == nil {
		d.release = nil
		return
	}
	d.release = &ports.Release{Version: release.Version, Notes: release.Notes, Size: release.Artifact.Size}
}

func (d *Driver) Check(ctx context.Context) (*ports.Release, error) {
	target, err := d.current()
	if err != nil {
		return nil, err
	}
	release, err := target.Check(ctx)
	if err != nil {
		return nil, err
	}
	if err := requireChecksum(release); err != nil {
		d.setRelease(nil)
		return nil, err
	}
	d.setRelease(release)
	if release == nil {
		return nil, nil
	}
	return d.Release(), nil
}

func (d *Driver) DownloadAndInstall(ctx context.Context) error {
	target, err := d.current()
	if err != nil {
		return err
	}
	return target.DownloadAndInstall(ctx)
}

func (d *Driver) Restart(ctx context.Context) error {
	target, err := d.current()
	if err != nil {
		return err
	}
	return target.Restart(ctx)
}
