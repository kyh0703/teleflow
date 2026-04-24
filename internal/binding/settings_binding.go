package binding

import (
	"context"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/logbridge"
	"teleflow/internal/settings"
)

type SettingsBinding struct {
	ctx  context.Context
	repo *settings.Repository
}

func NewSettingsBinding(repo *settings.Repository) *SettingsBinding {
	return &SettingsBinding{repo: repo}
}

func (s *SettingsBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	s.ctx = ctx
	return nil
}

func (s *SettingsBinding) ListPBXInstances() ([]PBXInstanceDTO, error) {
	instances, err := s.repo.ListPBXInstances()
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to list PBX settings", err)
		return nil, err
	}

	return newPBXInstanceDTOs(instances), nil
}

func (s *SettingsBinding) CreatePBXInstance() (*PBXInstanceDTO, error) {
	instance, err := s.repo.CreatePBXInstance()
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to create PBX setting", err)
		return nil, err
	}

	dto := newPBXInstanceDTO(*instance)
	return &dto, nil
}

func (s *SettingsBinding) UpdatePBXInstance(input PBXInstanceDTO) (*PBXInstanceDTO, error) {
	instance, err := s.repo.UpdatePBXInstance(input.toPBXInstance())
	if err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to update PBX setting", err)
		return nil, err
	}

	dto := newPBXInstanceDTO(*instance)
	return &dto, nil
}

func (s *SettingsBinding) DeletePBXInstance(id string) error {
	if err := s.repo.DeletePBXInstance(id); err != nil {
		logbridge.RuntimeError(s.ctx, "Failed to delete PBX setting", err)
		return err
	}

	return nil
}
