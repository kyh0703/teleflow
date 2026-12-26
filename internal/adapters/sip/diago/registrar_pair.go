package diago

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

const (
	primaryRegistrar = iota
	secondaryRegistrar
	registrarProbeInterval = 5 * time.Second
	registrarProbeTimeout  = 2 * time.Second
)

type registrarEndpoint struct {
	host string
	port int
}

type registrarLeg struct {
	registrarEndpoint
	tx                       *managedRegisterTransaction
	status, reason           string
	bound, busy, probeFailed bool
	expires                  time.Duration
	refresh, probe, retry    time.Time
	backoff                  time.Duration
	stopMonitor              func()
}

type registrarPair struct {
	ctx        context.Context
	cancel     context.CancelFunc
	done       chan struct{}
	results    chan registrarResult
	selections chan registrarSelection
	ready      chan error
	emit       func(map[string]any)
	monitor    func(map[string]any)
	config     *SipInstanceConfig
	legs       [2]registrarLeg
	selected   int
	manual     bool
	initial    [2]*registrationOutcome
	routeMu    sync.Mutex
	next       int
	rotate     bool
}

type registrarSelection struct {
	index  int
	result chan error
}

type registrarOperation int

const (
	registerBinding registrarOperation = iota
	probeBinding
	removeBinding
)

type registrarResult struct {
	index   int
	op      registrarOperation
	expires time.Duration
	err     error
}

func (im *InstanceManager) startRegistrarPair(ctx context.Context, inst *ManagedInstance) ([]registrationOutcome, error) {
	pair := &registrarPair{
		config: &inst.Config, emit: im.registrarEvent, monitor: im.monitorEvent, next: -1, selected: -1,
		results: make(chan registrarResult, 2), selections: make(chan registrarSelection),
		ready: make(chan error, 1), done: make(chan struct{}),
	}
	inst.traceFn = im.registrationTraceFallback(inst.Config)
	cfg := inst.Config
	for i := range pair.legs {
		if i == secondaryRegistrar {
			cfg.PBXHost, cfg.PBXPort = cfg.SecondaryHost, strconv.Itoa(cfg.SecondaryPort)
			cfg.RegisterIntervalSeconds = cfg.SecondaryRegisterIntervalSeconds
		}
		recipient, opts, err := buildRegisterRecipient(cfg)
		if err == nil {
			leg := &pair.legs[i]
			leg.registrarEndpoint = registrarEndpoint{host: recipient.Host, port: recipient.Port}
			leg.tx, err = newManagedRegisterTransaction(ctx, inst, recipient, opts)
		}
		if err != nil {
			if i != 0 {
				_ = pair.legs[0].tx.Close()
			}
			return nil, fmt.Errorf("prepare registration for %s: %w", cfg.PBXHost, err)
		}
	}
	pair.ctx, pair.cancel = context.WithCancel(ctx)
	im.mu.Lock()
	inst.registrars = pair
	im.mu.Unlock()
	go pair.run()
	err := <-pair.ready
	outcomes := make([]registrationOutcome, 0, len(pair.initial))
	for _, outcome := range pair.initial {
		if outcome != nil {
			outcomes = append(outcomes, *outcome)
		}
	}
	return outcomes, err
}

func (p *registrarPair) observeInitial(result registrarResult) {
	if result.op != registerBinding || result.err != nil && registrationCanceled(p.ctx, result.err) {
		return
	}
	leg := &p.legs[result.index]
	outcome := newRegistrationOutcome(p.config.DN, leg.tx.origin.Recipient, leg.tx, result.err)
	outcome.expires = int(result.expires / time.Second)
	p.initial[result.index] = &outcome
}

func (e *Engine) SelectPhoneRegistrar(instanceID string, secondary bool) error {
	e.mu.Lock()
	if e.terminal != terminalStateRunning || e.executor == nil {
		e.mu.Unlock()
		return errors.New("scenario is not running")
	}
	inst, err := e.im.GetInstance(instanceID)
	e.mu.Unlock()
	if err != nil {
		return err
	}
	pair := inst.registrars
	if pair == nil {
		return errors.New("line does not use redundant registration")
	}
	selection := registrarSelection{result: make(chan error, 1)}
	if secondary {
		selection.index = secondaryRegistrar
	}
	select {
	case <-pair.ctx.Done():
		return pair.ctx.Err()
	case pair.selections <- selection:
	}
	return <-selection.result
}

func (p *registrarPair) number(number string, dial bool) (string, error) {
	endpoint, err := p.route(dial)
	if err != nil {
		return "", err
	}
	return outboundURI(number, endpoint.host, strconv.Itoa(endpoint.port), p.config.PBXTransport), nil
}

func (p *registrarPair) route(dial bool) (registrarEndpoint, error) {
	p.routeMu.Lock()
	defer p.routeMu.Unlock()
	if p.next < 0 || p.ctx.Err() != nil {
		return registrarEndpoint{}, errors.New("no registered PBX available")
	}
	endpoint := p.legs[p.next].registrarEndpoint
	if dial && p.rotate {
		p.next = 1 - p.next
	}
	return endpoint, nil
}

