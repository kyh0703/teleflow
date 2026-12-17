package binding

import (
	"context"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/app/entitlement"
	"teleflow/internal/app/livecapture"
)

type CaptureBinding struct {
	ctx     context.Context
	service *livecapture.Service
}

func NewCaptureBinding(service *livecapture.Service) *CaptureBinding {
	return &CaptureBinding{service: service}
}

func (b *CaptureBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	b.ctx = ctx
	return nil
}

func (b *CaptureBinding) StartCapture(config livecapture.Config) (livecapture.Snapshot, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	ctx, err := entitlement.AuthorizeProRun(b.ctx)
	if err != nil {
		return livecapture.Snapshot{}, err
	}
	return b.service.Start(ctx, config)
}

func (b *CaptureBinding) CaptureSnapshot() livecapture.Snapshot {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return b.service.Snapshot()
}

func (b *CaptureBinding) StopCapture(id string) (livecapture.Snapshot, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return b.service.Stop(id)
}
