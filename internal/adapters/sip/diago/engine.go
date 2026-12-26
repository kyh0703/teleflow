package diago

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/emiago/sipgo/sip"
	"teleflow/internal/adapters/sip/diago/txpool"
	"teleflow/internal/app/registerprofile"
	"teleflow/internal/config"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/pkg/eventhandler"
)

// Engine는 시나리오 실행 엔진
type Engine struct {
	ctx          context.Context
	repo         ports.ScenarioRepository
	emitter      EventEmitter
	im           *InstanceManager
	executor     *Executor
	phones       map[string]*phoneLine
	phoneAudio   phoneAudioRegistry
	mu           sync.Mutex
	running      bool
	scenarioID   string
	scenarioName string
	instanceLogs map[string]instanceLog
	pools        map[string]activePool
	cancelFunc   context.CancelFunc
	runDone      chan struct{}
	terminal     scenarioTerminalState
	wg           sync.WaitGroup
	logSequence  atomic.Uint64

	scenarioCleanup         atomic.Bool
	routingHeaderChecks     atomic.Bool
	natChecks               atomic.Bool
	registerProfileResolver func(ctx context.Context, workspaceID, profileID, revision string, dns []string) (domain.RegisterOverlay, error)
}

type scenarioTerminalState string

const (
	terminalStateRunning scenarioTerminalState = "running"
	terminalStateStopped scenarioTerminalState = "stopped"
	terminalStateFailed  scenarioTerminalState = "failed"
)

const instancePhaseRegister = "register"

var startPoolRegisterWorkers = 16
var startPoolQualifyWorkers = 16

type registrationLoop struct {
	instanceID string
	errCh      <-chan error
}

type poolRegistrationStartTx struct {
	im         *InstanceManager
	instanceID string
	dn         string
	mu         *sync.Mutex
	registered *[]registerTransactionEntry
	results    *registrationBatcher
	failures   *atomic.Int64
}

func (t *poolRegistrationStartTx) Run(ctx context.Context) error {
	tx, outcome, err := t.im.startPoolRegistrationTx(ctx, t.instanceID, t.dn)
	if outcome != nil {
		if !outcome.registered {
			t.failures.Add(1)
		}
		if t.results != nil {
			t.results.record(*outcome)
		}
	}
	if err != nil {
		return fmt.Errorf("register failed for DN %s: %w", t.dn, err)
	}
	if tx == nil {
		return nil
	}

	t.mu.Lock()
	*t.registered = append(*t.registered, registerTransactionEntry{dn: t.dn, tx: tx})
	t.mu.Unlock()
	return nil
}

func (t *poolRegistrationStartTx) Close() error {
	return nil
}

type registerQualifyTx struct {
	dn string
	tx registerTransaction
}

func (t registerQualifyTx) Run(ctx context.Context) error {
	if t.tx == nil {
		return nil
	}
	if err := t.tx.Qualify(ctx); err != nil {
		return fmt.Errorf("qualify failed for DN %s: %w", t.dn, err)
	}
	return nil
}

func (t registerQualifyTx) Close() error {
	return nil
}

type poolCallTx struct {
	engine                *Engine
	instanceID            string
	node                  *GraphNode
	poolLabel             string
	identityLabel         string
	sourceIdentity        string
	callNumber            int
	maxCalls              int
	load                  *poolLoadMeter
	continueOnCallFailure bool
	dispatch              *dispatchCall
}

func (t *poolCallTx) Run(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		if t.dispatch != nil {
			return t.dispatch.finish(ctx, err)
		}
		return err
	}
	t.load.begin()
	var outcome error
	ex := t.engine.executor
	callID := callIDOrDefault(t.node)
	var sipID string
	defer func() {
		t.load.endCall(sipID, outcome)
		ex.sessions.clearOutboundInvite(t.instanceID, callID)
	}()
	callCtx, cancel := context.WithValue(ctx, poolCallKey{}, &sipID), func() {}
	if t.dispatch != nil {
		callCtx = context.WithValue(callCtx, dispatchKey{}, t.dispatch)
	}
	if t.continueOnCallFailure || t.dispatch != nil {
		callCtx, cancel = context.WithCancel(callCtx)
	}
	defer cancel()
	if t.sourceIdentity == "" {
		t.engine.emitActionLog(t.node.ID, t.instanceID, fmt.Sprintf("%s call %d/%d", t.poolLabel, t.callNumber, t.maxCalls), "info")
	} else {
		t.engine.emitActionLog(t.node.ID, t.instanceID, fmt.Sprintf("%s call %d/%d using %s %s", t.poolLabel, t.callNumber, t.maxCalls, t.identityLabel, t.sourceIdentity), "info")
	}
	outcome = ex.ExecuteChain(callCtx, t.instanceID, t.node)
	if outcome == nil {
		outcome = t.engine.waitForPoolCallSlotReleased(callCtx, t.instanceID, callID)
		if result := ex.sessions.outboundInvite(t.instanceID, callID); outcome == nil && result != nil {
			select {
			case <-result.done:
				outcome = result.err
			case <-callCtx.Done():
				outcome = callCtx.Err()
			}
		}
	}
	if t.dispatch != nil {
		if outcome != nil {
			cancel()
		}
		outcome = t.dispatch.finish(ctx, outcome)
	}
	if outcome == nil || !t.continueOnCallFailure && t.dispatch == nil {
		return outcome
	}
	cancel()
	if err := ex.cleanupFailedPoolCall(ctx, t.instanceID, callID); err != nil {
		return errors.Join(outcome, err)
	}
	if !t.continueOnCallFailure {
		return outcome
	}
	return ctx.Err()
}

