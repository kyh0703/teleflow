package main

import (
	"context"
	"fmt"

	"github.com/wailsapp/wails/v3/pkg/application"

	updatehttp "teleflow/internal/adapters/http/update"
	"teleflow/internal/adapters/sip/diago"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	updatesqlite "teleflow/internal/adapters/sqlite/update"
	"teleflow/internal/adapters/wails/binding"
	wailsevents "teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/adapters/wails/logbridge"
	appexecution "teleflow/internal/app/execution"
	appscenario "teleflow/internal/app/scenario"
	"teleflow/internal/app/update"
	"teleflow/internal/config"
	"teleflow/internal/version"
)

// App struct
type App struct {
	ctx             context.Context
	execution       *appexecution.Service
	executionEngine *diago.Engine
	engineBinding   *binding.EngineBinding
	scenarioBinding *binding.ScenarioBinding
	mediaBinding    *binding.MediaBinding
	updateBinding   *binding.UpdateBinding
	scenarioRepo    *scenariosqlite.Repository
	updateRepo      *updatesqlite.Repository
}

// NewApp creates a new App application struct
func NewApp() *App {
	dbPath, err := config.ScenarioDBPath()
	if err != nil {
		panic(err)
	}

	// Initialize repository
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		panic(fmt.Sprintf("failed to initialize scenario repository: %v", err))
	}

	updateRepo, err := updatesqlite.NewRepository(dbPath)
	if err != nil {
		panic(fmt.Sprintf("failed to initialize update repository: %v", err))
	}
	updateService := update.NewService(updateRepo, updatehttp.NewManifestFetcher(nil), version.Version)
	scenarioService := appscenario.NewService(repo, appscenario.DefaultProjectID)

	executionEngine := diago.NewEngine()
	executionService := appexecution.NewService(repo, executionEngine)

	return &App{
		execution:       executionService,
		executionEngine: executionEngine,
		engineBinding:   binding.NewEngineBinding(executionService),
		scenarioBinding: binding.NewScenarioBinding(scenarioService),
		mediaBinding:    binding.NewMediaBinding(),
		updateBinding:   binding.NewUpdateBinding(updateService),
		scenarioRepo:    repo,
		updateRepo:      updateRepo,
	}
}

func (a *App) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	a.ctx = ctx
	a.executionEngine.SetContext(ctx)
	a.executionEngine.SetEventEmitter(wailsevents.New(ctx))
	a.executionEngine.SetLoggerFactory(logbridge.NewSlogLogger)
	return nil
}

func (a *App) ServiceShutdown() error {
	// Stop running scenario if any
	if a.execution != nil && a.execution.IsRunning() {
		a.execution.StopScenario()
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
