package binding

import (
	"bytes"
	"context"
	"fmt"
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/wails/logbridge"
	"teleflow/internal/app/execution"
	"teleflow/internal/app/execution/report"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/version"
)

// EngineBinding provides frontend bindings for SIP engine operations
type EngineBinding struct {
	ctx       context.Context
	execution *execution.Service
}

// NewEngineBinding creates a new EngineBinding instance
func NewEngineBinding(service *execution.Service) *EngineBinding {
	return &EngineBinding{
		execution: service,
	}
}

func (e *EngineBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	e.ctx = ctx
	return nil
}

// Ping returns "pong" for connectivity testing
func (e *EngineBinding) Ping() string {
	logbridge.RuntimeInfo(e.ctx, "Ping called")
	return "pong"
}

// GetVersion returns the current version
func (e *EngineBinding) GetVersion() string {
	return version.Version
}

// GetSupportedCommands returns backend-supported command names.
func (e *EngineBinding) GetSupportedCommands() []string {
	return execution.SupportedCommands()
}

// GetSupportedEvents returns backend-supported event names.
func (e *EngineBinding) GetSupportedEvents() []string {
	return execution.SupportedEvents()
}

// StartScenario starts a scenario execution
func (e *EngineBinding) StartScenario(scenarioID string) error {
	message := fmt.Sprintf("Starting scenario: %s", e.execution.DescribeScenarioLabel(scenarioID))
	logbridge.RuntimeInfo(e.ctx, message)
	if err := e.execution.StartScenario(scenarioID); err != nil {
		logbridge.RuntimeError(e.ctx, "Failed to start scenario", err)
		return err
	}
	return nil
}

func (e *EngineBinding) RunScenarioTest(scenarioID string, expectations []string, gate, runID string) (testhistory.Outcome, error) {
	return e.execution.RunMonitoredTest(scenarioID, expectations, gate, runID)
}

func (e *EngineBinding) RunScenarioTestSuite(suiteID string, items []testsuite.Item) (testsuite.Summary, error) {
	return e.execution.RunMonitoredSuite(suiteID, items)
}

func (e *EngineBinding) StopScenarioTestSuite(suiteID string) error {
	return e.execution.StopSuite(suiteID)
}

func (e *EngineBinding) ListScenarioTestRuns(scenarioID string, before int64) (testhistory.Page, error) {
	return e.execution.ListTestRuns(e.ctx, scenarioID, before)
}

func (e *EngineBinding) SaveScenarioTestReport(scenarioName, logRunID string, result sipcheck.Result) (string, error) {
	path, err := chooseHTMLReportPath("teleflow-sip-report.html")
	if err != nil || path == "" {
		return "", err
	}
	if err := writeScenarioTestReport(path, scenarioName, logRunID, result); err != nil {
		return "", err
	}
	return path, nil
}

func (e *EngineBinding) SaveSuiteComparisonReport(content string) (string, error) {
	path, err := chooseHTMLReportPath("teleflow-suite-comparison.html")
	if err != nil || path == "" {
		return "", err
	}
	if err := os.WriteFile(path, []byte(content), 0600); err != nil {
		return "", fmt.Errorf("save suite comparison report: %w", err)
	}
	return path, nil
}

func chooseHTMLReportPath(filename string) (string, error) {
	return application.Get().Dialog.SaveFile().
		SetFilename(filename).
		AddFilter("HTML report (*.html)", "*.html").
		PromptForSingleSelection()
}

func writeScenarioTestReport(path, scenarioName, logRunID string, result sipcheck.Result) error {
	verdict := "FAIL"
	switch {
	case result.Execution == "stopped":
		verdict = "STOPPED"
	case result.Passed:
		verdict = "PASS"
	}
	var content bytes.Buffer
	data := report.HTML{
		LogRunID: logRunID, Scenario: scenarioName, Result: verdict, Execution: result.Execution, Error: result.Error,
		Checks: result.Checks, CallChecks: result.CallChecks, Metrics: result.Metrics, Gates: result.Gates, Evidence: result.Evidence,
		ProtocolChecks: result.ProtocolChecks,
	}
	if err := data.Write(&content); err != nil {
		return fmt.Errorf("render SIP report: %w", err)
	}
	if err := os.WriteFile(path, content.Bytes(), 0600); err != nil {
		return fmt.Errorf("save SIP report: %w", err)
	}
	return nil
}

// StopScenario stops the running scenario
func (e *EngineBinding) StopScenario() error {
	logbridge.RuntimeInfo(e.ctx, "Stopping scenario")
	if err := e.execution.StopScenario(); err != nil {
		logbridge.RuntimeError(e.ctx, "Failed to stop scenario", err)
		return err
	}
	return nil
}

// IsRunning returns whether a scenario is currently running
func (e *EngineBinding) IsRunning() bool {
	return e.execution.IsRunning()
}
