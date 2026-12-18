package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

const logLocationFile = "log-location.json"

type logLocation struct {
	Directory string `json:"directory"`
}

func validLogDirectory(directory string) (string, error) {
	value := strings.TrimSpace(directory)
	if value == "" || !filepath.IsAbs(value) {
		return "", errors.New("log directory must be an absolute path")
	}
	abs, err := filepath.Abs(value)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(abs, 0o700); err != nil {
		return "", err
	}
	info, err := os.Lstat(abs)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", errors.New("log directory is not a directory")
	}
	return abs, nil
}

func logDirectoryIn(workspaceDir string) (string, error) {
	data, err := os.ReadFile(filepath.Join(workspaceDir, logLocationFile))
	if errors.Is(err, os.ErrNotExist) {
		return workspaceDir, nil
	}
	if err != nil {
		return "", err
	}
	var stored logLocation
	if err := json.Unmarshal(data, &stored); err != nil {
		return "", errors.New("invalid log location")
	}
	if strings.TrimSpace(stored.Directory) == "" {
		return workspaceDir, nil
	}
	if !filepath.IsAbs(stored.Directory) {
		return "", errors.New("invalid log location")
	}
	dir := filepath.Clean(stored.Directory)
	info, err := os.Lstat(dir)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", errors.New("log directory is not a directory")
	}
	return dir, nil
}

func LogDirectory() (string, error) {
	dir, err := WorkspaceDir()
	if err != nil {
		return "", err
	}
	return logDirectoryIn(dir)
}

func RecordingsDir() (string, error) {
	dir, err := LogDirectory()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "recordings"), nil
}

func SetLogDirectory(directory string) error {
	dir, err := WorkspaceDir()
	if err != nil {
		return err
	}
	abs, err := validLogDirectory(directory)
	if err != nil {
		return err
	}
	payload, err := json.Marshal(logLocation{Directory: abs})
	if err != nil {
		return err
	}
	path := filepath.Join(dir, logLocationFile)
	if abs == dir {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	file, err := os.CreateTemp(dir, ".log-location-*.tmp")
	if err != nil {
		return err
	}
	if _, err = file.Write(payload); err == nil {
		if err = file.Chmod(0o600); err == nil {
			if err = file.Sync(); err == nil {
				err = os.Rename(file.Name(), path)
			}
		}
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(file.Name())
	}
	return err
}
