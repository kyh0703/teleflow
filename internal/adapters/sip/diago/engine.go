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
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/pkg/eventhandler"
)

// Engine는 시나리오 실행 엔진
type Engine struct {
	ctx            context.Context
	repo           ports.ScenarioRepository
	emitter        EventEmitter
	im             *InstanceManager
	executor       *Executor
	mu             sync.Mutex
	running        bool
	scenarioID     string
	scenarioName   string
	instanceLabels map[string]string
	cancelFunc     context.CancelFunc
	runDone        chan struct{}
	terminal       scenarioTerminalState
	wg             sync.WaitGroup
	logSequence    atomic.Uint64

	scenarioCleanup     atomic.Bool
	routingHeaderChecks atomic.Bool
	natChecks           atomic.Bool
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
}

func (t *poolRegistrationStartTx) Run(ctx context.Context) error {
	tx, err := t.im.StartPoolRegistrationTx(ctx, t.instanceID, t.dn)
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
	engine         *Engine
	instanceID     string
	node           *GraphNode
	poolLabel      string
	identityLabel  string
	sourceIdentity string
	callNumber     int
	maxCalls       int
	load           *poolLoadMeter
}

func (t *poolCallTx) Run(ctx context.Context) (err error) {
	t.load.begin()
	defer func() { t.load.end(err) }()
	if t.sourceIdentity == "" {
		t.engine.emitActionLog(t.node.ID, t.instanceID, fmt.Sprintf("%s call %d/%d", t.poolLabel, t.callNumber, t.maxCalls), "info")
	} else {
		t.engine.emitActionLog(t.node.ID, t.instanceID, fmt.Sprintf("%s call %d/%d using %s %s", t.poolLabel, t.callNumber, t.maxCalls, t.identityLabel, t.sourceIdentity), "info")
	}
	if err := t.engine.executor.ExecuteChain(ctx, t.instanceID, t.node); err != nil {
		return err
	}
	return t.engine.waitForPoolCallSlotReleased(ctx, t.instanceID, callIDOrDefault(t.node))
}

