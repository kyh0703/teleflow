package diago

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strconv"
	"sync"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/icholy/digest"
)

const sessionIntervalTooSmall = 422
const maxSessionTimerRetries = 3

const allowSessionUpdate = "INVITE, ACK, CANCEL, BYE, OPTIONS, INFO, REFER, NOTIFY, PRACK, UPDATE"

type SessionTimerOptions struct {
	Expires         uint32
	Minimum         uint32
	Refresher       string
	Method          sip.RequestMethod
	SkipRefresh     bool
	ProposeOnAnswer bool
	Schedule        func(time.Duration, func()) func()
}

type sessionTimerAgreement struct {
	expires, minimum uint32
	refresher        string
	peerAllowsUpdate bool
	peerAllowKnown   bool
	peerSupports     bool
}

type sessionTimerDialog interface {
	Context() context.Context
	LoadState() sip.DialogState
	RemoteContact() *sip.ContactHeader
	ReadRequest(*sip.Request, sip.ServerTransaction) error
	WriteBye(context.Context, *sip.Request) error
	setRemoteContact(*sip.ContactHeader)
	timerLocalContact() *sip.ContactHeader
	ReInvite(context.Context) error
	Do(context.Context, *sip.Request) (*sip.Response, error)
	TransactionRequest(context.Context, *sip.Request) (sip.ClientTransaction, error)
	Close() error
}

type dialogSessionTimer struct {
	mu             sync.Mutex
	ctx            context.Context
	cancel         context.CancelFunc
	stopOnEnd      func() bool
	stopOnCancel   func() bool
	stopScheduled  func()
	cfg            SessionTimerOptions
	preferred      uint32
	initial        sessionTimerAgreement
	generation     uint64
	current        sessionTimerAgreement
	localRefresher bool
	deadline       time.Time
	responding     bool
	expiryPending  bool
	expiring       bool
	username       string
	password       string
	localSDP       []byte
	remoteSDP      []byte
}

func (d *DialogClientSession) EnableSessionTimer(ctx context.Context, opts SessionTimerOptions) {
	d.sessionTimer.enable(ctx, d, opts)
}

func (d *DialogServerSession) EnableSessionTimer(ctx context.Context, opts SessionTimerOptions) (bool, error) {
	d.sessionTimer.enable(ctx, d, opts)
	proposal, status, reason := d.sessionTimer.accept(d.InviteRequest)
	if status != 0 {
		var headers []sip.Header
		if status == sessionIntervalTooSmall {
			headers = append(headers, sessionMinHeader(proposal.minimum))
		}
		return false, d.Respond(status, reason, nil, headers...)
	}
	d.sessionTimer.mu.Lock()
	d.sessionTimer.initial = proposal
	d.sessionTimer.mu.Unlock()
	return true, nil
}

func (s *dialogSessionTimer) enable(ctx context.Context, d sessionTimerDialog, opts SessionTimerOptions) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx != nil {
		return
	}
	s.preferred = opts.Expires
	opts.Minimum = max(opts.Minimum, minimumSessionInterval)
	opts.Expires = max(opts.Expires, opts.Minimum)
	if opts.Schedule == nil {
		opts.Schedule = func(after time.Duration, run func()) func() {
			timer := time.AfterFunc(after, run)
			return func() { timer.Stop() }
		}
	}
	s.cfg = opts
	s.ctx, s.cancel = context.WithCancel(ctx)
	s.stopOnEnd = context.AfterFunc(d.Context(), s.stop)
	s.stopOnCancel = context.AfterFunc(s.ctx, s.stop)
}

func (s *dialogSessionTimer) clearScheduledLocked() {
	s.generation++
	s.expiryPending = false
	if s.stopScheduled != nil {
		s.stopScheduled()
		s.stopScheduled = nil
	}
}

func (s *dialogSessionTimer) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx != nil {
		s.clearScheduledLocked()
		s.stopOnCancel()
		s.cancel()
		s.stopOnEnd()
	}
}

