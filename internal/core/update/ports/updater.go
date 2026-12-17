package ports

import "context"

type Release struct {
	Version string
	Notes   string
	Size    int64
}

type Updater interface {
	Status() string
	Release() *Release
	Check(ctx context.Context) (*Release, error)
	DownloadAndInstall(ctx context.Context) error
	Restart(ctx context.Context) error
}

type Repository interface {
	AutoUpdate() (bool, error)
	SaveAutoUpdate(enabled bool) error
}
