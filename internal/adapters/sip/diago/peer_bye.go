package diago

import (
	"context"
	"errors"
	"fmt"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type peerBYEResult struct {
	done chan struct{}
	err  error
}

type peerBYETransaction struct {
	sip.ServerTransaction
	result *peerBYEResult
}

func (tx peerBYETransaction) Respond(response *sip.Response) error {
	err := tx.ServerTransaction.Respond(response)
	switch {
	case err != nil:
		tx.result.err = err
	case response.StatusCode >= 200 && response.StatusCode < 300:
		tx.result.err = nil
	case response.StatusCode >= 300:
		tx.result.err = fmt.Errorf("SIP %d %s", response.StatusCode, response.Reason)
	}
	return err
}

func (inst *ManagedInstance) handlePeerBYE(next sipgo.RequestHandler, req *sip.Request, tx sip.ServerTransaction) {
	dialog := inst.matchRequestDialog(req)
	if dialog == nil {
		next(req, tx)
		return
	}
	result := &peerBYEResult{done: make(chan struct{}), err: errors.New("no final SIP BYE response sent")}
	if _, loaded := inst.peerBYEs.LoadOrStore(dialog, result); loaded {
		next(req, tx)
		return
	}
	defer func() {
		close(result.done)
		if result.err == nil || dialog.Context().Err() == nil {
			inst.peerBYEs.CompareAndDelete(dialog, result)
		}
	}()
	next(req, peerBYETransaction{ServerTransaction: tx, result: result})
}

func (inst *ManagedInstance) awaitPeerBYE(ctx context.Context, dialog *sipgo.Dialog) error {
	value, exists := inst.peerBYEs.Load(dialog)
	if !exists {
		return nil
	}
	result := value.(*peerBYEResult)
	select {
	case <-result.done:
		inst.peerBYEs.CompareAndDelete(dialog, result)
		return result.err
	case <-ctx.Done():
		return ctx.Err()
	}
}
