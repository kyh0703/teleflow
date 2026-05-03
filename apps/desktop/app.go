package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/binding"
	"teleflow/internal/engine"
	"teleflow/internal/scenario"
	"teleflow/internal/update"
	"teleflow/internal/version"
)

// App struct
type App struct {
	ctx             context.Context
	engine          *engine.Engine
	engineBinding   *binding.EngineBinding
	scenarioBinding *binding.ScenarioBinding
	mediaBinding    *binding.MediaBinding
	updateBinding   *binding.UpdateBinding
	scenarioRepo    *scenario.Repository
	updateRepo      *update.Repository
}

// NewApp creates a new App application struct
func NewApp() *App {
	// Determine database path
	configDir, err := os.UserConfigDir()
	if err != nil {
		panic(fmt.Sprintf("failed to get user config dir: %v", err))
	}

	dbDir := filepath.Join(configDir, "teleflow")
	if err := os.MkdirAll(dbDir, 0755); err != nil {
		panic(fmt.Sprintf("failed to create config directory: %v", err))
	}

	dbPath := filepath.Join(dbDir, "scenarios.db")

	// Initialize repository
	repo, err := scenario.NewRepository(dbPath)
	if err != nil {
		panic(fmt.Sprintf("failed to initialize scenario repository: %v", err))
	}

	updateRepo, err := update.NewRepository(dbPath)
	if err != nil {
		panic(fmt.Sprintf("failed to initialize update repository: %v", err))
	}
	updateService := update.NewService(updateRepo, version.Version)

	// Create Engine
	eng := engine.NewEngine(repo)

	return &App{
		engine:          eng,
		engineBinding:   binding.NewEngineBinding(eng),
		scenarioBinding: binding.NewScenarioBinding(repo),
		mediaBinding:    binding.NewMediaBinding(),
		updateBinding:   binding.NewUpdateBinding(updateService),
		scenarioRepo:    repo,
		updateRepo:      updateRepo,
	}
}

func (a *App) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	a.ctx = ctx
	a.engine.SetContext(ctx)
	return nil
}

func (a *App) ServiceShutdown() error {
	// Stop running scenario if any
	if a.engine != nil && a.engine.IsRunning() {
		a.engine.StopScenario()
	}

	// Close repository
	if a.scenarioRepo != nil {
		if err := a.scenarioRepo.Close(); err != nil {
			return err
		}
	}
	if a.updateRepo != nil {
		return a.updateRepo.Close()
	}
	return nil
}

// Greet returns a greeting for the given name
func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s, It's show time!", name)
}
