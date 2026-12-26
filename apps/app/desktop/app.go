package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	registerkeyring "teleflow/internal/adapters/keyring"
	"teleflow/internal/adapters/pcap"
	"teleflow/internal/adapters/sip/diago"
	registerprofilesqlite "teleflow/internal/adapters/sqlite/registerprofile"
	logsqlite "teleflow/internal/adapters/sqlite/runlog"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	updatesqlite "teleflow/internal/adapters/sqlite/update"
	"teleflow/internal/adapters/sshcapture"
	"teleflow/internal/adapters/wails/appupdate"
	"teleflow/internal/adapters/wails/binding"
	wailsevents "teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/adapters/wails/logbridge"
	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/livecapture"
	"teleflow/internal/app/registerprofile"
	"teleflow/internal/app/runlog"
	appscenario "teleflow/internal/app/scenario"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/app/update"
	"teleflow/internal/config"
	"teleflow/internal/version"
)

// App struct
type App struct {
	ctx              context.Context
	execution        *appexecution.Service
	engineBinding    *binding.EngineBinding
	scenarioBinding  *binding.ScenarioBinding
	mediaBinding     *binding.MediaBinding
	updateBinding    *binding.UpdateBinding
	logBinding       *binding.LogBinding
	captureBinding   *binding.CaptureBinding
	logStore         *logsqlite.Store
	scenarioRepo     *scenariosqlite.Repository
	registerProfiles *registerprofile.Catalog
	registerStore    *registerprofilesqlite.Repository
	registerKeys     registerprofile.KeyStore
	registerLegacy   registerprofile.LegacyVault
	updateRepo       *updatesqlite.Repository
	captureSelection captureSelection
	localPackets     *pcap.Recorder
	remotePackets    *livecapture.Service
	recordings       *wailsevents.Recordings
}

// NewApp creates a new App application struct
func NewApp() *App {
	dbPath, err := config.ScenarioDBPath()
	if err != nil {
		panic(err)
	}

	logPath, err := config.LogDBPath()
	if err != nil {
		slog.Error("run log storage unavailable", "error", err)
	}
	app, err := openWorkspace(dbPath, logPath, &wailsevents.Recordings{})
	if err != nil {
		panic(err)
	}
	return app
}

func openWorkspace(dbPath, logPath string, recordings *wailsevents.Recordings) (*App, error) {
	return openWorkspaceWithRegisterKeys(dbPath, logPath, recordings, registerkeyring.NewRegisterKeyStore(), registerkeyring.NewRegisterVault())
}

func openWorkspaceWithRegisterKeys(dbPath, logPath string, recordings *wailsevents.Recordings, keys registerprofile.KeyStore, legacy registerprofile.LegacyVault) (*App, error) {
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		return nil, fmt.Errorf("initialize scenario repository: %w", err)
	}
	if err := installBuiltInChecks(context.Background(), repo, dbPath); err != nil {
		_ = repo.Close()
		return nil, fmt.Errorf("install built-in SIP checks: %w", err)
	}

	updateRepo, err := updatesqlite.NewRepository(dbPath)
	if err != nil {
		_ = repo.Close()
		return nil, fmt.Errorf("initialize update repository: %w", err)
	}
	updateService := update.NewService(updateRepo, appupdate.New(), version.Version)

	registerPath, err := config.RegisterProfileDBPathFor(dbPath)
	if err != nil {
		_ = errors.Join(repo.Close(), updateRepo.Close())
		return nil, fmt.Errorf("locate register profile storage: %w", err)
	}
	registerStore, err := registerprofilesqlite.NewRepository(registerPath)
	if err != nil {
		_ = errors.Join(repo.Close(), updateRepo.Close())
		return nil, fmt.Errorf("initialize register profile storage: %w", err)
	}
	registerProfiles := registerprofile.New(registerStore, keys, legacy, func() (string, error) {
		state, err := config.GetWorkspaces()
		if err != nil {
			return "", err
		}
		return state.ActiveID, nil
	})
	profiledRepo := appscenario.NewProfiledRepository(repo, registerProfiles)
	scenarioService := appscenario.NewService(profiledRepo, appscenario.DefaultProjectID)
	engine := diago.NewEngine(appexecution.WithRunScenarios(profiledRepo))
	engine.SetRegisterProfileResolver(registerProfiles.Resolve)
	executionService := appexecution.NewServiceWithHistory(engine, repo)
	var logStore *logsqlite.Store
	var logPort runlog.Store
	if logPath != "" {
		baselines, err := repo.ListTestBaselineRunIDs(context.Background())
		if err == nil {
			logStore, err = logsqlite.Open(logPath, logsqlite.WithBaselines(baselines))
		}
		if err != nil {
			slog.Error("run log storage unavailable", "error", err)
		} else {
			logPort = logStore
			executionService.SetLogSink(logStore)
		}
	}

	remote := livecapture.New(sshcapture.Source{})
	app := &App{
		execution:        executionService,
		engineBinding:    binding.NewEngineBinding(executionService),
		scenarioBinding:  binding.NewScenarioBinding(scenarioService),
		mediaBinding:     binding.NewMediaBinding(),
		updateBinding:    binding.NewUpdateBinding(updateService),
		recordings:       recordings,
		logBinding:       binding.NewLogBinding(runlog.NewService(logPort), recordings),
		captureBinding:   binding.NewCaptureBinding(remote),
		remotePackets:    remote,
		localPackets:     &pcap.Recorder{},
		logStore:         logStore,
		scenarioRepo:     repo,
		registerProfiles: registerProfiles,
		registerStore:    registerStore,
		registerKeys:     keys,
		registerLegacy:   legacy,
		updateRepo:       updateRepo,
	}
	engine.GetInstanceManager().SetPacketObserver(app.localPackets)
	return app, nil
}

func (a *App) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	a.ctx = ctx
	a.execution.SetContext(ctx)
	a.execution.SetEventEmitter(wailsevents.New(ctx, a.recordings))
	a.execution.SetLoggerFactory(logbridge.NewSlogLogger)
	logbridge.SetEmitter(a.execution)
	return nil
}

func (a *App) ServiceShutdown() error {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	defer logbridge.SetEmitter(nil)
	defer a.closePCAP()
	return a.closeWorkspace()
}

func (a *App) closeWorkspace() error {
	if a.engineBinding != nil {
		binding.CloseDeviceRegistrations(a.engineBinding)
	}
	if a.updateBinding != nil {
		_ = a.updateBinding.ServiceShutdown()
	}
	a.localPackets.Stop()
	a.remotePackets.Close()
	if a.execution != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		if err := a.execution.Shutdown(ctx); err != nil {
			return fmt.Errorf("drain scenario execution: %w", err)
		}
	}
	if a.logStore != nil {
		if err := a.logStore.Close(); err != nil {
			slog.Error("close run logs", "error", err)
		}
	}

	return errors.Join(a.scenarioRepo.Close(), a.updateRepo.Close(), a.registerStore.Close())
}

func (a *App) ListBuiltInChecks() []templates.BuiltInCheck {
	return templates.BuiltInChecks()
}

func (a *App) CreateScenarioFromTemplate(request templates.Request) (string, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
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
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.scenarioRepo.ListRecentTestRuns(a.ctx, "default")
}

func (a *App) SetScenarioTestBaseline(scenarioID string, runID int64) error {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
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
