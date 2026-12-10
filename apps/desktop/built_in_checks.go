package main

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"

	"github.com/go-audio/audio"
	"github.com/go-audio/wav"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/scenario/domain"
)

func installBuiltInChecks(ctx context.Context, repo *scenariosqlite.Repository, dbPath string) error {
	file, err := builtInAudio(filepath.Dir(dbPath))
	if err != nil {
		return fmt.Errorf("prepare built-in audio: %w", err)
	}
	return repo.InstallScenarioPack(ctx, templates.BuiltInPackID, func() ([]domain.Scenario, error) {
		return templates.BuildBuiltInScenarios(file)
	})
}

func builtInAudio(dir string) (string, error) {
	path := filepath.Join(dir, "builtin-check-tone-v1.wav")
	if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() && info.Size() > 44 {
		return path, nil
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	file, err := os.CreateTemp(dir, ".builtin-tone-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(file.Name())
	const sampleRate = 8000
	const frames = sampleRate * 3 / 2
	format := &audio.Format{SampleRate: sampleRate, NumChannels: 1}
	buffer := &audio.IntBuffer{Format: format, SourceBitDepth: 16, Data: make([]int, frames)}
	for i := range buffer.Data {
		buffer.Data[i] = int(math.Sin(2*math.Pi*440*float64(i)/sampleRate) * 7000)
	}
	encoder := wav.NewEncoder(file, sampleRate, 16, 1, 1)
	if err := errors.Join(encoder.Write(buffer), encoder.Close(), file.Close()); err != nil {
		return "", err
	}
	if err := os.Rename(file.Name(), path); err != nil {
		return "", err
	}
	return path, nil
}