func (p *registrarPair) run() {
	defer close(p.done)
	p.legs[0].status, p.legs[1].status = "pending", "pending"
	if p.config.RegistrationPolicy == "standby" {
		p.legs[1].status = "standby"
	}
	p.publish(false)
	starting := true
	var initialErr error
	timer := time.NewTimer(0)
	defer timer.Stop()
	for p.ctx.Err() == nil {
		var tick <-chan time.Time
		if next := p.schedule(starting); !next.IsZero() {
			timer.Reset(time.Until(next))
			tick = timer.C
		}
		select {
		case <-p.ctx.Done():
		case <-tick:
		case selection := <-p.selections:
			if p.legs[selection.index].status != "registered" {
				selection.result <- errors.New("selected registrar is not registered")
				continue
			}
			p.selected = selection.index
			p.manual = p.selected == secondaryRegistrar
			p.choose()
			p.publish(true)
			selection.result <- nil
		case result := <-p.results:
			if starting {
				p.observeInitial(result)
			}
			if !p.complete(result) || p.ctx.Err() != nil {
				continue
			}
			if !starting || p.legs[0].status != "pending" {
				p.choose()
			}
			p.publish(false)
			if starting {
				if result.err != nil {
					initialErr = errors.Join(initialErr, result.err)
				}
				if p.legs[0].status != "pending" && p.legs[1].status != "pending" {
					if p.legs[0].status != "registered" && p.legs[1].status != "registered" {
						p.ready <- fmt.Errorf("both registrars failed: %w", initialErr)
						return
					}
					p.ready <- nil
					starting = false
				}
			}
		}
	}
	for p.legs[0].busy || p.legs[1].busy {
		p.complete(<-p.results)
	}
	if starting {
		p.ready <- p.ctx.Err()
	}
}

func (p *registrarPair) choose() {
	if p.config.RegistrationPolicy == "independent" {
		p.selected = primaryRegistrar
		if p.manual {
			p.selected = secondaryRegistrar
		}
		if p.legs[p.selected].status != "registered" {
			p.selected = -1
		}
		return
	}
	primary, secondary := &p.legs[0], &p.legs[1]
	switch {
	case primary.status == "registered" && (!p.manual || secondary.status != "registered"):
		p.selected, p.manual = primaryRegistrar, false
		if p.config.RegistrationPolicy == "standby" {
			secondary.status, secondary.reason, secondary.expires = "standby", "", 0
			secondary.retry = time.Time{}
		}
	case secondary.status == "registered":
		p.selected = secondaryRegistrar
		p.manual = p.manual || p.config.ManualFailback
	default:
		p.selected, p.manual = -1, false
		if secondary.status == "standby" {
			secondary.status, secondary.reason = "pending", ""
			secondary.retry = time.Time{}
		}
	}
}

func (p *registrarPair) publish(resetRotation bool) {
	rotate := p.config.RegistrationPolicy == "active-active" && !p.manual && p.legs[0].status == "registered" && p.legs[1].status == "registered"
	p.routeMu.Lock()
	if resetRotation || !rotate || !p.rotate {
		p.next = p.selected
	}
	p.rotate = rotate
	p.routeMu.Unlock()
	if p.ctx.Err() != nil {
		return
	}
	now := time.Now().UnixMilli()
	for i, role := range [2]string{"primary", "secondary"} {
		leg := &p.legs[i]
		if p.config.MonitorEnabled {
			if leg.status == "registered" && leg.stopMonitor == nil {
				leg.stopMonitor = leg.tx.startMonitor(p.ctx, p.config, role, p.monitor, nil)
			} else if leg.status != "registered" && leg.stopMonitor != nil {
				leg.stopMonitor()
				leg.stopMonitor = nil
			}
		}
		if p.emit == nil {
			continue
		}
		p.emit(map[string]any{
			"instanceId": p.config.ID, "role": role, "host": leg.host, "port": leg.port,
			"status": leg.status, "active": rotate || p.selected == i, "timestamp": now, "reason": leg.reason,
			"policy": p.config.RegistrationPolicy, "expires": int(leg.expires / time.Second),
		})
	}
}

func (p *registrarPair) schedule(starting bool) time.Time {
	var next time.Time
	now := time.Now()
	for i := range p.legs {
		leg := &p.legs[i]
		if leg.busy {
			continue
		}
		at, op := leg.retry, registerBinding
		switch leg.status {
		case "standby":
			if !leg.bound {
				continue
			}
			op = removeBinding
		case "registered":
			at = leg.refresh
			if !leg.probe.IsZero() && leg.probe.Add(registrarProbeTimeout).Before(at) && now.Add(registrarProbeTimeout).Before(at) {
				at, op = leg.probe, probeBinding
			}
		case "failed":
			if starting {
				continue
			}
			if leg.probeFailed {
				op = probeBinding
			}
		}
		if !at.After(now) {
			p.launch(i, op)
		} else if next.IsZero() || at.Before(next) {
			next = at
		}
	}
	return next
}

