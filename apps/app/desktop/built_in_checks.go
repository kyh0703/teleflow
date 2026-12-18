package main

import (
	"context"
	"fmt"
	"path/filepath"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/scenario/domain"
)

func installBuiltInChecks(ctx context.Context, repo *scenariosqlite.Repository, dbPath string) error {
	file, err := templates.PrepareBuiltInTone(filepath.Dir(dbPath))
	if err != nil {
		return fmt.Errorf("prepare built-in audio: %w", err)
	}
	for _, pack := range templates.BuiltInPacks() {
		if err := repo.InstallScenarioPack(ctx, pack.ID, func() ([]domain.Scenario, error) {
			return pack.Build(file)
		}); err != nil {
			return err
		}
	}
	return nil
}