func (ex *Executor) cleanupFailedPoolCall(ctx context.Context, instanceID, callID string) error {
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if result := ex.sessions.outboundInvite(instanceID, callID); result != nil {
		select {
		case <-result.done:
		case <-cleanupCtx.Done():
			return fmt.Errorf("INVITE did not settle while cleaning up pool call %s: %w", callID, cleanupCtx.Err())
		}
	}
	if dialog, exists := ex.sessions.GetDialog(instanceID, callID); exists {
		hangupErr := dialog.Hangup(cleanupCtx)
		closeErr := dialog.Close()
		ex.sessions.DeleteDialog(instanceID, callID)
		if err := errors.Join(hangupErr, closeErr); err != nil {
			ex.engine.emitActionLog("", instanceID, fmt.Sprintf("Pool call %s cleanup: %v", callID, err), "warn")
		}
	}
	return nil
}

func (t *poolCallTx) Close() error {
	if t.dispatch != nil {
		t.dispatch.release(time.Now())
	}
	return nil
}

func (e *Engine) SetRegisterProfileResolver(resolve func(ctx context.Context, workspaceID, profileID, revision string, dns []string) (domain.RegisterOverlay, error)) {
	e.mu.Lock()
	e.registerProfileResolver = resolve
	e.mu.Unlock()
}

// NewEngine는 새로운 Engine을 생성한다
func NewEngine(repo ports.ScenarioRepository) *Engine {
	e := &Engine{
		repo:    repo,
		emitter: nil, // SetContext에서 자동 설정
		im:      NewInstanceManager(),
	}
	e.im.ringGroupSends = &ringGroupSends{nextSequence: e.nextActionLogSequence}
	e.im.prackSends = &sipSendTrace{nextSequence: e.nextActionLogSequence, sendKey: prackSendKey}
	e.im.sessionSends = &sipSendTrace{nextSequence: e.nextActionLogSequence, sendKey: sessionTimerSendKey}
	e.im.SetSIPTraceHandler(e.emitTracedSIPMessage)
	e.im.registrarEvent = e.registrationEmitter("scenario:registrar")
	e.im.monitorEvent = e.registrationEmitter("scenario:pbx-monitor")
	e.im.SetCleanupErrorHandler(func(instanceID, message string) {
		e.emitActionLog("", instanceID, message, "error")
	})
	return e
}

func (e *Engine) registrationEmitter(name string) func(map[string]any) {
	return func(data map[string]any) {
		if e.emitter == nil {
			return
		}
		e.mu.Lock()
		data["scenarioId"] = e.scenarioID
		e.mu.Unlock()
		e.emitter.Emit(name, data)
	}
}

// SetContext stores the runtime context used by long-running engine resources.
func (e *Engine) SetContext(ctx context.Context) {
	e.ctx = ctx
	e.routingHeaderChecks.Store(ctx != nil && ports.RoutingHeaderChecks(ctx))
	e.natChecks.Store(ctx != nil && ports.NATChecks(ctx))
	e.im.SetContext(ctx)
}

// SetEventEmitter는 테스트 등에서 커스텀 EventEmitter를 주입할 수 있도록 한다
func (e *Engine) SetEventEmitter(emitter EventEmitter) {
	e.emitter = emitter
}

func (e *Engine) SetLoggerFactory(fn func(context.Context, string) *slog.Logger) {
	e.im.SetLoggerFactory(loggerFactory(fn))
}

func preferLogLabel(primary, fallback string) string {
	trimmedPrimary := strings.TrimSpace(primary)
	if trimmedPrimary != "" {
		return trimmedPrimary
	}

	return strings.TrimSpace(fallback)
}