func (s *dialogSessionTimer) startRequest(req *sip.Request, username, password string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx == nil || s.cfg.Method == sip.OPTIONS {
		if req.GetHeader("Allow") == nil {
			req.AppendHeader(sip.NewHeader("Allow", allowSessionUpdate))
		}
		return
	}
	s.username, s.password = username, password
	s.initial.expires, s.initial.minimum, s.initial.refresher = s.cfg.Expires, s.cfg.Minimum, s.cfg.Refresher
	s.initial.writeRequest(req)
}

func (s *dialogSessionTimer) retryInitial(req *sip.Request, res *sip.Response) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx == nil || s.cfg.Method == sip.OPTIONS || !s.initial.raiseMinimum(res) {
		return false
	}
	s.initial.writeRequest(req)
	return true
}

func (s *dialogSessionTimer) initialAgreement() sessionTimerAgreement {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.initial
}

func (s *dialogSessionTimer) rememberSDP(local, remote []byte) {
	if len(local) == 0 || len(remote) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx != nil {
		s.localSDP, s.remoteSDP = local, remote
	}
}

func (s *dialogSessionTimer) previousSDP() (local, remote []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.localSDP, s.remoteSDP
}

func (s *dialogSessionTimer) answerSDP(ctx context.Context, media mediaHanshaker, remote []byte) (local []byte, unchanged bool, err error) {
	if len(remote) != 0 {
		previousLocal, previousRemote := s.previousSDP()
		if bytes.Equal(remote, previousRemote) {
			return previousLocal, true, nil
		}
	}
	if err = media.onRemoteSDP(ctx, remote, false); err != nil {
		return nil, false, err
	}
	local, err = media.onLocalSDP(ctx, true, "")
	return local, false, err
}

func (s *dialogSessionTimer) offerSDP(ctx context.Context, media mediaHanshaker, mode string) (offer, previousAnswer []byte, err error) {
	if mode == "" {
		if offer, previousAnswer = s.previousSDP(); len(offer) != 0 {
			return offer, previousAnswer, nil
		}
	}
	offer, err = media.onLocalSDP(ctx, false, mode)
	return offer, nil, err
}

func sessionRefreshMedia(ctx context.Context, media mediaHanshaker, previous, answer []byte) (bool, error) {
	if len(previous) != 0 && bytes.Equal(previous, answer) {
		return false, nil
	}
	if err := media.onRemoteSDP(ctx, answer, true); err != nil {
		return false, err
	}
	return len(answer) != 0, nil
}

func (s *dialogSessionTimer) accept(req *sip.Request) (a sessionTimerAgreement, status int, reason string) {
	headers := ParseSessionTimerHeaders(req)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx == nil || s.cfg.Method == sip.OPTIONS {
		if headers.RequiresTimer {
			return a, sip.StatusBadExtension, "Bad Extension"
		}
		return a, 0, ""
	}
	if !headers.ExpiresPresent && !headers.SupportsTimer && !headers.RequiresTimer && s.current.expires == 0 && !(s.cfg.ProposeOnAnswer && req.IsInvite()) {
		return a, 0, ""
	}
	if headers.ExpiresPresent && (!headers.ExpiresValid || !headers.RefresherValid) || headers.MinimumPresent && !headers.MinimumValid {
		return a, sip.StatusBadRequest, "Invalid Session Timer Header"
	}
	a.minimum = max(s.cfg.Minimum, s.current.minimum, headers.Minimum)
	if headers.ExpiresPresent && headers.Expires < a.minimum {
		return a, sessionIntervalTooSmall, "Session Interval Too Small"
	}
	if headers.ExpiresPresent {
		a.expires = headers.Expires
	} else {
		a.expires = max(s.cfg.Expires, s.current.expires, a.minimum)
	}
	if s.preferred != 0 && s.current.expires == 0 {
		a.expires = min(a.expires, max(s.preferred, a.minimum))
	}
	a.peerAllowKnown = req.GetHeader("Allow") != nil
	a.peerAllowsUpdate = sessionHeaderHasToken(req, "Allow", "UPDATE")
	a.peerSupports = headers.SupportsTimer || headers.RequiresTimer || s.current.peerSupports
	switch {
	case !a.peerSupports:
		a.refresher = "uas"
	case headers.Refresher != "":
		a.refresher = headers.Refresher
	case s.current.expires != 0 && s.localRefresher:
		a.refresher = "uas"
	case s.current.expires != 0:
		a.refresher = "uac"
	case s.cfg.Refresher != "":
		a.refresher = s.cfg.Refresher
	default:
		a.refresher = "uac"
	}
	return a, 0, ""
}

