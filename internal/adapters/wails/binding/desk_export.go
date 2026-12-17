package binding

import (
	"encoding/json"
	"errors"
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func (e *EngineBinding) SaveDeskConfiguration(content string) (string, error) {
	if len(content) > 2<<20 || !json.Valid([]byte(content)) {
		return "", errors.New("invalid test configuration")
	}
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	path, err := application.Get().Dialog.SaveFile().
		SetFilename("teleflow-test.json").
		AddFilter("TeleFlow test (*.json)", "*.json").
		PromptForSingleSelection()
	if err != nil || path == "" {
		return "", err
	}
	if err := os.WriteFile(path, []byte(content), 0600); err != nil {
		return "", err
	}
	return path, nil
}
