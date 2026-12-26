package execution

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"teleflow/internal/app/entitlement"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/runlog"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
	scenario "teleflow/internal/core/scenario/domain"
)

type EventEmitter = ports.EventEmitter

const (
	EventNodeState     = "scenario:node-state"
	EventInstanceState = "scenario:instance-state"
	EventActionLog     = ports.EventActionLog
	EventStarted       = "scenario:started"
	EventRTPQuality    = ports.EventRTPQuality
	EventCompleted     = "scenario:completed"
	EventFailed        = "scenario:failed"
	EventSuiteStep     = "scenario:suite-step"
	EventStopped       = "scenario:stopped"
)

type Runner interface {
	SetContext(ctx context.Context)
	SetEventEmitter(EventEmitter)
	SetLoggerFactory(fn func(context.Context, string) *slog.Logger)
	DescribeScenarioLabel(ctx context.Context, scenarioID string) string
	StartScenario(scenarioID string) error
	StopScenario() error
	IsRunning() bool
}

type Service struct {
	runner      Runner
	history     testhistory.Repository
	mu          sync.Mutex
	emitter     EventEmitter
	ctx         context.Context
	starting    chan struct{}
	drained     chan struct{}
	stopping    *runnerStop
	cancel      context.CancelFunc
	closing     bool
	phoneActive bool
	soak        *soakRun
	test        *activeTest
	suite       *activeSuite
	logSink     runlog.Sink
	logRun      *runlog.Run
	logSequence atomic.Int64
}

func NewService(runner Runner) *Service {
	return NewServiceWithHistory(runner, nil)
}

func NewServiceWithHistory(runner Runner, history testhistory.Repository) *Service {
	s := &Service{runner: runner, history: history, ctx: context.Background()}
	s.ctx = s.loggingContext(s.ctx)
	runner.SetEventEmitter(emitFunc(s.emit))
	return s
}

func SupportedCommands() []string {
	return domain.SupportedCommands()
}

func SupportedEvents() []string {
	return domain.SupportedEvents()
}

func (s *Service) SetContext(ctx context.Context) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return
	}
	if s.cancel != nil {
		s.cancel()
	}
	s.ctx, s.cancel = context.WithCancel(s.loggingContext(ctx))
}

func (s *Service) SetEventEmitter(emitter EventEmitter) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.emitter = emitter
}

func (s *Service) SetLoggerFactory(fn func(context.Context, string) *slog.Logger) {
	s.runner.SetLoggerFactory(fn)
}

func (s *Service) StartScenario(scenarioID string, approval *ports.RegisterApproval) error {
	return s.start(scenarioID, nil, nil, nil, nil, approval)
}

func (s *Service) RunTest(scenarioID string, values []string, gate string) (sipcheck.Result, error) {
	outcome, err := s.runTest(scenarioID, values, gate, "", "", nil)
	return outcome.Result, err
}

func (s *Service) RunMonitoredTest(scenarioID string, values []string, gate, runID string, approval *ports.RegisterApproval) (testhistory.Outcome, error) {
	return s.runTest(scenarioID, values, gate, runID, "", approval)
}

func (s *Service) RunScheduledTest(scenarioID string, values []string, gate, runID, approvedFlowSHA256 string, approval *ports.RegisterApproval) (testhistory.Outcome, error) {
	if len(approvedFlowSHA256) != 64 || runID == "" {
		return testhistory.Outcome{}, ports.ErrScheduledFlowChanged
	}
	return s.runTest(scenarioID, values, gate, runID, approvedFlowSHA256, approval)
}

func (s *Service) SendLiveDTMF(instanceID, sipCallID, digits, mode string) error {
	sender, ok := s.runner.(interface {
		SendLiveDTMF(string, string, string, string) error
	})
	if !ok {
		return errors.New("live DTMF unavailable")
	}
	return sender.SendLiveDTMF(instanceID, sipCallID, digits, mode)
}

func (s *Service) activePool(runID, poolID string) (ports.PoolLoadSetter, ports.PoolController, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing || s.stopping != nil || s.suite != nil || s.test == nil || s.test.runID != runID || strings.TrimSpace(runID) == "" {
		return nil, nil, errors.New("run ID does not match an active monitored scenario test")
	}
	provider, ok := s.runner.(ports.PoolLoadProvider)
	if !ok {
		return nil, nil, errors.New("runner does not support live pool load changes")
	}
	set := provider.PoolLoadSetter(poolID)
	if set == nil {
		return nil, nil, errors.New("pool is not active in this run")
	}
	if controller, ok := s.runner.(ports.PoolControlProvider); ok {
		return set, controller.PoolController(poolID), nil
	}
	return set, nil, nil
}

