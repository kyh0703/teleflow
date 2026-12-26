package diago

import (
	"context"
	"errors"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

const (
	registrationBatchSize     = 256
	registrationBatchInterval = 200 * time.Millisecond
	registrationBacklogLimit  = 16 * registrationBatchSize
)

type registrationOutcome struct {
	dn         string
	reason     string
	authUser   string
	registrar  string
	code       int
	expires    int
	registered bool
}

func newRegistrationOutcome(dn string, recipient sip.Uri, tx registerTransaction, err error) registrationOutcome {
	outcome := registrationOutcome{dn: dn, registrar: registrarAddress(recipient), registered: err == nil}
	if managed, ok := tx.(*managedRegisterTransaction); ok {
		outcome.authUser = managed.authUser
		outcome.registrar = registrarAddress(managed.origin.Recipient)
		if err == nil {
			outcome.expires = int(managed.expiry / time.Second)
		}
	}
	var rejection *diago.RegisterResponseError
	switch {
	case err == nil:
		outcome.code = sip.StatusOK
	case errors.As(err, &rejection):
		outcome.code = rejection.StatusCode()
		outcome.reason = rejection.RegisterRes.Reason
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, sip.ErrTransactionTimeout):
		outcome.reason = "REGISTER timeout"
	default:
		outcome.reason = "REGISTER failed"
	}
	return outcome
}

func registrarAddress(uri sip.Uri) string {
	if uri.Host == "" {
		return ""
	}
	port := uri.Port
	if port == 0 {
		transport := "udp"
		if value, ok := uri.UriParams.Get("transport"); ok {
			transport = value
		}
		if uri.IsEncrypted() {
			transport = "tls"
		}
		port = sip.DefaultPort(transport)
	}
	return net.JoinHostPort(uri.Host, strconv.Itoa(port))
}

func registeredMessage(dn string, outcomes []registrationOutcome) string {
	var message strings.Builder
	message.WriteString("Registered DN ")
	message.WriteString(dn)
	expires := 0
	registrars := 0
	for _, outcome := range outcomes {
		if !outcome.registered {
			continue
		}
		if registrars == 0 {
			if outcome.authUser != "" {
				message.WriteString(" as ")
				message.WriteString(outcome.authUser)
			}
			message.WriteString(" at ")
			expires = outcome.expires
		} else {
			message.WriteString(", ")
		}
		message.WriteString(outcome.registrar)
		registrars++
	}
	if registrars > 0 {
		message.WriteString(", expires ")
		message.WriteString(strconv.Itoa(expires))
		message.WriteString(" s")
	}
	return message.String()
}

func registrationCanceled(ctx context.Context, err error) bool {
	var rejection *diago.RegisterResponseError
	return ctx.Err() != nil && !errors.As(err, &rejection)
}

func (e *Engine) emitRegistration(instanceID string, total, registered, failed int, done bool, outcomes []registrationOutcome) {
	if e.emitter == nil {
		return
	}
	items := make([]map[string]any, len(outcomes))
	for i, outcome := range outcomes {
		status := "failed"
		if outcome.registered {
			status = "registered"
		}
		items[i] = map[string]any{
			"dn": outcome.dn, "status": status, "code": outcome.code, "reason": outcome.reason,
			"authUser": outcome.authUser, "registrar": outcome.registrar, "expires": outcome.expires,
		}
	}
	e.mu.Lock()
	scenarioID := e.scenarioID
	e.mu.Unlock()
	e.emitter.Emit(ports.EventRegistration, map[string]any{
		"scenarioId": scenarioID, "instanceId": instanceID, "total": total,
		"registered": registered, "failed": failed, "done": done, "items": items,
	})
}

type registrationBatcher struct {
	emit       func(registered, failed int, done bool, outcomes []registrationOutcome)
	mu         sync.Mutex
	registered int
	failed     int
	pending    []registrationOutcome
	wake       chan struct{}
	stop       chan struct{}
	stopped    chan struct{}
}

func newRegistrationBatcher(emit func(registered, failed int, done bool, outcomes []registrationOutcome)) *registrationBatcher {
	b := &registrationBatcher{emit: emit, wake: make(chan struct{}, 1), stop: make(chan struct{}), stopped: make(chan struct{})}
	go b.run()
	return b
}

func (b *registrationBatcher) record(outcome registrationOutcome) {
	b.mu.Lock()
	if outcome.registered {
		b.registered++
	} else {
		b.failed++
	}
	if len(b.pending) < registrationBacklogLimit {
		b.pending = append(b.pending, outcome)
	}
	full := len(b.pending) >= registrationBatchSize
	b.mu.Unlock()
	if full {
		select {
		case b.wake <- struct{}{}:
		default:
		}
	}
}

func (b *registrationBatcher) run() {
	defer close(b.stopped)
	ticker := time.NewTicker(registrationBatchInterval)
	defer ticker.Stop()
	for {
		select {
		case <-b.stop:
			return
		case <-b.wake:
			b.flush(registrationBatchSize, false)
		case <-ticker.C:
			b.flush(1, false)
		}
	}
}

func (b *registrationBatcher) flush(atLeast int, final bool) {
	for {
		b.mu.Lock()
		if len(b.pending) < atLeast && !final {
			b.mu.Unlock()
			return
		}
		batch := b.pending[:min(len(b.pending), registrationBatchSize)]
		b.pending = b.pending[len(batch):]
		last := len(b.pending) == 0
		if last {
			b.pending = nil
		}
		registered, failed := b.registered, b.failed
		b.mu.Unlock()
		b.emit(registered, failed, final && last, batch)
		if final && last {
			return
		}
	}
}

func (b *registrationBatcher) finish() {
	close(b.stop)
	<-b.stopped
	b.flush(0, true)
}
