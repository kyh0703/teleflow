package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/binding"
	"teleflow/internal/engine"
	"teleflow/internal/scenario"
	"teleflow/internal/settings"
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
	settingsBinding *binding.SettingsBinding
	updateBinding   *binding.UpdateBinding
	scenarioRepo    *scenario.Repository
	settingsRepo    *settings.Repository
	updateRepo      *update.Repository
}

type enginePBXSettingsResolver struct {
	repo *settings.Repository
}

func (r enginePBXSettingsResolver) GetPBXSettings(id string) (engine.PBXSettings, bool, error) {
	instance, err := r.repo.GetPBXInstance(id)
	if err != nil {
		return engine.PBXSettings{}, false, err
	}
	if instance == nil || instance.Host == "" {
		return engine.PBXSettings{}, false, nil
	}

	return pbxInstanceToEngineSettings(*instance), true, nil
}

func (r enginePBXSettingsResolver) GetDefaultPBXSettings() (engine.PBXSettings, bool, error) {
	instances, err := r.repo.ListPBXInstances()
	if err != nil {
		return engine.PBXSettings{}, false, err
	}

	configured := make([]settings.PBXInstance, 0, len(instances))
	for _, instance := range instances {
		if instance.Host != "" {
			configured = append(configured, instance)
		}
	}
	if len(configured) != 1 {
		return engine.PBXSettings{}, false, nil
	}

	return pbxInstanceToEngineSettings(configured[0]), true, nil
}

func pbxInstanceToEngineSettings(instance settings.PBXInstance) engine.PBXSettings {
	interval := 300
	if parsed, err := strconv.Atoi(instance.RegisterInterval); err == nil && parsed > 0 {
		interval = parsed
	}

	return engine.PBXSettings{
		ID:                      instance.ID,
		Host:                    instance.Host,
		Port:                    instance.Port,
		Transport:               instance.Transport,
		RegisterIntervalSeconds: interval,
	}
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

	settingsRepo, err := settings.NewRepository(dbPath)
	if err != nil {
		panic(fmt.Sprintf("failed to initialize settings repository: %v", err))
	}

	// Create Engine
	eng := engine.NewEngine(repo)
	eng.SetPBXSettingsResolver(enginePBXSettingsResolver{repo: settingsRepo})

	return &App{
		engine:          eng,
		engineBinding:   binding.NewEngineBinding(eng),
		scenarioBinding: binding.NewScenarioBinding(repo),
		mediaBinding:    binding.NewMediaBinding(),
		settingsBinding: binding.NewSettingsBinding(settingsRepo),
		updateBinding:   binding.NewUpdateBinding(updateService),
		scenarioRepo:    repo,
		settingsRepo:    settingsRepo,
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
	if a.settingsRepo != nil {
		if err := a.settingsRepo.Close(); err != nil {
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