func (s *Service) SetPoolLoad(runID, poolID string, cps, concurrency int) error {
	set, _, err := s.activePool(runID, poolID)
	if err != nil {
		return err
	}
	return set(cps, concurrency)
}

func (s *Service) ControlPool(runID, poolID, action string, value int) error {
	_, control, err := s.activePool(runID, poolID)
	if err != nil {
		return err
	}
	if control == nil {
		return errors.New("pool control unavailable")
	}
	return control(action, value)
}

func (s *Service) runTest(scenarioID string, values []string, gate, runID, approvedFlow string, approval *ports.RegisterApproval) (testhistory.Outcome, error) {
	checks, err := parseChecks(values, gate)
	if err != nil {
		return testhistory.Outcome{}, err
	}
	test := checks.newTest(scenarioID, runID)
	test.approvedFlow = approvedFlow
	if err := s.start(scenarioID, test, nil, nil, nil, approval); err != nil {
		return testhistory.Outcome{}, err
	}
	return <-test.done, nil
}

type testChecks struct {
	expectations []sipcheck.Expectation
	gates        []sipcheck.Gate
}

func parseChecks(values []string, gate string) (testChecks, error) {
	gates, err := sipcheck.ParseGates(gate)
	if err != nil {
		return testChecks{}, err
	}
	if len(values) == 0 && len(gates) == 0 {
		return testChecks{}, errors.New("at least one SIP response check or metric threshold is required")
	}
	expectations := make([]sipcheck.Expectation, 0, len(values))
	for _, value := range values {
		expectation, err := sipcheck.Parse(value)
		if err != nil {
			return testChecks{}, err
		}
		expectations = append(expectations, expectation)
	}
	return testChecks{expectations: expectations, gates: gates}, nil
}

func (c testChecks) newTest(scenarioID, runID string) *activeTest {
	return &activeTest{
		checker: sipcheck.NewRunChecker(c.expectations, c.gates, true), done: make(chan testhistory.Outcome, 1),
		runID: runID, scenarioID: scenarioID, startedAt: time.Now().UnixMilli(),
	}
}

type activeTest struct {
	draft        *scenario.Scenario
	cancel       context.CancelFunc
	checker      *sipcheck.RunChecker
	done         chan testhistory.Outcome
	runID        string
	scenarioID   string
	startedAt    int64
	revision     string
	approvedFlow string
	stopped      bool
	localOnly    bool
}

type emitFunc func(string, map[string]any)

func (emit emitFunc) Emit(name string, data map[string]any) { emit(name, data) }

func (s *Service) start(scenarioID string, test *activeTest, suite *activeSuite, onStart func(), phones *phoneSet, approval *ports.RegisterApproval) error {
	return s.startRun(scenarioID, test, suite, onStart, phones, nil, approval)
}

func (s *Service) startRun(scenarioID string, test *activeTest, suite *activeSuite, onStart func(), phones *phoneSet, soak *soakRun, approval *ports.RegisterApproval) error {
	s.mu.Lock()
	if suite != nil && suite.stopped {
		s.mu.Unlock()
		return errSuiteStopped
	}
	if s.closing {
		s.mu.Unlock()
		return errors.New("execution service is shutting down")
	}
	if s.suite != suite || s.starting != nil || s.drained != nil || s.stopping != nil {
		s.mu.Unlock()
		return errors.New("scenario already running")
	}
	s.starting, s.drained, s.test = make(chan struct{}), make(chan struct{}), test
	runCtx := s.ctx
	if soak != nil {
		s.soak = soak
		runCtx = soak.context(runCtx)
	}
	s.phoneActive = phones != nil
	if phones != nil {
		runCtx = ports.WithPhoneLines(runCtx, phones.lines, phones.recording)
	}
	if suite != nil {
		runCtx = suite.ctx
	}
	if (s.emitter != nil || soak != nil) && suite == nil {
		runCtx = ports.WithLiveRTP(runCtx)
	}
	if test != nil {
		runCtx = test.checker.WithContext(runCtx)
		if test.draft != nil {
			runCtx = context.WithValue(runCtx, runScenarioKey{}, test.draft)
			runCtx, test.cancel = context.WithCancel(runCtx)
		}
		if test.approvedFlow != "" {
			runCtx = ports.WithApprovedFlow(runCtx, test.approvedFlow)
		}
		if test.localOnly {
			runCtx = ports.WithLocalOnly(runCtx)
		}
	}
	if approval != nil {
		runCtx = ports.WithRegisterApproval(runCtx, approval)
	}
	s.mu.Unlock()

	var err error
	if runCtx.Err() == nil {
		err = entitlement.CheckRun(runCtx)
	}
	if err == nil {
		label := "Softphone"
		if soak != nil {
			label = soak.scenario.Name
			if soak.status.Mode == templates.SoakLoopback {
				runCtx = ports.WithLocalOnly(runCtx)
			}
		} else if phones == nil {
			label = s.runner.DescribeScenarioLabel(runCtx, scenarioID)
		}
		s.mu.Lock()
		s.newLogRun(scenarioID, label, test, suite)
		if soak != nil && s.logRun != nil {
			soak.status.LogRunID = s.logRun.ID
		}
		s.mu.Unlock()
		if onStart != nil {
			onStart()
		}
		err = runCtx.Err()
	}
	if err == nil {
		s.runner.SetContext(runCtx)
		err = s.runner.StartScenario(scenarioID)
	}
	s.mu.Lock()
	close(s.starting)
	s.starting = nil
	if err != nil {
		state, reason := "failed", err.Error()
		if test != nil && test.draft != nil && test.stopped && errors.Is(err, context.Canceled) {
			state, reason = "stopped", ""
		}
		if soak != nil {
			if soak.status.State == "stopping" && errors.Is(err, context.Canceled) {
				state, reason, err = "stopped", "", nil
			}
			s.finishSoakLocked(state, reason)
		}
		run, sink := s.logRun, s.logSink
		s.logRun = nil
		s.finishLogRun(run, sink, state, reason, 0, nil)
		s.test = nil
		s.finishRunLocked()
		if state == "stopped" && test != nil {
			test.done <- testhistory.Outcome{Result: test.checker.Finish(state, reason, nil)}
			err = nil
		} else if test != nil && test.stopped && suite != nil {
			err = errSuiteStopped
		}
	}
	s.mu.Unlock()
	return err
}