func (e *Engine) DescribeScenarioLabel(ctx context.Context, scenarioID string) string {
	fallback := strings.TrimSpace(scenarioID)
	if fallback == "" || e.repo == nil || ctx != nil && ports.PhoneLines(ctx) != nil {
		return fallback
	}

	scn, err := e.repo.LoadScenario(ctx, scenarioID)
	if err != nil {
		return fallback
	}

	return preferLogLabel(scn.Name, fallback)
}

func registerFailureLimit(config SipInstanceConfig) int64 {
	return int64(max(config.RegisterFailureLimit, 1))
}

func (e *Engine) startInstanceRegistrations(ctx context.Context, instanceID string, chain *InstanceChain, failures *atomic.Int64) ([]registrationLoop, error) {
	keepAlive := len(chain.StartNodes) > 0 || ports.PhoneLines(ctx) != nil
	if chain.Pool != nil {
		return e.startPoolRegistrations(ctx, instanceID, chain, keepAlive, failures)
	}

	return e.startStandardRegistration(ctx, instanceID, chain, keepAlive)
}

func (e *Engine) startStandardRegistration(ctx context.Context, instanceID string, chain *InstanceChain, keepAlive bool) ([]registrationLoop, error) {
	e.emitActionLog("", instanceID, fmt.Sprintf("Registering DN %s", chain.Config.DN), "info")

	regErrCh, outcomes, err := e.im.startRegistration(ctx, instanceID, keepAlive)
	if err != nil {
		failed := 0
		if !registrationCanceled(ctx, err) {
			failed = 1
		}
		e.emitRegistration(instanceID, 1, 0, failed, true, outcomes)
		return nil, fmt.Errorf("instance %s register failed: %w", instanceID, err)
	}
	e.emitRegistration(instanceID, 1, 1, 0, true, outcomes)

	e.emitActionLog("", instanceID, registeredMessage(chain.Config.DN, outcomes), "info")
	if regErrCh == nil {
		return nil, nil
	}

	return []registrationLoop{{instanceID: instanceID, errCh: regErrCh}}, nil
}

func (e *Engine) startPoolRegistrations(ctx context.Context, instanceID string, chain *InstanceChain, keepAlive bool, failures *atomic.Int64) ([]registrationLoop, error) {
	if chain.Pool.Kind == "trunkPool" {
		return nil, nil
	}
	poolDNs, err := expandDNRange(chain.Pool.StartDN, chain.Pool.EndDN)
	if err != nil {
		return nil, fmt.Errorf("instance %s pool range failed: %w", instanceID, err)
	}

	e.emitActionLog("", instanceID, fmt.Sprintf("Registering Start Pool DNs %s-%s", chain.Pool.StartDN, chain.Pool.EndDN), "info")

	var results *registrationBatcher
	if e.emitter != nil {
		results = newRegistrationBatcher(func(registered, failed int, done bool, outcomes []registrationOutcome) {
			e.emitRegistration(instanceID, len(poolDNs), registered, failed, done, outcomes)
		})
	}
	var registeredMu sync.Mutex
	registeredTxs := make([]registerTransactionEntry, 0, len(poolDNs))
	registerTxs := make([]txpool.Tx, 0, len(poolDNs))
	for _, dn := range poolDNs {
		registerTxs = append(registerTxs, &poolRegistrationStartTx{
			im:         e.im,
			instanceID: instanceID,
			dn:         dn,
			mu:         &registeredMu,
			registered: &registeredTxs,
			results:    results,
			failures:   failures,
		})
	}

	registerPool := txpool.RegisterTxPool{
		Workers:      startPoolRegisterWorkers,
		FailureLimit: int(registerFailureLimit(chain.Config) - failures.Load()),
	}
	err = registerPool.Register(ctx, registerTxs)
	if results != nil {
		results.finish()
	}
	if err != nil {
		return nil, fmt.Errorf("instance %s register failed: %w", instanceID, err)
	}

	e.emitActionLog("", instanceID, fmt.Sprintf("Registered %d Start Pool DNs", len(poolDNs)), "info")
	if !keepAlive || len(registeredTxs) == 0 {
		return nil, nil
	}

	qualifyTxs := make([]txpool.Tx, 0, len(registeredTxs))
	for _, entry := range registeredTxs {
		qualifyTxs = append(qualifyTxs, registerQualifyTx{dn: entry.dn, tx: entry.tx})
	}

	qualifyPool := txpool.RegisterTxPool{Workers: startPoolQualifyWorkers}
	errCh := qualifyPool.KeepAlive(ctx, registerKeepAliveInterval(chain.Config), qualifyTxs)
	return []registrationLoop{{instanceID: instanceID, errCh: errCh}}, nil
}

