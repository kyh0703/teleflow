package diago

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/emiago/sipgo"
	"teleflow/internal/adapters/sip/diago/txpool"
	"teleflow/internal/core/execution/ports"
)

func (e *Engine) publishPool(initial ports.PoolLoadSample, meter *poolLoadMeter, control poolController) func() {
	e.mu.Lock()
	if e.pools == nil {
		e.pools = make(map[string]activePool)
	}
	e.pools[initial.PoolID] = activePool{meter: meter, control: control}
	e.mu.Unlock()
	done, flushed := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(flushed)
		meter.publish(e.emitter, initial, done)
	}()
	return func() {
		e.mu.Lock()
		delete(e.pools, initial.PoolID)
		e.mu.Unlock()
		close(done)
		<-flushed
	}
}

type receiverControl struct {
	updates chan receiverUpdate
	done    chan struct{}
}

type receiverUpdate struct {
	action  string
	applied chan struct{}
}

func (c *receiverControl) SetLoad(int, int) error {
	return errors.New("incoming pools do not schedule calls")
}

func (c *receiverControl) Control(action string, _ int) error {
	if action != "pause" && action != "resume" && action != "drain" {
		return errors.New("unsupported receiver action")
	}
	update := receiverUpdate{action, make(chan struct{})}
	select {
	case <-c.done:
		return errors.New("receiver is no longer accepting calls")
	case c.updates <- update:
		<-update.applied
		return nil
	}
}

func (e *Engine) serveReceiverPool(ctx context.Context, id string, chain *InstanceChain, identities []string) error {
	instance, err := e.im.GetInstance(id)
	if err != nil {
		return err
	}
	defer close(instance.receiverDone)
	type receiverSlot struct {
		dialog *sipgo.Dialog
		next   *incomingCall
	}
	type rejectedHandoff struct {
		dn   string
		next *incomingCall
	}
	rejected := make(chan rejectedHandoff)
	slots := make(map[string]receiverSlot, len(identities))
	for _, dn := range identities {
		slots[dn] = receiverSlot{}
	}
	initial := ports.PoolLoadSample{PoolID: id, Paused: chain.Pool.StartPaused}
	meter := newPoolLoadMeter(initial, time.Now())
	meter.startResources(instance.traffic)
	control := &receiverControl{updates: make(chan receiverUpdate), done: make(chan struct{})}
	finish := e.publishPool(initial, meter, control)
	defer finish()
	var workers sync.WaitGroup
	defer workers.Wait()
	watch, stopWatching := context.WithCancel(ctx)
	defer stopWatching()
	updates := control.updates
	defer func() {
		if updates != nil {
			close(control.done)
		}
	}()
	rejecting := make(chan struct{}, 16)
	complete := make(chan string)
	state := txpool.LoadState{Paused: initial.Paused}
	active := 0
	start := func(dn string, incoming incomingCall) {
		active++
		slots[dn] = receiverSlot{dialog: incoming.dialog.DialogSIP()}
		meter.begin()
		workers.Go(func() {
			callCtx, cancel := context.WithCancel(ctx)
			defer cancel()
			err := e.executor.runManagedReceiver(callCtx, chain, dn, incoming)
			meter.endCall(dialogSIPCallID(incoming.dialog), err)
			select {
			case complete <- dn:
			case <-ctx.Done():
			}
		})
	}
	for !state.Draining || active > 0 {
		select {
		case <-ctx.Done():
			return nil
		case change := <-updates:
			state.Paused = change.action == "pause"
			state.Draining = change.action == "drain"
			if state.Draining {
				updates = nil
				close(control.done)
			}
			meter.applyState(state, 0)
			close(change.applied)
		case dn := <-complete:
			active--
			next := slots[dn].next
			slots[dn] = receiverSlot{}
			if next != nil && next.dialog.Context().Err() == nil {
				start(dn, *next)
			}
		case failed := <-rejected:
			slot := slots[failed.dn]
			if slot.next == failed.next {
				slot.next = nil
				slots[failed.dn] = slot
				e.executor.rejectPoolCall(ctx, chain, *failed.next, rejecting, &workers)
			}
		case incoming := <-instance.incomingCh:
			dialog := incoming.dialog
			if dialog.Context().Err() != nil {
				continue
			}
			dn := receiverDN(dialog.InviteRequest)
			slot, registered := slots[dn]
			if state.Paused || state.Draining || !registered || slot.next != nil ||
				e.executor.unexpectedIncomingReason(chain.StartNodes[0], incoming, dialog.FromUser()) != "" {
				e.executor.rejectPoolCall(ctx, chain, incoming, rejecting, &workers)
				continue
			}
			if slot.dialog == nil {
				start(dn, incoming)
				continue
			}
			if slot.dialog.Context().Err() == nil {
				value, ending := instance.peerBYEs.Load(slot.dialog)
				if !ending && slot.dialog.Context().Err() == nil {
					e.executor.rejectPoolCall(ctx, chain, incoming, rejecting, &workers)
					continue
				}
				if ending {
					result := value.(*peerBYEResult)
					workers.Go(func() {
						select {
						case <-result.done:
						case <-watch.Done():
							return
						}
						if result.err != nil {
							select {
							case rejected <- rejectedHandoff{dn, &incoming}:
							case <-watch.Done():
							}
						}
					})
				}
			}
			slot.next = &incoming
			slots[dn] = slot
		}
	}
	return nil
}