func (a sessionTimerAgreement) writeRequest(req *sip.Request) {
	if !sessionHeaderHasToken(req, "Supported", "timer") && !sessionHeaderHasToken(req, "k", "timer") {
		req.AppendHeader(sip.NewHeader("Supported", "timer"))
	}
	if !sessionHeaderHasToken(req, "Allow", "UPDATE") {
		req.AppendHeader(sip.NewHeader("Allow", allowSessionUpdate))
	}
	for _, name := range []string{"Session-Expires", "x", "Min-SE"} {
		for header := req.GetHeader(name); header != nil; header = req.GetHeader(name) {
			req.RemoveHeader(header.Name())
		}
	}
	req.AppendHeader(a.expiresHeader())
	req.AppendHeader(sessionMinHeader(a.minimum))
}

func (a sessionTimerAgreement) responseHeaders() []sip.Header {
	if a.expires == 0 {
		return []sip.Header{sip.NewHeader("Allow", allowSessionUpdate)}
	}
	headers := []sip.Header{a.expiresHeader(), sip.NewHeader("Allow", allowSessionUpdate), sip.NewHeader("Supported", "timer")}
	if a.peerSupports {
		headers = append(headers, sip.NewHeader("Require", "timer"))
	}
	return headers
}

func (a sessionTimerAgreement) expiresHeader() sip.Header {
	value := strconv.FormatUint(uint64(a.expires), 10)
	if a.refresher != "" {
		value += ";refresher=" + a.refresher
	}
	return sip.NewHeader("Session-Expires", value)
}

func sessionMinHeader(minimum uint32) sip.Header {
	return sip.NewHeader("Min-SE", strconv.FormatUint(uint64(minimum), 10))
}

func (a *sessionTimerAgreement) raiseMinimum(res *sip.Response) bool {
	h := ParseSessionTimerHeaders(res)
	if !h.MinimumValid || h.Minimum < minimumSessionInterval || h.Minimum <= a.expires {
		return false
	}
	a.minimum = max(a.minimum, h.Minimum)
	a.expires = max(a.expires, a.minimum)
	return true
}

func sessionTimerReject(req *sip.Request, tx sip.ServerTransaction, a sessionTimerAgreement, status int, reason string) error {
	res := sip.NewResponseFromRequest(req, status, reason, nil)
	if status == sessionIntervalTooSmall {
		res.AppendHeader(sessionMinHeader(a.minimum))
	} else if status == sip.StatusBadExtension {
		res.AppendHeader(sip.NewHeader("Unsupported", "timer"))
	}
	return tx.Respond(res)
}

func (s *dialogSessionTimer) applyResponse(d sessionTimerDialog, res *sip.Response, minimum uint32, at time.Time) {
	s.mu.Lock()
	if s.ctx == nil {
		s.mu.Unlock()
		return
	}
	minimum = max(minimum, s.cfg.Minimum, s.current.minimum)
	s.mu.Unlock()
	h := ParseSessionTimerHeaders(res)
	a := sessionTimerAgreement{
		minimum:          minimum,
		peerAllowKnown:   res.GetHeader("Allow") != nil,
		peerAllowsUpdate: sessionHeaderHasToken(res, "Allow", "UPDATE"),
		peerSupports:     h.SupportsTimer || h.RequiresTimer,
	}
	if h.ExpiresValid && h.Expires >= max(minimum, minimumSessionInterval) && h.Refresher != "" {
		a.expires, a.refresher = h.Expires, h.Refresher
		a.peerSupports = true
	}
	s.setAgreement(d, a, true, at)
}