func (t *poolCallTx) Close() error {
	return nil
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
	e.im.SetCleanupErrorHandler(func(instanceID, message string) {
		e.emitActionLog("", instanceID, message, "error")
	})
	return e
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

func buildInstanceLogLabels(graph *ExecutionGraph) map[string]string {
	labels := make(map[string]string, len(graph.Instances))
	for instanceID, chain := range graph.Instances {
		identity := chain.Config.DN
		labels[instanceID] = preferLogLabel(identity, preferLogLabel(chain.Config.Label, instanceID))
	}

	return labels
}

func (e *Engine) DescribeScenarioLabel(scenarioID string) string {
	fallback := strings.TrimSpace(scenarioID)
	if fallback == "" || e.repo == nil {
		return fallback
	}

	scn, err := e.repo.LoadScenario(context.Background(), scenarioID)
	if err != nil {
		return fallback
	}

	return preferLogLabel(scn.Name, fallback)
}

func (e *Engine) startInstanceRegistrations(ctx context.Context, instanceID string, chain *InstanceChain) ([]registrationLoop, error) {
	keepAlive := len(chain.StartNodes) > 0
	if chain.Pool != nil {
		return e.startPoolRegistrations(ctx, instanceID, chain, keepAlive)
	}

	return e.startStandardRegistration(ctx, instanceID, chain, keepAlive)
}

func (e *Engine) startStandardRegistration(ctx context.Context, instanceID string, chain *InstanceChain, keepAlive bool) ([]registrationLoop, error) {
	e.emitActionLog("", instanceID, fmt.Sprintf("Registering DN %s", chain.Config.DN), "info")

	regErrCh, err := e.im.StartRegistration(ctx, instanceID, keepAlive)
	if err != nil {
		return nil, fmt.Errorf("instance %s register failed: %w", instanceID, err)
	}

	e.emitActionLog("", instanceID, fmt.Sprintf("Registered DN %s", chain.Config.DN), "info")
	if regErrCh == nil {
		return nil, nil
	}

	return []registrationLoop{{instanceID: instanceID, errCh: regErrCh}}, nil
}

func (e *Engine) startPoolRegistrations(ctx context.Context, instanceID string, chain *InstanceChain, keepAlive bool) ([]registrationLoop, error) {
	if chain.Pool.Kind == "trunkPool" {
		return nil, nil
	}
	poolDNs, err := expandDNRange(chain.Pool.StartDN, chain.Pool.EndDN)
	if err != nil {
		return nil, fmt.Errorf("instance %s pool range failed: %w", instanceID, err)
	}

	e.emitActionLog("", instanceID, fmt.Sprintf("Registering Start Pool DNs %s-%s", chain.Pool.StartDN, chain.Pool.EndDN), "info")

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
		})
	}

	registerPool := txpool.RegisterTxPool{Workers: startPoolRegisterWorkers}
	if err := registerPool.Register(ctx, registerTxs); err != nil {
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

// StartScenario는 시나리오 실행을 시작한다
func (e *Engine) StartScenario(scenarioID string) error {
	e.mu.Lock()
	if e.running {
		e.mu.Unlock()
		return errors.New("scenario already running")
	}
	e.running = true
	e.scenarioCleanup.Store(false)
	e.mu.Unlock()

	parentCtx := context.Background()
	if e.ctx != nil {
		parentCtx = e.ctx
	}

	scn, err := e.repo.LoadScenario(parentCtx, scenarioID)
	if err != nil {
		e.mu.Lock()
		e.running = false
		e.mu.Unlock()
		return err
	}

	flowData, err := compiler.FilterRunnableFlowData(scn.FlowData)
	if err != nil {
		e.cleanupOnError()
		return err
	}

	graph, err := compiler.ParseScenario(flowData)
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

	if err := e.im.CreateInstances(graph); err != nil {
		e.cleanupOnError()
		return err
	}

	execCtx, cancel := context.WithCancel(parentCtx)

	e.mu.Lock()
	e.scenarioID = scenarioID
	e.scenarioName = preferLogLabel(scn.Name, scenarioID)
	e.instanceLabels = buildInstanceLogLabels(graph)
	e.cancelFunc = cancel
	e.runDone = make(chan struct{})
	e.terminal = terminalStateRunning
	e.mu.Unlock()

	if err := e.im.StartServing(execCtx); err != nil {
		cancel()
		e.cleanupOnError()
		return err
	}

	registerLoops := make([]registrationLoop, 0, len(graph.Instances))
	hasRegistrations := false

	for instanceID, chain := range graph.Instances {
		if !chain.Config.Register {
			continue
		}

		hasRegistrations = true
		e.emitInstanceState(instanceID, instancePhaseRegister, NodeStatePending, NodeStateRunning)

		instanceRegisterLoops, err := e.startInstanceRegistrations(execCtx, instanceID, chain)
		if err != nil {
			e.emitInstanceState(instanceID, instancePhaseRegister, NodeStateRunning, NodeStateFailed)
			cancel()
			e.cleanupOnError()
			return err
		}
		e.emitInstanceState(instanceID, instancePhaseRegister, NodeStateRunning, NodeStateCompleted)
		registerLoops = append(registerLoops, instanceRegisterLoops...)
	}

	e.emitScenarioStarted(scenarioID, flowData)
	e.executor = NewExecutor(e, e.im)

	errCh := make(chan error, len(graph.Instances)+len(registerLoops))
	hasStartNodes := false

	for instanceID, chain := range graph.Instances {
		if len(chain.StartNodes) == 0 {
			continue
		}

		hasStartNodes = true
		e.wg.Add(1)
		go func(id string, ch *InstanceChain) {
			defer e.wg.Done()
			var err error
			if ch.Pool != nil {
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
		go func(instanceID string, regErrCh <-chan error) {
			for err := range regErrCh {
				if err == nil {
					continue
				}
				e.emitInstanceState(instanceID, instancePhaseRegister, NodeStateCompleted, NodeStateFailed)
				e.markTerminalState(terminalStateFailed)
				errCh <- fmt.Errorf("instance %s register loop: %w", instanceID, err)
				cancel()
				return
			}
		}(regLoop.instanceID, regLoop.errCh)
	}

	go func() {
		var finalErr error

		switch {
		case hasStartNodes:
			e.wg.Wait()
		case hasRegistrations:
			<-execCtx.Done()
		}

		// Let cleanup send REGISTER Expires: 0 while the execution-bound SIP transport is
		// still alive. Canceling first tears down the listener/client port before unregister.
		e.cleanup()
		cancel()

		e.mu.Lock()
		currentScenarioID := e.scenarioID
		terminalState := e.terminal
		runDone := e.runDone
		e.running = false
		e.scenarioID = ""
		e.scenarioName = ""
		e.instanceLabels = nil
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

	cps := maxInt(chain.Pool.CPS, 1)
	maxCalls := maxInt(chain.Pool.MaxCalls, 1)
	concurrency := maxInt(chain.Pool.ConcurrencyCalls, 1)

	poolLabel := "Phone Pool"
	identityLabel := "DN"
	if chain.Pool.Kind == "trunkPool" {
		poolLabel = "Trunk Pool"
	} else if chain.Pool.Kind == "" {
		poolLabel = "Start Pool"
	}
	e.emitActionLog("", instanceID, fmt.Sprintf("%s running: cps=%d maxCall=%d concurrencyCall=%d", poolLabel, cps, maxCalls, concurrency), "info")
	load := newPoolLoadMeter(instanceID, cps, time.Now())
	done, flushed := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(flushed)
		load.publish(e.emitter, done)
	}()
	defer func() {
		close(done)
		<-flushed
	}()

	callPool := txpool.CallTxPool{
		CPS:     cps,
		Max:     maxCalls,
		Workers: concurrency,
	}
	if err := callPool.Run(ctx, func(callIndex int) (txpool.Tx, error) {
		sourceIdentity := identities[callIndex%len(identities)]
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
		return &poolCallTx{
			engine:         e,
			instanceID:     instanceID,
			node:           startNode,
			poolLabel:      poolLabel,
			identityLabel:  identityLabel,
			sourceIdentity: sourceIdentity,
			callNumber:     callIndex + 1,
			maxCalls:       maxCalls,
			load:           load,
		}, nil
	}); err != nil {
		return err
	}

	e.emitActionLog("", instanceID, fmt.Sprintf("%s completed: attempted=%d", poolLabel, maxCalls), "info")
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
		for _, field := range []*string{&current.Number, &current.Digits, &current.ExpectedDigit, &current.IncomingNumber, &current.CalledNumber} {
			*field = domain.ExpandPlaceholders(*field, values)
		}
		pending = append(pending, current.SuccessNext, current.FailureNext)
	}
}

func maxInt(value, fallback int) int {
	if value > 0 {
		return value
	}
	return fallback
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
	e.im.Cleanup()
	e.mu.Lock()
	e.running = false
	e.scenarioID = ""
	e.scenarioName = ""
	e.instanceLabels = nil
	e.cancelFunc = nil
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

func (e *Engine) emitTracedSIPMessage(instanceID, direction string, msg sip.Message, rawMessage ...string) {
	localSocket := ""
	if register, ok := msg.(registerSocketTrace); ok {
		msg, localSocket = register.Request, register.localSocket
	}
	message := "SIP trace"
	switch m := msg.(type) {
	case *sip.Request:
		message = fmt.Sprintf("SIP %s %s", direction, m.Method)
	case *sip.Response:
		message = fmt.Sprintf("SIP %s %d %s", direction, m.StatusCode, m.Reason)
	}

	e.emitActionLog("", instanceID, message, "info",
		WithSIPTraceMessage(direction, msg, rawMessage...),
		func(data *ActionLogEvent) {
			data.Source = "sip"
			data.scenarioCleanup = e.scenarioCleanup.Load()
			if e.routingHeaderChecks.Load() && len(rawMessage) != 0 && (direction == "sent" || direction == "received") {
				if req, ok := msg.(*sip.Request); ok && req.Method == sip.INVITE && !data.SIPMessage.InDialog {
					if cseq := req.CSeq(); cseq != nil && cseq.MethodName == sip.INVITE {
						data.SIPMessage.routingHeaders = captureRoutingHeaders(rawMessage[0])
					}
				}
			}
			if e.natChecks.Load() && len(rawMessage) == 0 {
				data.SIPMessage.natRegister = captureNATRegister(direction, msg, localSocket)
			}
			if direction == "sent" && e.im != nil && msg != nil {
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
