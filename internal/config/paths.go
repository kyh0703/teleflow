package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

const appConfigDirName = "teleflow"
const scenarioDBFileName = "scenarios.db"
const registerProfileDBFileName = "register-profiles.db"

func defaultWorkspaceDir() (string, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("failed to get user config dir: %w", err)
	}
	root, err := filepath.Abs(filepath.Join(configDir, appConfigDirName))
	if err != nil {
		return "", err
	}
	return workspaceDirectory(root, defaultWorkspaceID)
}

func workspaceDirectory(root, id string) (string, error) {
	if err := ensureDirectory(root); err != nil {
		return "", err
	}
	if id == defaultWorkspaceID {
		return root, nil
	}
	parent := filepath.Join(root, "workspaces")
	if err := ensureDirectory(parent); err != nil {
		return "", err
	}
	dir := filepath.Join(parent, id)
	if err := ensureDirectory(dir); err != nil {
		return "", err
	}
	return dir, nil
}

func ensureDirectory(path string) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		if err := os.MkdirAll(path, 0o700); err != nil {
			return err
		}
		info, err = os.Lstat(path)
	}
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return errors.New("invalid workspace directory")
	}
	return nil
}

func databasePath(name string) (string, error) {
	dir, err := WorkspaceDir()
	if err != nil {
		return "", err
	}
	return databasePathIn(dir, name)
}

func databasePathIn(dir, name string) (string, error) {
	path := filepath.Join(dir, name)
	if info, err := os.Lstat(path); err == nil && !info.Mode().IsRegular() {
		return "", errors.New("invalid workspace database file")
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	return path, nil
}

func ScenarioDBPath() (string, error) {
	return databasePath(scenarioDBFileName)
}

func RegisterProfileDBPath() (string, error) {
	return databasePath(registerProfileDBFileName)
}

func RegisterProfileDBPathFor(scenarioDBPath string) (string, error) {
	return databasePathIn(filepath.Dir(scenarioDBPath), registerProfileDBFileName)
}

func LogDBPath() (string, error) {
	dir, err := LogDirectory()
	if err != nil {
		return "", err
	}
	return databasePathIn(dir, "logs.db")
}
