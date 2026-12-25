package main

import (
	"teleflow/internal/adapters/wails/binding"
	"teleflow/internal/app/registerprofile"
)

func (a *App) ListRegisterProfiles(workspaceID string) ([]registerprofile.Profile, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.registerProfiles.List(workspaceID)
}

func (a *App) GetRegisterProfile(workspaceID, id string) (registerprofile.Detail, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.registerProfiles.Get(workspaceID, id)
}

func (a *App) SaveRegisterProfile(workspaceID string, input registerprofile.Input) (registerprofile.Profile, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.registerProfiles.Save(workspaceID, input)
}

func (a *App) DeleteRegisterProfile(workspaceID, id, revision string) error {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.registerProfiles.Delete(workspaceID, id, revision)
}
