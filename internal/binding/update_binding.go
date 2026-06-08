package binding

import (
	"context"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/app/update"
)

type UpdateBinding struct {
	ctx     context.Context
	service *update.Service
}

func NewUpdateBinding(service *update.Service) *UpdateBinding {
	return &UpdateBinding{service: service}
}

func (u *UpdateBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	u.ctx = ctx
	return nil
}

func (u *UpdateBinding) GetAppVersion() string {
	return u.service.CurrentVersion()
}

func (u *UpdateBinding) GetUpdateStatus() (*update.State, error) {
	return u.service.State()
}

func (u *UpdateBinding) SaveManifestURL(manifestURL string) (*update.State, error) {
	return u.service.SaveManifestURL(manifestURL)
}

func (u *UpdateBinding) CheckForUpdates() (*update.State, error) {
	ctx := u.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	return u.service.Check(ctx)
}