func registerKeepAliveInterval(config SipInstanceConfig) time.Duration {
	interval := time.Duration(config.RegisterIntervalSeconds) * time.Second
	if interval <= 0 {
		return 300 * time.Second
	}
	return interval
}

func (e *Engine) executionGraph(ctx context.Context, scenarioID string, lines map[string]SipInstanceConfig) (*ExecutionGraph, string, string, error) {
	if lines != nil {
		if ports.RegisterApprovalFromContext(ctx) != nil {
			return nil, "", "", registerprofile.ErrInvalid
		}
		if len(lines) == 0 {
			return nil, "", "", errors.New("phone requires at least one line")
		}
		graph := &ExecutionGraph{Instances: make(map[string]*InstanceChain, len(lines))}
		for id, config := range lines {
			config.ID = id
			graph.Instances[id] = &InstanceChain{Config: config}
		}
		return graph, `{"nodes":[],"edges":[]}`, scenarioID, nil
	}
	scn, err := e.repo.LoadScenario(ctx, scenarioID)
	if err != nil {
		return nil, "", "", err
	}
	if err := checkRegisterApprovalFlow(ctx, scn.FlowData); err != nil {
		return nil, "", "", err
	}
	flowData, err := compiler.FilterRunnableFlowData(scn.FlowData)
	if err != nil {
		return nil, "", "", err
	}
	graph, err := compiler.ParseScenario(flowData)
	return graph, flowData, preferLogLabel(scn.Name, scenarioID), err
}

