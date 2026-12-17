package diago

import (
	"bytes"
	"context"
	"errors"
	"math/rand/v2"
	"strconv"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func (c *dialogCallbacks) waitUpdateCommit(ctx context.Context) error {
	c.mu.Lock()
	done := c.updateCommit
	c.mu.Unlock()
	if done == nil {
		return nil
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-done:
		return nil
	}
}

func (s *dialogSessionTimer) handleUpdate(d sessionTimerDialog, callbacks *dialogCallbacks, req *sip.Request, tx sip.ServerTransaction) error {
	if d.LoadState() != sip.DialogStateConfirmed {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusRequestPending, "Request Pending", nil))
	}
	if cseq := req.CSeq(); cseq == nil || cseq.MethodName != sip.UPDATE {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
	}
	if err := callbacks.waitUpdateCommit(d.Context()); err != nil {
		return err
	}
	offer := len(req.Body()) != 0
	callbacks.mu.Lock()
	if callbacks.updating {
		callbacks.mu.Unlock()
		res := sip.NewResponseFromRequest(req, sip.StatusInternalServerError, "Server Internal Error", nil)
		res.AppendHeader(sip.NewHeader("Retry-After", strconv.Itoa(rand.IntN(11))))
		return tx.Respond(res)
	}
	if offer && (callbacks.pendingReInviteAck != nil || !callbacks.mediaOffer.TryLock()) {
		callbacks.mu.Unlock()
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusRequestPending, "Request Pending", nil))
	}
	callbacks.updating = true
	media := callbacks.mediaHanshaker
	callbacks.mu.Unlock()
	defer func() {
		callbacks.mu.Lock()
		callbacks.updating = false
		if offer {
			callbacks.mediaOffer.Unlock()
		}
		if callbacks.updateCommit != nil {
			close(callbacks.updateCommit)
			callbacks.updateCommit = nil
		}
		callbacks.mu.Unlock()
	}()
	if err := d.ReadRequest(req, tx); err != nil {
		if errors.Is(err, sipgo.ErrDialogInvalidCseq) {
			return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusInternalServerError, "Out of Order", nil))
		}
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
	}
	a, status, reason := s.accept(req)
	if status != 0 {
		return sessionTimerReject(req, tx, a, status, reason)
	}
	var answer []byte
	var commit func() error
	if offer {
		if !HasSDP(req) {
			res := sip.NewResponseFromRequest(req, sip.StatusUnsupportedMediaType, "Unsupported Media Type", nil)
			res.AppendHeader(sip.NewHeader("Accept", "application/sdp"))
			return tx.Respond(res)
		}
		var err error
		answer, commit, err = s.prepareUpdate(d.Context(), media, req.Body())
		if err != nil {
			callbacks.abortMedia()
			return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptableHere, "Not Acceptable Here", nil))
		}
	}
	res := sip.NewResponseFromRequest(req, sip.StatusOK, "OK", answer)
	if offer {
		res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	}
	if contact := d.timerLocalContact(); contact != nil {
		res.AppendHeader(sip.HeaderClone(contact))
	}
	for _, h := range a.responseHeaders() {
		res.AppendHeader(h)
	}
	if commit != nil {
		callbacks.mu.Lock()
		callbacks.updateCommit = make(chan struct{})
		callbacks.mu.Unlock()
	}
	accepted, err := s.respondRefresh(d, req, tx, a, func() error {
		if err := tx.Respond(res); err != nil {
			return err
		}
		d.setRemoteContact(req.Contact())
		return nil
	})
	if !accepted {
		if commit != nil {
			callbacks.abortMedia()
		}
		return err
	}
	if commit != nil {
		if err := commit(); err != nil {
			callbacks.abortMedia()
			return err
		}
		s.rememberSDP(answer, req.Body())
	}
	return nil
}

func (s *dialogSessionTimer) prepareUpdate(ctx context.Context, session mediaHanshaker, offer []byte) ([]byte, func() error, error) {
	if session == nil {
		return nil, nil, errors.New("UPDATE requires negotiated media")
	}
	if rtp, ok := session.(*DialogMedia); ok {
		if local, remote := s.previousSDP(); bytes.Equal(offer, remote) {
			return local, nil, nil
		}
		return rtp.prepareUpdate(offer)
	}
	answer, unchanged, err := s.answerSDP(ctx, session, offer)
	if err != nil || unchanged {
		return answer, nil, err
	}
	return answer, func() error { return session.onFinalize(ctx) }, nil
}

func (d *DialogMedia) prepareUpdate(offer []byte) ([]byte, func() error, error) {
	d.mu.Lock()
	if d.closed || d.mediaSession == nil || d.rtpSession == nil {
		d.mu.Unlock()
		return nil, nil, errors.New("UPDATE requires active RTP media")
	}
	pending := d.mediaSession.Fork()
	d.mu.Unlock()
	if err := pending.RemoteSDP(offer, false); err != nil {
		return nil, nil, err
	}
	return pending.LocalSDP(true), func() error {
		d.mu.Lock()
		if d.closed {
			d.mu.Unlock()
			return context.Canceled
		}
		err := d.mediaUpdateUnsafe(pending)
		onUpdate := d.onMediaUpdate
		d.mu.Unlock()
		if err != nil {
			return err
		}
		if onUpdate != nil {
			onUpdate(d)
		}
		return pending.Finalize()
	}, nil
}
