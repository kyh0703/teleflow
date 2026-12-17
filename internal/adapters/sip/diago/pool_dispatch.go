package diago

import (
	"context"
	"fmt"
	"math/rand/v2"
	"sync"
	"time"

	"teleflow/internal/core/execution/domain"
)

type poolDispatch struct {
	mu                 sync.Mutex
	config             *domain.PoolDispatch
	senders, receivers []string
	sources, contacts  map[string]dispatchSlot
	nextFrom, nextTo   int
	awaitingPilot      int
}

type dispatchSlot struct {
	call  *dispatchCall
	ready time.Time
}

type dispatchCall struct {
	pool         *poolDispatch
	from         string
	target       string
	contact      string
	start        time.Time
	closing      bool
	receiverDone chan error
	cancel       context.CancelFunc
}

func newPoolDispatch(config *domain.PoolDispatch, senders, receivers []string) *poolDispatch {
	d := &poolDispatch{
		config: config, senders: senders, receivers: receivers,
		sources: make(map[string]dispatchSlot, len(senders)), contacts: make(map[string]dispatchSlot, len(receivers)),
	}
	for _, dn := range senders {
		d.sources[dn] = dispatchSlot{}
	}
	for _, dn := range receivers {
		d.contacts[dn] = dispatchSlot{}
	}
	return d
}

func (d *poolDispatch) reserve(index int, now time.Time) (*dispatchCall, time.Duration) {
	d.mu.Lock()
	defer d.mu.Unlock()
	wait := time.Duration(-1)
	free := func(slot dispatchSlot) bool {
		if slot.call != nil {
			return false
		}
		if !now.Before(slot.ready) {
			return true
		}
		if remaining := slot.ready.Sub(now); wait < 0 || remaining < wait {
			wait = remaining
		}
		return false
	}
	var from, contact string
	nextFrom, nextTo := d.nextFrom, d.nextTo
	if d.config.Mode == "csv" {
		pair := d.config.Pairs[index%len(d.config.Pairs)]
		if !free(d.sources[pair.From]) || !free(d.contacts[pair.To]) {
			return nil, wait
		}
		from, contact = pair.From, pair.To
	} else {
		for range d.senders {
			i := nextFrom
			nextFrom = (i + 1) % len(d.senders)
			if !free(d.sources[d.senders[i]]) {
				continue
			}
			if d.config.Mode == "sequential" {
				if !free(d.contacts[d.receivers[i]]) {
					continue
				}
				contact = d.receivers[i]
			}
			from = d.senders[i]
			break
		}
		if from == "" {
			return nil, wait
		}
		switch d.config.Mode {
		case "roundRobin":
			for range d.receivers {
				dn := d.receivers[nextTo]
				nextTo = (nextTo + 1) % len(d.receivers)
				if free(d.contacts[dn]) {
					contact = dn
					break
				}
			}
		case "random":
			candidate := d.receivers[rand.IntN(len(d.receivers))]
			if free(d.contacts[candidate]) {
				contact = candidate
				break
			}
			available := 0
			for _, dn := range d.receivers {
				if free(d.contacts[dn]) {
					available++
					if rand.IntN(available) == 0 {
						contact = dn
					}
				}
			}
		case "pilot":
			if len(d.receivers) != 0 {
				available := 0
				for _, dn := range d.receivers {
					if free(d.contacts[dn]) {
						available++
						if available > d.awaitingPilot {
							break
						}
					}
				}
				if available <= d.awaitingPilot {
					return nil, wait
				}
				d.awaitingPilot++
			}
		}
	}
	target := d.config.Target
	if target == "" && d.config.Mode != "external" {
		if contact == "" {
			return nil, wait
		}
		target = contact
	}
	d.nextFrom, d.nextTo = nextFrom, nextTo
	call := &dispatchCall{pool: d, from: from, target: target, contact: contact, start: now}
	d.sources[from] = dispatchSlot{call: call}
	if contact != "" {
		d.contacts[contact] = dispatchSlot{call: call}
	}
	return call, 0
}

func (d *poolDispatch) claim(from, dn string, received time.Time, cancel context.CancelFunc) *dispatchCall {
	d.mu.Lock()
	defer d.mu.Unlock()
	slot, ok := d.contacts[dn]
	if !ok || received.Before(slot.ready) {
		return nil
	}
	caller, known := d.sources[from]
	call := slot.call
	if d.config.Mode == "pilot" {
		if call != nil {
			return nil
		}
		call = caller.call
	} else if known && caller.call != call {
		return nil
	}
	if call == nil || call.closing || call.receiverDone != nil || received.Before(call.start) {
		return nil
	}
	if d.config.Mode == "pilot" {
		d.awaitingPilot--
		call.contact = dn
		d.contacts[dn] = dispatchSlot{call: call}
	}
	call.cancel = cancel
	call.receiverDone = make(chan error, 1)
	return call
}

func (c *dispatchCall) release(now time.Time) {
	d := c.pool
	d.mu.Lock()
	defer d.mu.Unlock()
	idle := dispatchSlot{ready: now.Add(d.config.Cooldown)}
	d.sources[c.from] = idle
	if c.contact != "" {
		d.contacts[c.contact] = idle
	} else if len(d.receivers) > 0 {
		d.awaitingPilot--
	}
}

func (c *dispatchCall) finish(ctx context.Context, outcome error) error {
	c.pool.mu.Lock()
	c.closing = true
	done := c.receiverDone
	c.pool.mu.Unlock()
	if done == nil {
		if outcome == nil && len(c.pool.receivers) > 0 {
			return fmt.Errorf("dispatch %s → %s: no managed receiver accepted the call", c.from, c.target)
		}
		return outcome
	}
	if outcome != nil {
		c.cancel()
		<-done
		return outcome
	}
	grace, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	select {
	case err := <-done:
		return err
	case <-grace.Done():
		c.cancel()
		<-done
		return fmt.Errorf("managed receiver %s did not finish: %w", c.contact, grace.Err())
	}
}