func (s *Service) emit(name string, data map[string]any) {
	var state, reason string
	switch name {
	case EventCompleted:
		state = "completed"
	case EventFailed:
		state = "failed"
		reason, _ = data["error"].(string)
	case EventStopped:
		state = "stopped"
	}

	s.mu.Lock()
	if data == nil {
		data = make(map[string]any)
	}
	if name == "scenario:phone-audio" || name == "scenario:phone-state" {
		sink, active := s.emitter, s.phoneActive
		s.mu.Unlock()
		if active && sink != nil {
			sink.Emit(name, data)
		}
		return
	}
	if s.soak.active() {
		if !s.soak.observe(name, data) {
			s.mu.Unlock()
			return
		}
		if state != "" {
			if s.soak.status.Error != "" {
				state, reason, name = "failed", s.soak.status.Error, EventFailed
				data["error"] = reason
			} else if s.soak.status.State == "stopping" {
				state, reason, name = "stopped", "", EventStopped
				delete(data, "error")
			}
			s.finishSoakLocked(state, reason)
		}
	}
	if s.test != nil && s.test.runID != "" {
		data["runId"] = s.test.runID
	}
	if name == ports.EventRTPTraffic {
		if s.logRun != nil {
			data["logRunId"] = s.logRun.ID
			if data["final"] == true {
				if data["recording"] == "ready" {
					s.saveRecording(data)
				}
				if media, ok := data["media"].(map[string]any); ok && media != nil {
					s.saveRTPDiagnostics(data, media)
				}
			}
		}
		sink := s.emitter
		s.mu.Unlock()
		if sink != nil {
			sink.Emit(name, data)
		}
		return
	}
	if name == ports.EventRegistration {
		sink := s.emitter
		s.mu.Unlock()
		if sink != nil {
			sink.Emit(name, data)
		}
		return
	}
	if _, ok := data["sequence"]; !ok {
		data["sequence"] = s.logSequence.Add(1)
	}
	logRun, logSink := s.logRun, s.logSink
	if logRun != nil && logSink != nil {
		data["logRunId"] = logRun.ID
		if entry, ok := runlog.FromPayload(logRun.ID, name, data); ok {
			if name != ports.EventRTPTrend {
				logRun.EventCount++
			}
			logSink.Append(entry)
		}
	}
	sink := s.emitter
	test := s.test
	if name == ports.EventPoolLoad {
		if test != nil {
			test.checker.Observe(name, data)
		}
		if test == nil || test.runID == "" {
			s.mu.Unlock()
			if observer, ok := sink.(interface{ ObservePoolLoad(ports.PoolLoadSample) }); ok {
				if sample, valid := data["sample"].(ports.PoolLoadSample); valid {
					observer.ObservePoolLoad(sample)
				}
			}
			return
		}
	}
	if name == EventStarted {
		if test != nil {
			test.revision, _ = data["scenarioRevision"].(string)
		}
		delete(data, "scenarioRevision")
	}
	if test != nil && name != ports.EventPoolLoad && name != ports.EventRTPTrend {
		test.checker.Observe(name, data)
	}
	if state != "" {
		s.logRun = nil
		s.test = nil
		if test != nil && test.stopped {
			state, reason = "stopped", ""
		}
	}
	s.mu.Unlock()
	if sink != nil {
		sink.Emit(name, data)
	}
	if state != "" {
		var outcome testhistory.Outcome
		if test != nil {
			outcome = s.finishTest(test, state, reason)
			if logRun != nil && logSink != nil {
				outcome.LogRunID = logRun.ID
			}
		}
		var verdict any
		logState := state
		if test != nil {
			verdict = testhistory.FromResult(outcome.Result)
			if state == "completed" && !outcome.Result.Passed {
				logState = "failed"
			}
		}
		s.finishLogRun(logRun, logSink, logState, reason, outcome.TestRunID, verdict)
		s.mu.Lock()
		s.finishRunLocked()
		s.mu.Unlock()
		if test != nil {
			test.done <- outcome
		}
	}
}

