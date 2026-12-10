package execution

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

type EventEmitter = ports.EventEmitter

const (
	EventNodeState     = "scenario:node-state"
	EventInstanceState = "scenario:instance-state"
	EventActionLog     = "scenario:action-log"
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
	DescribeScenarioLabel(scenarioID string) string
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

func (s *Service) DescribeScenarioLabel(scenarioID string) string {
	return s.runner.DescribeScenarioLabel(scenarioID)
}

func (s *Service) StartScenario(scenarioID string) error {
	return s.start(scenarioID, nil, nil, nil)
}

func (s *Service) RunTest(scenarioID string, values []string, gate string) (sipcheck.Result, error) {
	outcome, err := s.runTest(scenarioID, values, gate, "")
	return outcome.Result, err
}

func (s *Service) RunMonitoredTest(scenarioID string, values []string, gate, runID string) (testhistory.Outcome, error) {
	return s.runTest(scenarioID, values, gate, runID)
}

func (s *Service) runTest(scenarioID string, values []string, gate, runID string) (testhistory.Outcome, error) {
	checks, err := parseChecks(values, gate)
	if err != nil {
		return testhistory.Outcome{}, err
	}
	test := checks.newTest(scenarioID, runID)
	if err := s.start(scenarioID, test, nil, nil); err != nil {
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
		tracker: sipcheck.NewTracker(c.expectations, true), gates: c.gates, done: make(chan testhistory.Outcome, 1),
		runID: runID, scenarioID: scenarioID, startedAt: time.Now().UnixMilli(),
		observeEarlyMedia:     sipcheck.RequiresEarlyMedia(c.expectations),
		markLinks:             sipcheck.RequiresLinkMarkers(c.expectations),
		observeConnectedAudio: sipcheck.RequiresConnectedAudio(c.expectations),
		observeResumeAudio:    sipcheck.RequiresResumeAudio(c.expectations),
		observeTransfers:      sipcheck.RequiresTransferChecks(c.expectations),
		observeRingGroups:     sipcheck.RequiresRingGroupChecks(c.expectations),
		observePRACK:          sipcheck.RequiresPRACKChecks(c.expectations),
		observeSessionTimer:   sipcheck.RequiresSessionTimerChecks(c.expectations),
		observeRoutingHeaders: sipcheck.RequiresRoutingHeaderChecks(c.expectations),
		observeNAT:            sipcheck.RequiresNATChecks(c.expectations),
	}
}

type activeTest struct {
	tracker               *sipcheck.Tracker
	gates                 []sipcheck.Gate
	done                  chan testhistory.Outcome
	runID                 string
	scenarioID            string
	startedAt             int64
	revision              string
	stopped               bool
	observeEarlyMedia     bool
	markLinks             bool
	observeConnectedAudio bool
	observeResumeAudio    bool
	observeTransfers      bool
	observeRingGroups     bool
	observePRACK          bool
	observeSessionTimer   bool
	observeRoutingHeaders bool
	observeNAT            bool
	localOnly             bool
}

type emitFunc func(string, map[string]any)

func (emit emitFunc) Emit(name string, data map[string]any) { emit(name, data) }

func (s *Service) start(scenarioID string, test *activeTest, suite *activeSuite, onStart func()) error {
	label := s.runner.DescribeScenarioLabel(scenarioID)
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
	s.newLogRun(scenarioID, label, test, suite)
	runCtx := s.ctx
	if suite != nil {
		runCtx = suite.ctx
	}
	if test != nil && test.observeEarlyMedia {
		runCtx = ports.WithEarlyMediaChecks(runCtx)
	}
	if test != nil && test.markLinks {
		runCtx = ports.WithLinkMarkers(runCtx)
	}
	if test != nil && test.observeConnectedAudio {
		runCtx = ports.WithConnectedAudioChecks(runCtx)
	}
	if test != nil && test.observeResumeAudio {
		runCtx = ports.WithResumeAudioChecks(runCtx)
	}
	if test != nil && test.observeTransfers {
		runCtx = ports.WithTransferChecks(runCtx)
	}
	if test != nil && test.observeRingGroups {
		runCtx = ports.WithRingGroupChecks(runCtx)
	}
	if test != nil && test.observePRACK {
		runCtx = ports.WithPRACKChecks(runCtx)
	}
	if test != nil && test.observeSessionTimer {
		runCtx = ports.WithSessionTimerChecks(runCtx)
	}
	if test != nil && test.observeRoutingHeaders {
		runCtx = ports.WithRoutingHeaderChecks(runCtx)
	}
	if test != nil && test.observeNAT {
		runCtx = ports.WithNATChecks(runCtx)
	}
	if test != nil && test.localOnly {
		runCtx = ports.WithLocalOnly(runCtx)
	}
	s.mu.Unlock()

	var err error
	if onStart != nil {
		onStart()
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
		run, sink := s.logRun, s.logSink
		s.logRun = nil
		s.finishLogRun(run, sink, "failed", err.Error(), 0, nil)
		s.test = nil
		s.finishRunLocked()
		if test != nil && test.stopped {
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
	if _, ok := data["sequence"]; !ok {
		data["sequence"] = s.logSequence.Add(1)
	}
	logRun, logSink := s.logRun, s.logSink
	if logRun != nil && logSink != nil {
		data["logRunId"] = logRun.ID
		if entry, ok := runlog.FromPayload(logRun.ID, name, data); ok {
			logRun.EventCount++
			logSink.Append(entry)
		}
	}
	sink := s.emitter
	test := s.test
	if name == ports.EventPoolLoad {
		if test == nil || test.runID == "" {
			s.mu.Unlock()
			return
		}
		data["runId"] = test.runID
	}
	if name == EventStarted {
		if test != nil {
			test.revision, _ = data["scenarioRevision"].(string)
		}
		delete(data, "scenarioRevision")
	}
	if test != nil && (name == EventActionLog || name == EventRTPQuality || name == ports.EventEarlyMedia) {
		test.tracker.Observe(data)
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
	result := test.tracker.Finish(state, reason, test.gates)
	outcome := testhistory.Outcome{Result: result}
	if s.history != nil && test.runID != "" {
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
	if s.drained != nil {
		close(s.drained)
		s.drained = nil
	}
}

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
			stop.err = errors.New("no running scenario")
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

func (s *Service) IsRunning() bool {
	s.mu.Lock()
	runningSuite := s.suite != nil
	s.mu.Unlock()
	if runningSuite {
		return true
	}
	return s.runner.IsRunning()
}