func (e *Engine) StartScenario(scenarioID string) error {
	e.mu.Lock()
	if e.running {
		e.mu.Unlock()
		return errors.New("scenario already running")
	}
	parentCtx := e.ctx
	if parentCtx == nil {
		parentCtx = context.Background()
	}
	execCtx, cancel := context.WithCancel(parentCtx)
	e.running = true
	e.scenarioCleanup.Store(false)
	e.cancelFunc = cancel
	e.runDone = make(chan struct{})
	e.terminal = terminalStateRunning
	e.mu.Unlock()

	lines := ports.PhoneLines(execCtx)
	graph, flowData, name, err := e.executionGraph(execCtx, scenarioID, lines)
	if err != nil {
		e.cleanupOnError()
		return err
	}

	if ports.LocalOnly(parentCtx) {
		if err := graph.ValidateLocalOnly(); err != nil {
			e.cleanupOnError()
			return fmt.Errorf("starter checks require local-only scenarios; use a regular suite for external endpoints: %w", err)
		}
	}

	if config.ProductionWorkspace() {
		for _, chain := range graph.Instances {
			if chain.Pool != nil {
				e.cleanupOnError()
				return errors.New("load tests are blocked in production workspaces")
			}
		}
	}

	if err := e.applyRegisterProfiles(execCtx, graph); err != nil {
		e.cleanupOnError()
		return err
	}

	if err := e.im.CreateInstances(graph); err != nil {
		e.cleanupOnError()
		return err
	}

	e.mu.Lock()
	e.scenarioID = scenarioID
	e.scenarioName = name
	e.instanceLogs = buildInstanceLogs(graph)
	e.mu.Unlock()

	if err := e.im.startServing(execCtx, context.WithoutCancel(execCtx)); err != nil {
		e.cleanupOnError()
		return err
	}

	registerLoops := make([]registrationLoop, 0, len(graph.Instances))
	hasRegistrations := false
	var registerFailures atomic.Int64
	var registerErr error

	for _, receiversFirst := range [...]bool{true, false} {
		for instanceID, chain := range graph.Instances {
			receiver := chain.Pool != nil && (chain.Pool.ManagedReceiver || chain.Pool.PoolRole == domain.PoolRoleUAS)
			if !chain.Config.Register || receiver != receiversFirst {
				continue
			}
			failed := registerFailures.Load()
			if failed >= registerFailureLimit(chain.Config) || registerErr != nil && execCtx.Err() != nil {
				continue
			}

			hasRegistrations = true
			e.emitInstanceState(instanceID, instancePhaseRegister, NodeStatePending, NodeStateRunning)

			instanceRegisterLoops, err := e.startInstanceRegistrations(execCtx, instanceID, chain, &registerFailures)
			if err != nil {
				e.emitInstanceState(instanceID, instancePhaseRegister, NodeStateRunning, NodeStateFailed)
				if lines != nil && execCtx.Err() == nil {
					e.emitPhoneState(instanceID, "error", "", "", err)
				}
				if registerErr == nil {
					registerErr = err
				}
				if execCtx.Err() == nil {
					registerFailures.CompareAndSwap(failed, failed+1)
				}
				continue
			}
			e.emitInstanceState(instanceID, instancePhaseRegister, NodeStateRunning, NodeStateCompleted)
			registerLoops = append(registerLoops, instanceRegisterLoops...)
		}
	}

	if registerErr != nil {
		e.cleanupOnError()
		if more := registerFailures.Load() - 1; more > 0 {
			return fmt.Errorf("%w (+%d more)", registerErr, more)
		}
		return registerErr
	}

	if err := execCtx.Err(); err != nil {
		e.cleanupOnError()
		return err
	}

	e.emitScenarioStarted(scenarioID, flowData)
	ex := NewExecutor(e, e.im)
	if e.emitter != nil && (lines != nil || ports.LiveRTP(execCtx)) {
		ex.liveRTPStop = execCtx.Done()
	}
	e.mu.Lock()
	e.executor = ex
	e.mu.Unlock()
	if lines != nil {
		e.startPhoneLines(execCtx, ex, graph)
	}

	errCh := make(chan error, len(graph.Instances)+len(registerLoops))
	hasStartNodes := false

	for instanceID, chain := range graph.Instances {
		if len(chain.StartNodes) == 0 || chain.Pool != nil && chain.Pool.ManagedReceiver {
			continue
		}

		hasStartNodes = true
		e.wg.Add(1)
		go func(id string, ch *InstanceChain) {
			defer e.wg.Done()
			var err error
			if ch.Config.WSPeerDN != "" {
				err = e.executeWSHandset(execCtx, id, ch.StartNodes[0])
			} else if ch.Pool != nil {
				err = e.executeStartPool(execCtx, id, ch)
			} else {
				for _, startNode := range ch.StartNodes {
					if err = e.executor.ExecuteChain(execCtx, id, startNode); err != nil {
						break
					}
				}
			}
			if err != nil {
				e.markTerminalState(terminalStateFailed)
				errCh <- fmt.Errorf("instance %s: %w", id, err)
				cancel()
				return
			}
		}(instanceID, chain)
	}

	for _, regLoop := range registerLoops {
		if lines != nil {
			e.wg.Add(1)
		}
		go func(instanceID string, regErrCh <-chan error) {
			if lines != nil {
				defer e.wg.Done()
			}
			for err := range regErrCh {
				if err == nil {
					continue
				}
				e.emitInstanceState(instanceID, instancePhaseRegister, NodeStateCompleted, NodeStateFailed)
				e.markTerminalState(terminalStateFailed)
				errCh <- fmt.Errorf("instance %s register loop: %w", instanceID, err)
				cancel()
				if lines != nil {
					<-e.phones[instanceID].done
					e.emitPhoneState(instanceID, "error", "", "", err)
				}
				return
			}
		}(regLoop.instanceID, regLoop.errCh)
	}

	go func() {
		var finalErr error

		switch {
		case lines != nil:
			<-execCtx.Done()
			e.markTerminalState(terminalStateStopped)
			e.wg.Wait()
		case hasStartNodes:
			e.wg.Wait()
		case hasRegistrations:
			<-execCtx.Done()
			e.markTerminalState(terminalStateStopped)
		}

		e.cleanup()
		cancel()
		ex.liveRTPWG.Wait()

		e.mu.Lock()
		currentScenarioID := e.scenarioID
		terminalState := e.terminal
		runDone := e.runDone
		e.running = false
		e.scenarioID = ""
		e.scenarioName = ""
		e.instanceLogs = nil
		e.cancelFunc = nil
		e.runDone = nil
		e.terminal = ""
		e.mu.Unlock()

		select {
		case err := <-errCh:
			finalErr = err
		default:
		}

		switch terminalState {
		case terminalStateFailed:
			if finalErr != nil {
				e.emitScenarioFailed(finalErr.Error())
			} else {
				e.emitScenarioFailed("scenario failed")
			}
		case terminalStateStopped:
			e.emitScenarioStopped()
		default:
			e.emitScenarioCompleted(currentScenarioID)
		}

		if runDone != nil {
			close(runDone)
		}
	}()

	return nil
}

type poolCallKey struct{}

type poolController interface {
	SetLoad(int, int) error
	Control(string, int) error
}

type activePool struct {
	meter   *poolLoadMeter
	control poolController
}

func (e *Engine) poolControl(poolID string) poolController {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.terminal == terminalStateStopped || e.terminal == terminalStateFailed {
		return nil
	}
	return e.pools[poolID].control
}

func (e *Engine) PoolLoadSetter(poolID string) ports.PoolLoadSetter {
	if control := e.poolControl(poolID); control != nil {
		return control.SetLoad
	}
	return nil
}

