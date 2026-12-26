package testsuite

import (
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/core/execution/ports"
)

const MaxItems = 50

type Item struct {
	ScenarioID       string                  `json:"scenarioId"`
	Expectations     []string                `json:"expectations"`
	Gate             string                  `json:"gate"`
	LocalOnly        bool                    `json:"localOnly,omitempty"`
	RegisterApproval *ports.RegisterApproval `json:"registerApproval,omitempty"`
}

type Step struct {
	ScenarioID string               `json:"scenarioId"`
	State      string               `json:"state"`
	Outcome    *testhistory.Outcome `json:"outcome,omitempty"`
	Error      string               `json:"error,omitempty"`
}

type Summary struct {
	SuiteID string `json:"suiteId"`
	Stopped bool   `json:"stopped"`
	Results []Step `json:"results"`
}
