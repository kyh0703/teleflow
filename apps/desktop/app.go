package main

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	updatehttp "teleflow/internal/adapters/http/update"
	"teleflow/internal/adapters/sip/diago"
	logsqlite "teleflow/internal/adapters/sqlite/runlog"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	updatesqlite "teleflow/internal/adapters/sqlite/update"
	"teleflow/internal/adapters/wails/binding"
	wailsevents "teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/adapters/wails/logbridge"
	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/runlog"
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
	logBinding      *binding.LogBinding
	logStore        *logsqlite.Store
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
	var logStore *logsqlite.Store
	var logPort runlog.Store
	if logPath, pathErr := config.LogDBPath(); pathErr != nil {
		slog.Error("run log storage unavailable", "error", pathErr)
	} else if baselines, listErr := repo.ListTestBaselineRunIDs(context.Background()); listErr != nil {
		slog.Error("run log storage unavailable", "error", listErr)
	} else if store, openErr := logsqlite.Open(logPath, logsqlite.WithBaselines(baselines)); openErr != nil {
		slog.Error("run log storage unavailable", "error", openErr)
	} else {
		logStore, logPort = store, store
		executionService.SetLogSink(store)
	}

	return &App{
		execution:       executionService,
		engineBinding:   binding.NewEngineBinding(executionService),
		scenarioBinding: binding.NewScenarioBinding(repo),
		mediaBinding:    binding.NewMediaBinding(),
		updateBinding:   binding.NewUpdateBinding(updateService),
		logBinding:      binding.NewLogBinding(runlog.NewService(logPort)),
		logStore:        logStore,
		scenarioRepo:    repo,
		updateRepo:      updateRepo,
	}
}

func (a *App) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	a.ctx = ctx
	a.execution.SetContext(ctx)
	a.execution.SetEventEmitter(wailsevents.New(ctx))
	a.execution.SetLoggerFactory(logbridge.NewSlogLogger)
	logbridge.SetEmitter(a.execution)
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
	logbridge.SetEmitter(nil)
	if a.logStore != nil {
		if err := a.logStore.Close(); err != nil {
			slog.Error("close run logs", "error", err)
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
	if err := a.scenarioRepo.SetTestBaseline(a.ctx, scenarioID, runID); err != nil {
		return err
	}
	if a.logStore == nil {
		return nil
	}
	baselines, err := a.scenarioRepo.ListTestBaselineRunIDs(a.ctx)
	if err == nil {
		err = a.logStore.SetBaselines(a.ctx, baselines)
	}
	if err != nil {
		return fmt.Errorf("baseline saved, but its run log is not protected from cleanup: %w", err)
	}
	return nil
}

// Greet returns a greeting for the given name
func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s, It's show time!", name)
}
