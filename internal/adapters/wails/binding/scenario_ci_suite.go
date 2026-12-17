package binding

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/app/execution/testsuite"
)

func (s *ScenarioBinding) SaveScenarioCISuite(items []testsuite.Item) (string, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	parent, err := application.Get().Dialog.OpenFile().
		CanChooseFiles(false).
		CanChooseDirectories(true).
		CanCreateDirectories(true).
		PromptForSingleSelection()
	if err != nil || parent == "" {
		return "", err
	}
	return cibundle.WriteSuite(s.requestContext(), parent, s.scenario, items)
}