func (e *Engine) PoolController(poolID string) ports.PoolController {
	if control := e.poolControl(poolID); control != nil {
		return control.Control
	}
	return nil
}

func (e *Engine) executeStartPool(ctx context.Context, instanceID string, chain *InstanceChain) error {
	if chain == nil || chain.Pool == nil {
		return nil
	}
	if len(chain.StartNodes) == 0 {
		return nil
	}

	identities, err := expandPoolIdentities(chain.Pool)
	if err != nil {
		return err
	}
	if len(identities) == 0 {
		return fmt.Errorf("start pool has no identities")
	}

	if chain.Pool.PoolRole == domain.PoolRoleUAS {
		return e.serveReceiverPool(ctx, instanceID, chain, identities)
	}

	var dispatch *poolDispatch
	config := chain.Pool.Dispatch
	if chain.Pool.PoolRole == domain.PoolRoleUAC && config == nil {
		config = &domain.PoolDispatch{Mode: "external"}
	}
	if config != nil {
		var peers []string
		if config.Peer != nil {
			peers, err = expandPoolIdentities(config.Peer.Pool)
			if err != nil {
				return err
			}
		}
		dispatch = newPoolDispatch(config, identities, peers)
		if config.Peer != nil {
			instance, err := e.im.GetInstance(config.Peer.Config.ID)
			if err != nil {
				return err
			}
			receiveCtx, stop := context.WithCancel(ctx)
			var receivers sync.WaitGroup
			receivers.Go(func() { dispatch.receive(receiveCtx, e.executor, instance, &receivers) })
			defer func() {
				stop()
				receivers.Wait()
			}()
		}
	}

	cps := max(chain.Pool.CPS, 1)
	maxCalls := max(chain.Pool.MaxCalls, 1)
	concurrency := min(maxCalls, max(chain.Pool.ConcurrencyCalls, 1))
	capacity := max(chain.Pool.MaxConcurrency, concurrency)
	initial := ports.PoolLoadSample{
		PoolID: instanceID, Planned: maxCalls, NotStarted: maxCalls, Paused: chain.Pool.StartPaused,
		MaxTotal: chain.Pool.TotalLimit(), LoadMeasured: true,
		TargetCPS: cps, TargetConcurrency: concurrency,
		MaxCPS: max(cps, int(time.Second/time.Millisecond)), MaxConcurrency: min(maxCalls, capacity),
	}

	poolLabel := "Phone Pool"
	identityLabel := "DN"
	if chain.Pool.Kind == "trunkPool" {
		poolLabel = "Trunk Pool"
	} else if chain.Pool.Kind == "" {
		poolLabel = "Start Pool"
	}
	e.emitActionLog("", instanceID, fmt.Sprintf("%s running: cps=%d maxCall=%d concurrencyCall=%d", poolLabel, cps, maxCalls, concurrency), "info")
	load := newPoolLoadMeter(initial, time.Now())
	if instance, err := e.im.GetInstance(instanceID); err == nil {
		load.startResources(instance.traffic)
	} else {
		load.startResources(nil)
	}
	control := txpool.NewLoadControl(initial.MaxCPS, capacity, func(cps, concurrency int) {
		load.setTarget(cps, concurrency)
		e.emitActionLog("", instanceID, fmt.Sprintf("%s load changed: cps=%d concurrencyCall=%d", poolLabel, cps, concurrency), "info")
	})
	finish := e.publishPool(initial, load, control)
	defer finish()

	callPool := txpool.CallTxPool{
		StartPaused: chain.Pool.StartPaused,
		CPS:         cps, Max: maxCalls, Workers: concurrency, Control: control,
		Plan: chain.Pool.LoadPlan, MaxTotal: initial.MaxTotal, ValidateTotal: chain.ValidateTotal,
		Sample: load.thresholdSample,
		OnState: func(state txpool.LoadState) {
			maxCalls = state.Planned
			load.applyState(state, capacity)
		},
	}
	var reserved *dispatchCall
	if dispatch != nil {
		callPool.Reserve = func(index int, now time.Time) time.Duration {
			var wait time.Duration
			reserved, wait = dispatch.reserve(index, now)
			return wait
		}
	}
	if err := callPool.Run(ctx, func(callIndex int) (txpool.Tx, error) {
		sourceIdentity := identities[callIndex%len(identities)]
		if reserved != nil {
			sourceIdentity = reserved.from
		}
		var values map[string]string
		if chain.Pool.Values != nil {
			values = chain.Pool.Values.Row(callIndex)
			if chain.Pool.Kind == "trunkPool" && len(domain.PlaceholderNames(chain.Config.ANI)) != 0 {
				sourceIdentity = domain.ExpandPlaceholders(chain.Config.ANI, values)
			}
		}
		startNode := clonePoolChain(chain.StartNodes[callIndex%len(chain.StartNodes)], chain.Pool.Kind, sourceIdentity, fmt.Sprintf("%s-call-%d", instanceID, callIndex+1))
		if values != nil {
			applyPoolValues(startNode, values)
		}
		if reserved != nil && reserved.target != "" {
			startNode.Number = reserved.target
		}
		return &poolCallTx{
			dispatch:              reserved,
			engine:                e,
			instanceID:            instanceID,
			node:                  startNode,
			poolLabel:             poolLabel,
			identityLabel:         identityLabel,
			sourceIdentity:        sourceIdentity,
			callNumber:            callIndex + 1,
			maxCalls:              maxCalls,
			load:                  load,
			continueOnCallFailure: chain.Pool.ContinueOnCallFailure,
		}, nil
	}); err != nil {
		return err
	}

	e.emitActionLog("", instanceID, fmt.Sprintf("%s completed: attempted=%d", poolLabel, load.snapshot().Started), "info")
	return nil
}

