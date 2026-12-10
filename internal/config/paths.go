package config

import (
	"fmt"
	"os"
	"path/filepath"
)

const appConfigDirName = "teleflow"
const scenarioDBFileName = "scenarios.db"

// ScenarioDBPath returns the shared desktop/CLI scenario database path.
func ScenarioDBPath() (string, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("failed to get user config dir: %w", err)
	}

	dbDir := filepath.Join(configDir, appConfigDirName)
	if err := os.MkdirAll(dbDir, 0755); err != nil {
		return "", fmt.Errorf("failed to create config directory: %w", err)
	}

	return filepath.Join(dbDir, scenarioDBFileName), nil
}

func LogDBPath() (string, error) {
	scenarioPath, err := ScenarioDBPath()
	if err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(scenarioPath), "logs.db"), nil
}
