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
	u.service.OnStartup(ctx)
	return nil
}

func (u *UpdateBinding) ServiceShutdown() error {
	u.service.Stop()
	return nil
}

func (u *UpdateBinding) GetAppVersion() string {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return u.service.CurrentVersion()
}

func (u *UpdateBinding) GetUpdateStatus() (*UpdateStateDTO, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	state, err := u.service.State()
	if err != nil {
		return nil, err
	}
	return newUpdateStateDTO(state), nil
}

func (u *UpdateBinding) CheckForUpdates() (*UpdateStateDTO, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	ctx := u.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	state, err := u.service.Check(ctx)
	if err != nil {
		return nil, err
	}
	return newUpdateStateDTO(state), nil
}

func (u *UpdateBinding) DownloadUpdate() (*UpdateStateDTO, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	ctx := u.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	state, err := u.service.DownloadUpdate(ctx)
	if err != nil {
		return nil, err
	}
	return newUpdateStateDTO(state), nil
}

func (u *UpdateBinding) RestartToUpdate() error {
	ctx := u.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	return u.service.RestartToUpdate(ctx)
}

func (u *UpdateBinding) SetAutoUpdate(enabled bool) (*UpdateStateDTO, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	state, err := u.service.SetAutoUpdate(enabled)
	if err != nil {
		return nil, err
	}
	return newUpdateStateDTO(state), nil
}
