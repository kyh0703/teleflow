package diago

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type referNotifyState struct {
	mu      sync.Mutex
	sent    bool
	checked bool
	pending *referSubscription
}

type referSubscription struct {
	cseq      uint32
	requireID bool
	result    chan int
}

type referTransactor interface {
	DialogSession
	TransactionRequest(context.Context, *sip.Request) (sip.ClientTransaction, error)
}

func (d *DialogClientSession) ReferAndWait(ctx context.Context, target sip.Uri, headers ...sip.Header) error {
	if d.LoadState() != sip.DialogStateConfirmed {
		return errors.New("can only send REFER on an answered dialog")
	}
	return d.referNotify.wait(ctx, d, d.RemoteContact().Address, target, d.LocalContact().Address, headers)
}

func (d *DialogServerSession) ReferAndWait(ctx context.Context, target sip.Uri, headers ...sip.Header) error {
	if d.LoadState() != sip.DialogStateConfirmed {
		return errors.New("can only send REFER on an answered dialog")
	}
	return d.referNotify.wait(ctx, d, d.RemoteContact().Address, target, d.LocalContact().Address, headers)
}

func (s *referNotifyState) wait(ctx context.Context, dialog referTransactor, recipient, target, referredBy sip.Uri, headers []sip.Header) error {
	req, err := newDialogReferRequest(dialog, recipient, target, referredBy, headers...)
	if err != nil {
		return err
	}

	s.mu.Lock()
	if s.pending != nil {
		s.mu.Unlock()
		return errors.New("another REFER is awaiting final NOTIFY")
	}
	s.checked = true
	tx, err := dialog.TransactionRequest(ctx, req)
	if err != nil {
		s.mu.Unlock()
		return fmt.Errorf("send REFER: %w", err)
	}
	pending := &referSubscription{cseq: req.CSeq().SeqNo, requireID: s.sent, result: make(chan int, 1)}
	s.sent = true
	s.pending = pending
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.pending = nil
		s.mu.Unlock()
	}()

	if err := awaitReferAccepted(ctx, tx); err != nil {
		return err
	}
	select {
	case status := <-pending.result:
		if status >= 300 {
			return fmt.Errorf("final NOTIFY failed with status %d", status)
		}
		return nil
	case <-dialog.Context().Done():
		return errors.New("original dialog ended before final REFER NOTIFY")
	case <-ctx.Done():
		return fmt.Errorf("wait for final REFER NOTIFY: %w", ctx.Err())
	}
}

func awaitReferAccepted(ctx context.Context, tx sip.ClientTransaction) error {
	defer tx.Terminate()
	for {
		select {
		case res := <-tx.Responses():
			if res.IsProvisional() {
				continue
			}
			if !res.IsSuccess() {
				return sipgo.ErrDialogResponse{Res: res}
			}
			return nil
		case <-ctx.Done():
			return fmt.Errorf("wait for REFER acceptance: %w", ctx.Err())
		case <-tx.Done():
			return fmt.Errorf("REFER transaction ended: %w", tx.Err())
		}
	}
}

func (s *referNotifyState) handle(req *sip.Request, tx sip.ServerTransaction) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.checked {
		return false
	}
	status, id, terminated, valid := referNotifyStatus(req)
	if !valid {
		_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
		return true
	}
	if err := tx.Respond(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil)); err != nil {
		return true
	}
	if pending := s.pending; pending != nil && terminated && status >= 200 &&
		(id == nil && !pending.requireID || id != nil && *id == pending.cseq) {
		select {
		case pending.result <- status:
		default:
		}
	}
	return true
}

func (s *referNotifyState) legacy() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pending == nil {
		s.checked = false
	}
}