func (p *registrarPair) launch(i int, op registrarOperation) {
	leg := &p.legs[i]
	leg.busy = true
	tx := leg.tx
	timeout := registerRefreshAttemptTimeout
	if op == probeBinding {
		timeout = registrarProbeTimeout
	} else if op == registerBinding && leg.status == "registered" {
		timeout = min(timeout, leg.expires/4)
	}
	go func() {
		result := registrarResult{index: i, op: op}
		ctx, cancel := context.WithTimeout(p.ctx, timeout)
		defer cancel()
		switch op {
		case registerBinding:
			result.expires, result.err = tx.registerBinding(ctx)
		case probeBinding:
			result.err = tx.probe(ctx)
		case removeBinding:
			_, result.err = tx.exchangeRegister(ctx, buildUnregisterRequest(tx.origin))
		}
		p.results <- result
	}()
}

func (p *registrarPair) complete(result registrarResult) bool {
	leg := &p.legs[result.index]
	leg.busy = false
	now := time.Now()
	if result.err != nil {
		leg.backoff = min(30*time.Second, max(time.Second, 2*leg.backoff))
		leg.retry = now.Add(max(leg.backoff, registrarRetryAfter(result.err)))
		if leg.status == "standby" {
			return false
		}
		leg.probeFailed = result.op == probeBinding
		leg.status, leg.reason, leg.expires = "failed", registrarFailure(result), 0
		return true
	}
	if result.op == removeBinding {
		leg.bound = false
		return false
	}
	leg.probeFailed = false
	if p.config.RegistrationPolicy != "independent" && !p.config.MonitorEnabled && (result.op == probeBinding || leg.status != "registered") {
		leg.probe = now.Add(registrarProbeInterval)
	}
	if result.op == probeBinding {
		if leg.status == "failed" {
			leg.status, leg.reason = "pending", ""
			return true
		}
		return false
	}
	leg.bound, leg.backoff = true, 0
	if leg.status == "standby" {
		return false
	}
	changed := leg.status != "registered" || leg.expires != result.expires
	leg.status, leg.reason, leg.expires = "registered", "", result.expires
	interval := min(leg.tx.opts.Expiry, result.expires)
	leg.refresh = now.Add(interval - interval/4)
	return changed
}

func registrarRetryAfter(err error) time.Duration {
	var rejection *diago.RegisterResponseError
	if errors.As(err, &rejection) {
		if header := rejection.RegisterRes.GetHeader("Retry-After"); header != nil {
			value := strings.TrimSpace(header.Value())
			if i := strings.IndexAny(value, " \t(;"); i >= 0 {
				value = value[:i]
			}
			if seconds := registrationSeconds(value); seconds != nil {
				return time.Duration(*seconds) * time.Second
			}
		}
	}
	return 0
}

func registrarFailure(result registrarResult) string {
	if result.op == probeBinding {
		return "OPTIONS failed"
	}
	var rejection *diago.RegisterResponseError
	if errors.As(result.err, &rejection) {
		return fmt.Sprintf("REGISTER %d", rejection.StatusCode())
	}
	if errors.Is(result.err, context.DeadlineExceeded) {
		return "REGISTER timeout"
	}
	return "REGISTER failed"
}

func (t *managedRegisterTransaction) registerBinding(ctx context.Context) (time.Duration, error) {
	req := t.origin
	if req.CallID() != nil {
		req = cloneRegisterRequestForRetry(req)
	}
	res, err := t.exchangeRegister(ctx, req)
	if err != nil {
		return 0, err
	}
	var value string
	var present bool
	if expires := res.GetHeader("Expires"); expires != nil {
		value, present = expires.Value(), true
	}
	for _, h := range res.GetHeaders("Contact") {
		contact, ok := h.(*sip.ContactHeader)
		if !ok || !sameWANRegisterBinding(contact.Address, req.Contact().Address) {
			continue
		}
		if expires, ok := natHeaderParam(contact.Params, "expires"); ok {
			value, present = expires, true
		}
		break
	}
	if !present {
		return t.opts.Expiry, nil
	}
	seconds := registrationSeconds(value)
	if seconds == nil || *seconds == 0 {
		return 0, errors.New("invalid registration expiry")
	}
	return time.Duration(*seconds) * time.Second, nil
}

func (t *managedRegisterTransaction) probe(ctx context.Context) error {
	code, err := registrarOptions(ctx, t.client, t.origin)
	if err != nil {
		return err
	}
	if optionsFailed(code) {
		return fmt.Errorf("OPTIONS %d", code)
	}
	return nil
}

func (p *registrarPair) cleanup(tasks []registerCleanupTask) []registerCleanupTask {
	<-p.done
	for i := range p.legs {
		leg := &p.legs[i]
		if leg.stopMonitor != nil {
			leg.stopMonitor()
		}
		if !leg.bound {
			_ = leg.tx.Close()
			continue
		}
		tasks = append(tasks, registerCleanupTask{instanceID: p.config.ID, dn: p.config.DN, tx: leg.tx})
	}
	return tasks
}