func expandPoolIdentities(pool *StartPoolConfig) ([]string, error) {
	if pool == nil {
		return nil, nil
	}
	if pool.Kind == "trunkPool" {
		return []string{""}, nil
	}
	return expandDNRange(pool.StartDN, pool.EndDN)
}

func (e *Engine) waitForPoolCallSlotReleased(ctx context.Context, instanceID string, callID string) error {
	if e.executor == nil || e.executor.sessions == nil {
		return nil
	}
	if _, exists := e.executor.sessions.GetDialog(instanceID, callID); !exists {
		return nil
	}

	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			if _, exists := e.executor.sessions.GetDialog(instanceID, callID); !exists {
				return nil
			}
		}
	}
}

func clonePoolChain(node *GraphNode, poolKindOrSourceIdentity string, sourceIdentityOrCallID string, callIDParts ...string) *GraphNode {
	sourceIdentity := poolKindOrSourceIdentity
	callID := sourceIdentityOrCallID
	if len(callIDParts) > 0 {
		sourceIdentity = sourceIdentityOrCallID
		callID = callIDParts[0]
	}
	visited := make(map[*GraphNode]*GraphNode)
	var clone func(*GraphNode) *GraphNode
	clone = func(current *GraphNode) *GraphNode {
		if current == nil {
			return nil
		}
		if existing := visited[current]; existing != nil {
			return existing
		}

		copied := *current
		copied.CallID = callID
		if current.Data != nil {
			copied.Data = make(map[string]interface{}, len(current.Data)+1)
			for key, value := range current.Data {
				copied.Data[key] = value
			}
		} else {
			copied.Data = make(map[string]interface{}, 1)
		}
		if sourceIdentity != "" {
			copied.Data["sourceDn"] = sourceIdentity
		}
		visited[current] = &copied
		copied.SuccessNext = clone(current.SuccessNext)
		copied.FailureNext = clone(current.FailureNext)
		return &copied
	}

	return clone(node)
}

func applyPoolValues(node *GraphNode, values map[string]string) {
	visited := make(map[*GraphNode]bool)
	for pending := []*GraphNode{node}; len(pending) != 0; {
		current := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		if current == nil || visited[current] {
			continue
		}
		visited[current] = true
		current.SIPHeaders = domain.ExpandSIPHeaders(current.SIPHeaders, values)
		for _, field := range []*string{&current.Number, &current.Digits, &current.ExpectedDigit, &current.IncomingNumber, &current.CalledNumber} {
			*field = domain.ExpandPlaceholders(*field, values)
		}
		pending = append(pending, current.SuccessNext, current.FailureNext)
	}
}

// StopScenario는 실행 중인 시나리오를 중지한다
func (e *Engine) StopScenario() error {
	e.mu.Lock()
	if !e.running {
		e.mu.Unlock()
		return errors.New("no running scenario")
	}
	cancelFunc := e.cancelFunc
	runDone := e.runDone
	e.terminal = terminalStateStopped
	e.mu.Unlock()

	if cancelFunc != nil {
		cancelFunc()
	}

	select {
	case <-runDone:
	case <-time.After(10 * time.Second):
		e.emitActionLog("", "", "StopScenario timeout - forced shutdown", "warn")
	}

	return nil
}

// cleanupOnError는 에러 발생 시 리소스를 정리한다
func (e *Engine) cleanupOnError() {
	e.cancelFunc()
	e.im.Cleanup()
	e.mu.Lock()
	e.running = false
	e.scenarioID = ""
	e.scenarioName = ""
	e.instanceLogs = nil
	e.cancelFunc = nil
	close(e.runDone)
	e.runDone = nil
	e.terminal = ""
	e.mu.Unlock()
}