func (s *dialogSessionTimer) setAgreement(d sessionTimerDialog, a sessionTimerAgreement, localUAC bool, at time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.setAgreementLocked(d, a, localUAC, at)
}

func (s *dialogSessionTimer) setAgreementLocked(d sessionTimerDialog, a sessionTimerAgreement, localUAC bool, at time.Time) {
	if s.ctx == nil || s.ctx.Err() != nil || s.expiring {
		return
	}
	if s.cfg.Method == sip.OPTIONS {
		if s.stopScheduled == nil && d.LoadState() == sip.DialogStateConfirmed {
			s.scheduleOptionsLocked(d, time.Now())
		}
		return
	}
	s.clearScheduledLocked()
	a.minimum = max(a.minimum, s.current.minimum)
	if !a.peerAllowKnown {
		a.peerAllowsUpdate = s.current.peerAllowsUpdate
	}
	a.peerSupports = a.peerSupports || s.current.peerSupports
	s.current = a
	if a.expires == 0 {
		return
	}
	s.localRefresher = (a.refresher == "uac") == localUAC
	interval := time.Duration(a.expires) * time.Second
	s.deadline = at.Add(interval)
	generation := s.generation
	if !s.localRefresher {
		s.stopScheduled = s.cfg.Schedule(max(0, time.Until(s.deadline)), func() { s.expire(d, generation) })
	} else if !s.cfg.SkipRefresh {
		s.stopScheduled = s.cfg.Schedule(max(0, time.Until(at.Add(interval/2))), func() { s.refresh(d, generation) })
	}
}

func (s *dialogSessionTimer) scheduleOptionsLocked(d sessionTimerDialog, start time.Time) {
	s.generation++
	generation := s.generation
	interval := time.Duration(s.cfg.Expires) * time.Second
	s.stopScheduled = s.cfg.Schedule(max(0, time.Until(start.Add(interval))), func() {
		s.mu.Lock()
		if !s.isCurrentLocked(generation) || d.LoadState() != sip.DialogStateConfirmed {
			s.mu.Unlock()
			return
		}
		ctx, cancel := context.WithTimeout(s.ctx, sip.Timer_B)
		s.mu.Unlock()
		defer cancel()

		at := time.Now()
		if contact := d.RemoteContact(); contact != nil && ctx.Err() == nil {
			req := sip.NewRequest(sip.OPTIONS, contact.Address)
			_, _ = doSessionRefresh(ctx, d, req, nil)
		}

		s.mu.Lock()
		defer s.mu.Unlock()
		if s.isCurrentLocked(generation) && d.LoadState() == sip.DialogStateConfirmed {
			s.scheduleOptionsLocked(d, at)
		}
	})
}

func (s *dialogSessionTimer) refresh(d sessionTimerDialog, generation uint64) {
	s.mu.Lock()
	if !s.isCurrentLocked(generation) {
		s.mu.Unlock()
		return
	}
	deadline := s.deadline
	ctx, cancel := context.WithDeadline(s.ctx, deadline)
	update := s.cfg.Method != sip.INVITE && s.current.peerAllowsUpdate
	s.mu.Unlock()
	defer cancel()

	var err error
	if !update {
		err = d.ReInvite(ctx)
	} else if contact := d.RemoteContact(); contact != nil {
		_, err = s.send(d, ctx, sip.NewRequest(sip.UPDATE, contact.Address), nil)
	}

	s.mu.Lock()
	if !s.isCurrentLocked(generation) {
		s.mu.Unlock()
		return
	}
	var failure sipgo.ErrDialogResponse
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, sip.ErrTransactionTimeout) || errors.As(err, &failure) && (failure.Res.StatusCode == 408 || failure.Res.StatusCode == 481) {
		s.mu.Unlock()
		s.expire(d, generation)
		return
	}
	s.stopScheduled = s.cfg.Schedule(max(0, time.Until(deadline)), func() { s.expire(d, generation) })
	s.mu.Unlock()
}

