package main

import (
	"context"
	"fmt"
	"net"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	updatehttp "teleflow/internal/adapters/http/update"
	"teleflow/internal/adapters/sip/diago"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	updatesqlite "teleflow/internal/adapters/sqlite/update"
	"teleflow/internal/adapters/wails/binding"
	wailsevents "teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/adapters/wails/logbridge"
	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/app/update"
	"teleflow/internal/config"
	"teleflow/internal/version"
)

// App struct
type App struct {
	ctx             context.Context
	execution       *appexecution.Service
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
	if err := installBuiltInChecks(context.Background(), repo, dbPath); err != nil {
		_ = repo.Close()
		panic(fmt.Sprintf("failed to install built-in SIP checks: %v", err))
	}

	updateRepo, err := updatesqlite.NewRepository(dbPath)
	if err != nil {
		panic(fmt.Sprintf("failed to initialize update repository: %v", err))
	}
	updateService := update.NewService(updateRepo, updatehttp.NewManifestFetcher(nil), version.Version)

	executionService := appexecution.NewServiceWithHistory(diago.NewEngine(repo), repo)

	return &App{
		execution:       executionService,
		engineBinding:   binding.NewEngineBinding(executionService),
		scenarioBinding: binding.NewScenarioBinding(repo),
		mediaBinding:    binding.NewMediaBinding(),
		updateBinding:   binding.NewUpdateBinding(updateService),
		scenarioRepo:    repo,
		updateRepo:      updateRepo,
	}
}

func (a *App) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	a.ctx = ctx
	a.execution.SetContext(ctx)
	a.execution.SetEventEmitter(wailsevents.New(ctx))
	a.execution.SetLoggerFactory(logbridge.NewSlogLogger)
	return nil
}

func (a *App) ServiceShutdown() error {
	if a.execution != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		if err := a.execution.Shutdown(ctx); err != nil {
			return fmt.Errorf("drain scenario execution: %w", err)
		}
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

func (a *App) ListBuiltInChecks() []templates.BuiltInCheck {
	return templates.BuiltInChecks()
}

func (a *App) CreateScenarioFromTemplate(request templates.Request) (string, error) {
	var port int
	switch request.Kind {
	case templates.LocalDTMF, templates.LocalTransfer, templates.LocalHoldResume, templates.LocalPRACK, templates.LocalSessionTimer:
		count := 1
		if request.Kind == templates.LocalTransfer {
			count = 2
		}
		ports, err := availableLoopbackUDPPorts(count)
		if err != nil {
			return "", err
		}
		port = ports[0]
		if count == 2 {
			request.TransferTargetPort = ports[1]
		}
	}

	scenario, err := templates.Build(request, port)
	if err != nil {
		return "", err
	}
	created, err := a.scenarioRepo.CreateScenarioWithFlowData(a.ctx, "default", scenario.Name, scenario.FlowData)
	if err != nil {
		return "", err
	}
	return created.ID, nil
}

func availableLoopbackUDPPorts(count int) ([]int, error) {
	ports := make([]int, 0, count)
	for range count {
		conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			return nil, fmt.Errorf("allocate loopback SIP port: %w", err)
		}
		defer conn.Close()
		ports = append(ports, conn.LocalAddr().(*net.UDPAddr).Port)
	}
	return ports, nil
}

func (a *App) ListRecentTestRuns() ([]testhistory.RecentRun, error) {
	return a.scenarioRepo.ListRecentTestRuns(a.ctx, "default")
}

func (a *App) SetScenarioTestBaseline(scenarioID string, runID int64) error {
	return a.scenarioRepo.SetTestBaseline(a.ctx, scenarioID, runID)
}

// Greet returns a greeting for the given name
func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s, It's show time!", name)
}
