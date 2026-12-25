package binding

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/adapters/wails/logbridge"
	"teleflow/internal/app/entitlement"
	"teleflow/internal/app/execution"
	"teleflow/internal/app/execution/report"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/app/monitoralerts"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/version"
)

var WorkspaceGate sync.RWMutex

// EngineBinding provides frontend bindings for SIP engine operations
type EngineBinding struct {
	ctx           context.Context
	execution     *execution.Service
	monitorAlerts func() *monitoralerts.Service
	devices       *diago.DeviceRegistry
}

// NewEngineBinding creates a new EngineBinding instance
func NewEngineBinding(service *execution.Service) *EngineBinding {
	return &EngineBinding{
		execution:     service,
		monitorAlerts: sync.OnceValue(monitoralerts.New),
		devices:       new(diago.DeviceRegistry),
	}
}

func (e *EngineBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	e.ctx = ctx
	return nil
}

// Ping returns "pong" for connectivity testing
func (e *EngineBinding) Ping() string {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	logbridge.RuntimeInfo(e.ctx, "Ping called")
	return "pong"
}

// GetVersion returns the current version
func (e *EngineBinding) GetVersion() string {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return version.Version
}

// GetSupportedCommands returns backend-supported command names.
func (e *EngineBinding) GetSupportedCommands() []string {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return execution.SupportedCommands()
}

// GetSupportedEvents returns backend-supported event names.
func (e *EngineBinding) GetSupportedEvents() []string {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return execution.SupportedEvents()
}

// StartScenario starts a scenario execution
func (e *EngineBinding) StartScenario(scenarioID string, approval *ports.RegisterApproval) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	err := e.execution.StartScenario(scenarioID, approval)
	if err != nil && !errors.Is(err, entitlement.ErrProLicenseRequired) {
		logbridge.RuntimeError(e.ctx, "Failed to start scenario", err)
	}
	return err
}

func (e *EngineBinding) RunDeskTest(name, flow string, expectations []string, runID string, approval *ports.RegisterApproval) (testhistory.Outcome, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.RunDeskTest(name, flow, expectations, runID, approval)
}

func (e *EngineBinding) StopMonitoredTest(runID string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.StopMonitoredTest(runID)
}

func (e *EngineBinding) RunScenarioTest(scenarioID string, expectations []string, gate, runID string, approval *ports.RegisterApproval) (testhistory.Outcome, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.RunMonitoredTest(scenarioID, expectations, gate, runID, approval)
}

func (e *EngineBinding) RunScheduledScenarioTest(scenarioID string, expectations []string, gate, runID, approvedFlowSHA256 string, approval *ports.RegisterApproval) (testhistory.Outcome, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.RunScheduledTest(scenarioID, expectations, gate, runID, approvedFlowSHA256, approval)
}

func (e *EngineBinding) SendLiveDTMF(instanceID, sipCallID, digits, mode string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.SendLiveDTMF(instanceID, sipCallID, digits, mode)
}

func (e *EngineBinding) ControlPool(runID, poolID, action string, value int) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.ControlPool(runID, poolID, action, value)
}

func (e *EngineBinding) SetPoolLoad(runID, poolID string, cps, concurrency int) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.SetPoolLoad(runID, poolID, cps, concurrency)
}

func (e *EngineBinding) RunScenarioTestSuite(suiteID string, items []testsuite.Item) (testsuite.Summary, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.RunMonitoredSuite(suiteID, items)
}

func (e *EngineBinding) StopScenarioTestSuite(suiteID string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.StopSuite(suiteID)
}

func (e *EngineBinding) ListScenarioTestRuns(scenarioID string, before int64) (testhistory.Page, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.ListTestRuns(e.ctx, scenarioID, before)
}

func (e *EngineBinding) SaveScenarioTestReport(scenarioName, logRunID string, result sipcheck.Result) (string, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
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
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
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
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	logbridge.RuntimeInfo(e.ctx, "Stopping scenario")
	if err := e.execution.StopScenario(); err != nil {
		logbridge.RuntimeError(e.ctx, "Failed to stop scenario", err)
		return err
	}
	return nil
}

// IsRunning returns whether a scenario is currently running
func (e *EngineBinding) IsRunning() bool {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	return e.execution.IsRunning()
}