func (s *dialogSessionTimer) isCurrentLocked(generation uint64) bool {
	return s.generation == generation && s.ctx != nil && s.ctx.Err() == nil && !s.expiring
}

func (s *dialogSessionTimer) expire(d sessionTimerDialog, generation uint64) {
	s.mu.Lock()
	ctx, cancel := s.expiryContextLocked(d, generation)
	s.mu.Unlock()
	sendSessionExpiry(d, ctx, cancel)
}

func (s *dialogSessionTimer) expiryContextLocked(d sessionTimerDialog, generation uint64) (context.Context, context.CancelFunc) {
	if !s.isCurrentLocked(generation) || d.LoadState() != sip.DialogStateConfirmed {
		return nil, nil
	}
	if s.responding {
		s.expiryPending = true
		return nil, nil
	}
	s.expiring = true
	s.clearScheduledLocked()
	return context.WithTimeout(s.ctx, sip.Timer_B)
}

func sendSessionExpiry(d sessionTimerDialog, ctx context.Context, cancel context.CancelFunc) {
	if ctx == nil {
		return
	}
	defer cancel()
	if contact := d.RemoteContact(); contact != nil && ctx.Err() == nil {
		bye := sip.NewRequest(sip.BYE, contact.Address)
		bye.AppendHeader(sip.NewHeader("Reason", sessionTimeoutReason))
		_ = d.WriteBye(ctx, bye)
		_ = d.Close()
	}
}

type reInviteAck func(context.Context, *sip.Response, sip.ClientTransaction) error

func (s *dialogSessionTimer) send(d sessionTimerDialog, ctx context.Context, req *sip.Request, ack reInviteAck) (*sip.Response, error) {
	s.mu.Lock()
	a, configured := s.current, s.ctx != nil
	closed := configured && (s.ctx.Err() != nil || s.expiring)
	if s.localRefresher {
		a.refresher = "uac"
	} else {
		a.refresher = "uas"
	}
	username, password := s.username, s.password
	s.mu.Unlock()
	if closed {
		return nil, context.Canceled
	}
	if a.expires == 0 {
		var res *sip.Response
		var err error
		if ack != nil {
			res, err = doSessionRefresh(ctx, d, req.Clone(), ack)
		} else {
			res, err = d.Do(ctx, req.Clone())
		}
		if err == nil && res == nil {
			return nil, errors.New("dialog request ended without a final response")
		}
		if configured && err == nil && res.IsSuccess() {
			s.applyResponse(d, res, a.minimum, time.Now())
		}
		return res, err
	}
	a.expires = max(a.expires, a.minimum)
	var credentials [2]sip.Header
	var authAttempts [2]int
	timerRetries := 0
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		attempt := req.Clone()
		a.writeRequest(attempt)
		for _, auth := range credentials {
			if auth != nil {
				attempt.AppendHeader(auth)
			}
		}
		res, err := doSessionRefresh(ctx, d, attempt, ack)
		if err != nil {
			return nil, err
		}
		if !matchesSessionTimerResponse(attempt, res) {
			return nil, fmt.Errorf("%d did not match session refresh transaction", res.StatusCode)
		}
		switch res.StatusCode {
		case sessionIntervalTooSmall:
			if timerRetries < maxSessionTimerRetries && a.raiseMinimum(res) {
				timerRetries++
				s.mu.Lock()
				s.current.minimum = max(s.current.minimum, a.minimum)
				s.mu.Unlock()
				credentials, authAttempts = [2]sip.Header{}, [2]int{}
				continue
			}
		case sip.StatusUnauthorized, sip.StatusProxyAuthRequired:
			i := 0
			if res.StatusCode == sip.StatusProxyAuthRequired {
				i = 1
			}
			if password != "" && authAttempts[i] < 2 {
				auth, err := sessionTimerAuth(attempt, res, username, password)
				if err != nil {
					return nil, err
				}
				if auth != nil {
					credentials[i] = auth
					authAttempts[i]++
					continue
				}
			}
		}
		if res.IsSuccess() {
			s.applyResponse(d, res, a.minimum, time.Now())
			if req.Method == sip.UPDATE && res.Contact() != nil {
				d.setRemoteContact(res.Contact())
			}
		} else if req.Method == sip.UPDATE {
			return nil, sipgo.ErrDialogResponse{Res: res}
		}
		return res, nil
	}
}