func (s *Service) finishTest(test *activeTest, state, reason string) testhistory.Outcome {
	result := test.checker.Finish(state, reason, nil)
	if test.draft != nil && result.Passed {
		for _, pool := range result.Metrics.Pools {
			if pool.Failed != 0 || pool.TimedOut != 0 || pool.OneWay != 0 {
				result.Passed = false
				break
			}
		}
	}
	outcome := testhistory.Outcome{Result: result}
	if s.history != nil && test.runID != "" && test.draft == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		run := testhistory.Run{
			ScenarioID: test.scenarioID, StartedAt: test.startedAt, FinishedAt: time.Now().UnixMilli(), Revision: test.revision,
			Verdict: testhistory.FromResult(result),
		}
		var err error
		if saver, ok := s.history.(interface {
			SaveTestRunWithID(context.Context, testhistory.Run) (int64, error)
		}); ok {
			outcome.TestRunID, err = saver.SaveTestRunWithID(ctx, run)
		} else {
			err = s.history.SaveTestRun(ctx, run)
		}
		if err != nil {
			outcome.HistoryError = err.Error()
		}
	}
	return outcome
}

func (s *Service) ListTestRuns(ctx context.Context, scenarioID string, before int64) (testhistory.Page, error) {
	if s.history == nil {
		return testhistory.Page{}, errors.New("test history unavailable")
	}
	return s.history.ListTestRuns(ctx, scenarioID, before)
}

func (s *Service) finishRunLocked() {
	s.phoneActive = false
	if s.drained != nil {
		close(s.drained)
		s.drained = nil
	}
}

var errNoRunningScenario = errors.New("no running scenario")

type runnerStop struct {
	done chan struct{}
	err  error
}

func (s *Service) stopRunnerLocked() *runnerStop {
	if s.stopping != nil {
		return s.stopping
	}
	stop := &runnerStop{done: make(chan struct{})}
	starting := s.starting
	s.stopping = stop
	go func() {
		if starting != nil {
			<-starting
		}
		if s.runner.IsRunning() {
			stop.err = s.runner.StopScenario()
		} else {
			stop.err = errNoRunningScenario
		}
		s.mu.Lock()
		s.stopping = nil
		close(stop.done)
		s.mu.Unlock()
	}()
	return stop
}

func (s *Service) Shutdown(ctx context.Context) error {
	s.mu.Lock()
	s.closing = true
	starting, drained, cancel := s.starting, s.drained, s.cancel
	if cancel != nil {
		defer cancel()
	}
	if suite := s.suite; suite != nil {
		s.stopSuiteLocked(suite)
		s.mu.Unlock()
		return waitForRun(ctx, suite.done)
	}
	stop := s.stopping
	if drained != nil {
		stop = s.stopRunnerLocked()
	}
	s.mu.Unlock()

	if starting != nil && cancel != nil {
		cancel()
	}
	if err := waitForRun(ctx, starting); err != nil {
		return err
	}
	if err := waitForRun(ctx, drained); err != nil {
		return err
	}
	if stop != nil {
		return waitForRun(ctx, stop.done)
	}
	return nil
}

func waitForRun(ctx context.Context, done <-chan struct{}) error {
	if done == nil {
		return nil
	}
	select {
	case <-done:
		return nil
	default:
	}
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *Service) StopScenario() error {
	s.mu.Lock()
	if s.suite != nil {
		s.mu.Unlock()
		return errors.New("stop the active suite by its suite ID")
	}
	stop := s.stopRunnerLocked()
	s.mu.Unlock()
	<-stop.done
	return stop.err
}

func (s *Service) WorkspaceBusy() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closing || s.starting != nil || s.stopping != nil || s.drained != nil || s.suite != nil
}

func (s *Service) IsRunning() bool {
	s.mu.Lock()
	runningSuite := s.suite != nil
	s.mu.Unlock()
	if runningSuite {
		return true
	}
	return s.runner.IsRunning()
}