// cleanup은 시나리오 실행 종료 후 모든 리소스를 정리한다
func (e *Engine) cleanup() {
	e.scenarioCleanup.Store(true)
	e.emitActionLog("", "", "Starting cleanup", "info")

	if e.executor != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		e.executor.sessions.HangupAll(ctx)
		cancel()
		e.executor.sessions.CloseAll()
	}

	e.im.Cleanup()
	e.emitActionLog("", "", "Cleanup completed", "info")

	e.mu.Lock()
	e.executor = nil
	e.phones = nil
	e.mu.Unlock()
}

func (e *Engine) markTerminalState(next scenarioTerminalState) {
	e.mu.Lock()
	defer e.mu.Unlock()

	switch e.terminal {
	case terminalStateStopped, terminalStateFailed:
		return
	case terminalStateRunning:
		e.terminal = next
	}
}

// emitSIPEvent는 SessionStore의 SIP 이벤트 버스를 통해 이벤트를 전달한다
func (e *Engine) emitSIPEvent(instanceID string, eventType eventhandler.SIPEventType, callID string) {
	e.mu.Lock()
	ex := e.executor
	e.mu.Unlock()
	if ex != nil {
		ex.sessions.EmitSIPEvent(instanceID, eventType, callID)
	}
}

func (e *Engine) emitTracedSIPMessage(observed time.Time, instanceID, direction string, msg sip.Message, wire sipTraceWire) {
	message := "SIP trace"
	switch m := msg.(type) {
	case *sip.Request:
		message = fmt.Sprintf("SIP %s %s", direction, m.Method)
	case *sip.Response:
		message = fmt.Sprintf("SIP %s %d %s", direction, m.StatusCode, m.Reason)
	}

	e.emitActionLogAt(observed, "", instanceID, message, "info",
		WithSIPTraceMessage(direction, msg, wire.raw),
		func(data *ActionLogEvent) {
			data.Source = "sip"
			data.scenarioCleanup = e.scenarioCleanup.Load()
			data.SIPMessage.Rewritten = wire.rewritten
			data.SIPMessage.setSocket(wire.socket)
			if e.routingHeaderChecks.Load() && wire.raw != "" && (direction == "sent" || direction == "received") {
				if req, ok := msg.(*sip.Request); ok && req.Method == sip.INVITE && !data.SIPMessage.InDialog {
					if cseq := req.CSeq(); cseq != nil && cseq.MethodName == sip.INVITE {
						data.SIPMessage.routingHeaders = captureRoutingHeaders(wire.raw)
					}
				}
			}
			if e.natChecks.Load() && msg != nil {
				data.SIPMessage.natRegister = captureNATRegister(direction, msg, wire.socket.LocalAddr)
			}
			if direction == "sent" && e.im != nil && msg != nil {
				if req, ok := msg.(*sip.Request); ok && req.IsInvite() && domain.IsWebSocketTransport(req.Transport()) {
					if inst, err := e.im.GetInstance(instanceID); err == nil && inst.registrar != nil {
						data.SIPMessage.To = inst.Config.WSPeerDN
					}
				}
				data.ringGroupSend = e.im.ringGroupSends.stamp(instanceID, msg)
				data.prackSend = e.im.prackSends.stamp(instanceID, msg)
				data.sessionSend = e.im.sessionSends.stamp(instanceID, msg)
			}
		},
	)

	e.emitDisconnectedFromSIPTrace(instanceID, direction, msg)
}

func (e *Engine) emitDisconnectedFromSIPTrace(instanceID, direction string, msg sip.Message) {
	res, ok := msg.(*sip.Response)
	if direction != "sent" || !ok || res.StatusCode < 200 || res.StatusCode >= 300 {
		return
	}
	cseq := res.CSeq()
	if cseq == nil || cseq.MethodName != sip.BYE {
		return
	}

	callID := res.CallID()
	if callID == nil || callID.Value() == "" {
		return
	}

	e.mu.Lock()
	ex := e.executor
	e.mu.Unlock()
	if ex == nil {
		return
	}

	logicalCallID, ok := ex.sessions.GetLogicalCallIDBySIPCallID(instanceID, callID.Value())
	if !ok {
		return
	}

	ex.sessions.emitSIPEventBySIPCallID(callID.Value(), instanceID, eventhandler.SIPEventDisconnected, logicalCallID, 0)
}

// IsRunning은 시나리오가 실행 중인지 확인한다
func (e *Engine) IsRunning() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.running
}

// GetInstanceManager는 InstanceManager를 반환한다
func (e *Engine) GetInstanceManager() *InstanceManager {
	return e.im
}
