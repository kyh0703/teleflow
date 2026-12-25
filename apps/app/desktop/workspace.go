package main

import (
	"errors"
	"log/slog"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/wails/binding"
	"teleflow/internal/config"
)

var errWorkspaceBusy = errors.New("stop active calls, tests and captures before changing workspaces")

func (a *App) GetWorkspaces() (config.WorkspaceState, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return config.GetWorkspaces()
}

func (a *App) GetPBXProfiles(workspaceID string) (string, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return config.GetPBXProfiles(workspaceID)
}

func (a *App) SavePBXProfiles(workspaceID, previous, profiles string) (string, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	revision, err := config.SavePBXProfiles(workspaceID, previous, profiles)
	if err != nil {
		return "", err
	}
	if app := application.Get(); app != nil {
		app.Event.Emit("workspace:pbx-profiles", workspaceID)
	}
	return revision, nil
}

func (a *App) CreateWorkspace(name string, production bool) (config.WorkspaceState, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return config.CreateWorkspace(name, production)
}

func (a *App) workspaceBusy() bool {
	return a.localPackets.Status().Active || a.remotePackets.Active() || a.execution.WorkspaceBusy() || a.execution.IsRunning()
}

func (a *App) UpdateWorkspace(id, name string, production bool) (config.WorkspaceState, error) {
	if !binding.WorkspaceGate.TryLock() {
		return config.WorkspaceState{}, errWorkspaceBusy
	}
	defer binding.WorkspaceGate.Unlock()
	if a.workspaceBusy() {
		return config.WorkspaceState{}, errWorkspaceBusy
	}
	return config.UpdateWorkspace(id, name, production)
}

func (a *App) GetLogDirectory() (string, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return config.LogDirectory()
}

func (a *App) SetLogDirectory(directory string) (string, error) {
	if !binding.WorkspaceGate.TryLock() {
		return "", errWorkspaceBusy
	}
	defer binding.WorkspaceGate.Unlock()
	if a.workspaceBusy() {
		return "", errWorkspaceBusy
	}
	previous, err := config.LogDirectory()
	if err != nil {
		return "", err
	}
	if err := config.SetLogDirectory(directory); err != nil {
		return "", err
	}
	selected, err := config.GetWorkspaces()
	if err != nil {
		_ = config.SetLogDirectory(previous)
		return "", err
	}
	if err := a.reopenWorkspace(selected.ActiveID, false); err != nil {
		if restore := config.SetLogDirectory(previous); restore != nil {
			slog.Error("restore log directory", "error", restore)
		}
		if restoreErr := a.reopenWorkspace(selected.ActiveID, false); restoreErr != nil {
			slog.Error("reopen workspace after restoring log directory", "error", restoreErr)
		}
		return "", err
	}
	return config.LogDirectory()
}

func (a *App) SelectWorkspace(id string) (config.WorkspaceState, error) {
	if !binding.WorkspaceGate.TryLock() {
		return config.WorkspaceState{}, errWorkspaceBusy
	}
	defer binding.WorkspaceGate.Unlock()
	if a.workspaceBusy() {
		return config.WorkspaceState{}, errWorkspaceBusy
	}
	current, err := config.GetWorkspaces()
	if err != nil || current.ActiveID == id {
		return current, err
	}
	if err := a.reopenWorkspace(id, true); err != nil {
		return config.WorkspaceState{}, err
	}
	state, err := config.GetWorkspaces()
	if err != nil {
		return config.WorkspaceState{}, err
	}
	if app := application.Get(); app != nil {
		app.Event.Emit("workspace:changed", state.ActiveID)
	}
	return state, nil
}

func (a *App) reopenWorkspace(id string, selectWorkspace bool) error {
	db, logs, err := config.WorkspaceDatabases(id)
	if err != nil {
		return err
	}
	next, err := openWorkspaceWithRegisterKeys(db, logs, a.recordings, a.registerKeys, a.registerLegacy)
	if err != nil {
		return err
	}
	defer func() {
		if next != nil {
			if err := next.closeWorkspace(); err != nil {
				slog.Error("close unused workspace", "error", err)
			}
		}
	}()
	if next.logStore == nil {
		return errors.New("workspace log database unavailable")
	}
	for _, service := range []application.ServiceStartup{next.engineBinding, next.scenarioBinding, next.logBinding, next.updateBinding, next.captureBinding} {
		if err := service.ServiceStartup(a.ctx, application.ServiceOptions{}); err != nil {
			return err
		}
	}
	if selectWorkspace {
		if _, err := config.SelectWorkspace(id); err != nil {
			return err
		}
	}
	a.clearPCAP()
	a.recordings.Reset()
	if err := a.closeWorkspace(); err != nil {
		slog.Error("close previous workspace", "error", err)
	}
	a.execution, a.scenarioRepo, a.registerProfiles, a.registerStore, a.updateRepo = next.execution, next.scenarioRepo, next.registerProfiles, next.registerStore, next.updateRepo
	a.logStore, a.localPackets, a.remotePackets = next.logStore, next.localPackets, next.remotePackets
	*a.engineBinding = *next.engineBinding
	*a.scenarioBinding = *next.scenarioBinding
	*a.logBinding = *next.logBinding
	*a.updateBinding = *next.updateBinding
	*a.captureBinding = *next.captureBinding
	next = nil
	return a.ServiceStartup(a.ctx, application.ServiceOptions{})
}
