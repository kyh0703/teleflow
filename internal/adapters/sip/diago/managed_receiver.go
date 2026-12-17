package diago

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/emiago/sipgo/sip"
)

type managedIncomingKey struct{}
type dispatchKey struct{}

func receiverDN(req *sip.Request) string {
	dn := req.Recipient.User
	if dn == "" || strings.Trim(dn, "0123456789") != "" {
		if to := req.To(); to != nil {
			return to.Address.User
		}
	}
	return dn
}

func (d *poolDispatch) receive(ctx context.Context, ex *Executor, instance *ManagedInstance, workers *sync.WaitGroup) {
	peer := d.config.Peer
	start := peer.StartNodes[0]
	rejecting := make(chan struct{}, 16)
	for {
		select {
		case <-ctx.Done():
			return
		case incoming := <-instance.incomingCh:
			dialog := incoming.dialog
			if dialog.Context().Err() != nil {
				continue
			}
			dn := receiverDN(dialog.InviteRequest)
			from := dialog.FromUser()
			if ex.unexpectedIncomingReason(start, incoming, from) == "" {
				callCtx, cancel := context.WithCancel(ctx)
				if call := d.claim(from, dn, incoming.receivedAt, cancel); call != nil {
					workers.Go(func() {
						defer cancel()
						call.receiverDone <- ex.runManagedReceiver(callCtx, peer, dn, incoming)
					})
					continue
				}
				cancel()
			}
			ex.rejectPoolCall(ctx, peer, incoming, rejecting, workers)
		}
	}
}

func (ex *Executor) rejectPoolCall(ctx context.Context, peer *InstanceChain, incoming incomingCall, rejecting chan struct{}, workers *sync.WaitGroup) {
	select {
	case rejecting <- struct{}{}:
	case <-ctx.Done():
		return
	}
	workers.Go(func() {
		defer func() { <-rejecting }()
		dialog := incoming.dialog
		stop := abortPhoneResponse(ctx, dialog, 3*time.Second)
		defer stop()
		if err := dialog.Respond(sip.StatusBusyHere, "Busy Here", nil); err != nil {
			dialog.Abort(err)
			ex.emitNodeActionLog(peer.StartNodes[0], peer.Config.ID, fmt.Sprintf("Rejecting unavailable receiver %s: %v", receiverDN(dialog.InviteRequest), err), "warn")
		}
	})
}

func (ex *Executor) runManagedReceiver(ctx context.Context, peer *InstanceChain, dn string, incoming incomingCall) error {
	dialog := incoming.dialog
	id := peer.Config.ID
	callID := id + "-" + dn + "-" + dialogSIPCallID(dialog)
	start := clonePoolChain(peer.StartNodes[0], dn, callID)
	ctx = context.WithValue(ctx, managedIncomingKey{}, incoming)
	err := ex.ExecuteChain(ctx, id, start)
	if err == nil && peer.Pool.PoolRole == "" {
		return nil
	}
	if dialog.Context().Err() == nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		stop := abortPhoneResponse(cleanup, dialog, 2*time.Second)
		hangupErr := dialog.Hangup(cleanup)
		stop()
		cancel()
		if hangupErr != nil {
			dialog.Abort(hangupErr)
			err = errors.Join(err, hangupErr)
		}
	}
	ex.sessions.deleteDialogIfCurrent(id, callID, dialog)
	if err == nil {
		return nil
	}
	return fmt.Errorf("receiver %s: %w", dn, err)
}