func doSessionRefresh(ctx context.Context, d sessionTimerDialog, req *sip.Request, ack reInviteAck) (*sip.Response, error) {
	tx, err := d.TransactionRequest(ctx, req)
	if err != nil {
		return nil, err
	}
	retain := false
	defer func() {
		if !retain {
			tx.Terminate()
		}
	}()
	for {
		select {
		case res, ok := <-tx.Responses():
			if !ok || res == nil {
				return nil, errors.Join(errors.New("session refresh transaction ended"), tx.Err())
			}
			if res.IsProvisional() {
				continue
			}
			if req.IsInvite() && res.IsSuccess() {
				if !matchesSessionTimerResponse(req, res) {
					return nil, errors.New("2xx response did not match the re-INVITE dialog")
				}
				if err := ack(ctx, res, tx); err != nil {
					return res, err
				}
			}
			retain = req.IsInvite()
			return res, nil
		case <-tx.Done():
			return nil, errors.Join(errors.New("session refresh transaction ended"), tx.Err())
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func matchesSessionTimerResponse(req *sip.Request, res *sip.Response) bool {
	request, requestOK := reliableTransaction(req, req.Method)
	response, responseOK := reliableTransaction(res, req.Method)
	return requestOK && responseOK && request == response && req.To() != nil && res.To() != nil &&
		reliableTag(req.To().Params, "tag") == reliableTag(res.To().Params, "tag")
}

func sessionTimerAuth(req *sip.Request, res *sip.Response, username, password string) (sip.Header, error) {
	challengeName, credentialName := "WWW-Authenticate", "Authorization"
	if res.StatusCode == sip.StatusProxyAuthRequired {
		challengeName, credentialName = "Proxy-Authenticate", "Proxy-Authorization"
	}
	h := res.GetHeader(challengeName)
	if h == nil {
		return nil, nil
	}
	challenge, err := digest.ParseChallenge(h.Value())
	if err != nil {
		return nil, fmt.Errorf("parse session refresh challenge: %w", err)
	}
	credentials, err := digest.Digest(challenge, digest.Options{Method: req.Method.String(), URI: req.Recipient.Addr(), Username: username, Password: password})
	if err != nil {
		return nil, fmt.Errorf("authenticate session refresh: %w", err)
	}
	return sip.NewHeader(credentialName, credentials.String()), nil
}

func (s *dialogSessionTimer) respondRefresh(d sessionTimerDialog, req *sip.Request, tx sip.ServerTransaction, agreement sessionTimerAgreement, send func() error) (bool, error) {
	s.mu.Lock()
	if s.ctx == nil {
		s.mu.Unlock()
		err := send()
		return err == nil, err
	}
	if err := s.ctx.Err(); err != nil {
		s.mu.Unlock()
		return false, err
	}
	if s.expiring {
		s.mu.Unlock()
		return false, tx.Respond(sip.NewResponseFromRequest(req, sip.StatusCallTransactionDoesNotExists, "Call/Transaction Does Not Exist", nil))
	}
	if s.responding {
		s.mu.Unlock()
		return false, tx.Respond(sip.NewResponseFromRequest(req, sip.StatusRequestPending, "Request Pending", nil))
	}
	s.responding = true
	s.mu.Unlock()

	at := time.Now()
	err := send()
	s.mu.Lock()
	s.responding = false
	if err == nil {
		s.setAgreementLocked(d, agreement, false, at)
		s.mu.Unlock()
		return true, nil
	}
	var expiryCtx context.Context
	var cancelExpiry context.CancelFunc
	if s.expiryPending {
		expiryCtx, cancelExpiry = s.expiryContextLocked(d, s.generation)
	}
	s.mu.Unlock()
	sendSessionExpiry(d, expiryCtx, cancelExpiry)
	return false, err
}
