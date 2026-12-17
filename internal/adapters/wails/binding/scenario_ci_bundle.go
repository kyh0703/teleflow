package binding

import (
	"errors"
	"fmt"
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/app/execution/cibundle"
)

func (s *ScenarioBinding) SaveScenarioCIBundle(id string, expectations []string, gate string) (string, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	scenario, err := s.scenario.LoadScenario(s.requestContext(), id)
	if err != nil {
		return "", err
	}
	bundle, err := cibundle.Export(*scenario, expectations, gate)
	if err != nil {
		return "", err
	}
	path, err := application.Get().Dialog.SaveFile().
		SetFilename("teleflow-sip-test.json").
		AddFilter("TeleFlow SIP test (*.json)", "*.json").
		PromptForSingleSelection()
	if err != nil || path == "" {
		return "", err
	}
	if err := writeScenarioCIBundle(path, bundle); err != nil {
		return "", err
	}
	return path, nil
}

func writeScenarioCIBundle(path string, bundle cibundle.Bundle) error {
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return fmt.Errorf("create CI bundle: %w", err)
	}
	if err := errors.Join(bundle.Write(file), file.Close()); err != nil {
		return fmt.Errorf("save CI bundle: %w", errors.Join(err, os.Remove(path)))
	}
	return nil
}
