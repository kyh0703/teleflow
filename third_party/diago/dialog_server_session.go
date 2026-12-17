// SPDX-License-Identifier: MPL-2.0
// SPDX-FileCopyrightText: Copyright (c) 2024, Emir Aganovic

package diago

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	mrand "math/rand/v2"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/emiago/diago/media"
	"github.com/emiago/diago/media/sdp"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type OnReferDialogFunc func(referDialog *DialogClientSession) error

// DialogServerSession represents inbound channel
type DialogServerSession struct {
	*sipgo.DialogServerSession

	dialogCallbacks

	mediaConf    MediaConfig
	closed       atomic.Uint32
	reliable     serverReliableProvisional
	sessionTimer dialogSessionTimer
}

func (d *DialogServerSession) Id() string {
	return d.ID
}

func (d *DialogServerSession) Close() error {
	if !d.closed.CompareAndSwap(0, 1) {
		return nil
	}
	d.sessionTimer.stop()

	e1 := d.closeCallbacks()
	e2 := d.DialogServerSession.Close()
	return errors.Join(e1, e2)
}

func (d *DialogServerSession) FromUser() string {
	return d.InviteRequest.From().Address.User
}

// User that was dialed
func (d *DialogServerSession) ToUser() string {
	return d.InviteRequest.To().Address.User
}

func (d *DialogServerSession) Transport() string {
	return d.InviteRequest.Transport()
}

func (d *DialogServerSession) Trying() error {
	return d.Respond(sip.StatusTrying, "Trying", nil)
}

// Progress sends 100 trying.
//
// Deprecated: Use Trying. It will change behavior to 183 Sesion Progress in future releases
func (d *DialogServerSession) Progress() error {
	return d.Respond(sip.StatusTrying, "Trying", nil)
}

// ProgressMedia sends 183 Session Progress and creates early media
//
// Experimental: Naming of API might change
type ProgressMediaOptions struct {
	// Codecs that will be used
	Codecs []media.Codec

	// RTPNAT exposes MediaSession property
	RTPNAT  int
	Headers []sip.Header
}

func (d *DialogServerSession) ProgressMedia(opts ProgressMediaOptions) (*DialogMedia, error) {
	return d.progressMedia(opts, func(body []byte, headers ...sip.Header) error {
		return d.Respond(sip.StatusSessionInProgress, "Session Progress", body, headers...)
	})
}

func (d *DialogServerSession) progressMedia(opts ProgressMediaOptions, respond func([]byte, ...sip.Header) error) (*DialogMedia, error) {
	codecs := opts.Codecs
	rtpNAT := opts.RTPNAT

	conf := d.mediaConf
	// Let override of formats
	if codecs != nil {
		conf.Codecs = codecs
	}
	conf.rtpNAT = rtpNAT

	med := &DialogMedia{}

	err := func() error {
		if err := med.initMediaSessionFromConf(conf); err != nil {
			return err
		}

		rtpSess := media.NewRTPSession(med.mediaSession)
		if err := med.setupRTPSession(d.InviteRequest.Body(), rtpSess); err != nil {
			return err
		}

		headers := sdpResponseHeaders(opts.Headers)
		body := rtpSess.Sess.LocalSDP(true)
		if err := respond(body, headers...); err != nil {
			return err
		}
		med.registerDialogCallbacks(&d.dialogCallbacks)
		return rtpSess.MonitorBackground()
	}()
	return med, err
}

func (d *DialogServerSession) ProgressMediaOptions(opt ProgressMediaOptions) error {
	d.updateMediaConf(opt.Codecs, opt.RTPNAT)
	med := &DialogMedia{}
	if err := med.initMediaSessionFromConf(d.mediaConf); err != nil {
		return err
	}
	rtpSess := media.NewRTPSession(med.mediaSession)
	sdp := d.InviteRequest.Body()
	if sdp == nil {
		return fmt.Errorf("no sdp present in INVITE")
	}

	if err := med.setupRTPSession(sdp, rtpSess); err != nil {
		return err
	}

	headers := sdpResponseHeaders(opt.Headers)
	body := rtpSess.Sess.LocalSDP(true)
	if err := d.DialogServerSession.Respond(183, "Session Progress", body, headers...); err != nil {
		return err
	}
	med.registerDialogCallbacks(&d.dialogCallbacks)
	return rtpSess.MonitorBackground()
}

func (d *DialogServerSession) Ringing() error {
	return d.Respond(sip.StatusRinging, "Ringing", nil)
}

func (d *DialogServerSession) DialogSIP() *sipgo.Dialog {
	return &d.Dialog
}

func (d *DialogServerSession) RemoteContact() *sip.ContactHeader {
	return d.remoteContact(d.InviteRequest.Contact())
}

func sdpResponseHeaders(extra []sip.Header) []sip.Header {
	headers := make([]sip.Header, 1, 1+len(extra))
	headers[0] = sip.NewHeader("Content-Type", "application/sdp")
	return append(headers, extra...)
}

func (d *DialogServerSession) RespondSDP(body []byte) error {
	return d.respondSDP(body, nil)
}

func (d *DialogServerSession) respondSDP(body []byte, extra []sip.Header) error {
	agreement := d.sessionTimer.initialAgreement()
	headers := append(sdpResponseHeaders(extra), agreement.responseHeaders()...)
	at := time.Now()
	if err := d.DialogServerSession.Respond(200, "OK", body, headers...); err != nil {
		return err
	}
	d.sessionTimer.rememberSDP(body, d.InviteRequest.Body())
	d.sessionTimer.setAgreement(d, agreement, false, at)
	return nil
}

// Answer creates media session and answers
// After this new AudioReader and AudioWriter are created for audio manipulation
// NOTE: Not final API
type AnswerOptions struct {
	// OnMediaUpdate triggers when media update happens. It is blocking func, so make sure you exit
	OnMediaUpdate func(d *DialogMedia)

	// OnRefer is called on successfull REFER handling
	//
	// It creates new dialog (NewDialog) on which you need to call Invite() and Ack()
	// Any error from invite, ack or other processing should be returned for correct Notify handling
	OnRefer func(referDialog *DialogClientSession) error
	// Codecs that will be used
	Codecs []media.Codec

	// RTPNAT is media.MediaSession.RTPNAT
	// Check media.RTPNAT... options
	RTPNAT  int
	Headers []sip.Header
}

// Answer creates media session and answers.
// After this new AudioReader and AudioWriter are created for audio manipulation.
func (d *DialogServerSession) Answer(opt AnswerOptions) (*DialogMedia, error) {
	d.dialogCallbacks.mu.Lock()
	d.onReferDialog = opt.OnRefer
	d.dialogCallbacks.mu.Unlock()

	med := &DialogMedia{}
	med.onMediaUpdate = opt.OnMediaUpdate
	conf := d.mediaConf
	conf.update(opt.Codecs, opt.RTPNAT)
	if err := med.initMediaSessionFromConf(conf); err != nil {
		return nil, err
	}

	d.Dialog.OnState(func(s sip.DialogState) {
		if s == sip.DialogStateEnded {
			med.Close()
		}
	})

	rtpSess := media.NewRTPSession(med.mediaSession)
	return med, d.answerSession(med, rtpSess, opt.Headers)
}

// TODO Change answerOptions because codecs or RTPNAT makes no sense here
func (d *DialogServerSession) AnswerEarlyMedia(m *DialogMedia, opt AnswerOptions) error {
	d.dialogCallbacks.mu.Lock()
	d.onReferDialog = opt.OnRefer
	d.dialogCallbacks.mu.Unlock()

	m.mu.Lock()
	m.onMediaUpdate = opt.OnMediaUpdate
	m.mu.Unlock()

	return d.respondSDP(m.mediaSession.LocalSDP(true), opt.Headers)
}

func (d *DialogServerSession) updateMediaConf(codecs []media.Codec, rtpNAT int) {
	// Let override of formats
	conf := &d.mediaConf
	if codecs != nil {
		conf.Codecs = codecs
	}
	conf.rtpNAT = rtpNAT
}

// answerSession. It allows answering with custom RTP Session.
// NOTE: Not final API
func (d *DialogServerSession) answerSession(med *DialogMedia, rtpSess *media.RTPSession, headers []sip.Header) error {
	// TODO: Use setupRTPSession
	sess := rtpSess.Sess
	sdp := d.InviteRequest.Body()
	if sdp == nil {
		return fmt.Errorf("no sdp present in INVITE")
	}

	if err := sess.RemoteSDP(sdp, false); err != nil {
		return err
	}

	med.registerDialogCallbacks(&d.dialogCallbacks)
	med.mu.Lock()
	med.initRTPSessionUnsafe(sess, rtpSess)
	med.mu.Unlock()

	// This will now block until ACK received with 64*T1 as max.
	// How to let caller to cancel this?
	if err := d.respondSDP(sess.LocalSDP(true), headers); err != nil {
		return err
	}

	// Must be called after media and reader writer is setup
	return rtpSess.MonitorBackground()
}

// AnswerLate does answer with Late offer.
func (d *DialogServerSession) AnswerLate() (*DialogMedia, error) {
	return d.answerLate(d.mediaConf, AnswerOptions{})
}

func (d *DialogServerSession) AnswerLateWithOptions(opt AnswerOptions) (*DialogMedia, error) {
	d.dialogCallbacks.mu.Lock()
	d.onReferDialog = opt.OnRefer
	d.dialogCallbacks.mu.Unlock()

	conf := d.mediaConf
	conf.update(opt.Codecs, opt.RTPNAT)
	return d.answerLate(conf, opt)
}

func (d *DialogServerSession) answerLate(conf MediaConfig, opt AnswerOptions) (*DialogMedia, error) {
	m := &DialogMedia{onMediaUpdate: opt.OnMediaUpdate}
	if err := m.initMediaSessionFromConf(conf); err != nil {
		return nil, err
	}
	sess := m.mediaSession
	rtpSess := media.NewRTPSession(sess)
	localSDP := sess.LocalSDP(false)

	m.mu.Lock()
	m.initRTPSessionUnsafe(sess, rtpSess)
	m.mu.Unlock()
	m.registerDialogCallbacks(&d.dialogCallbacks)

	// This will now block until ACK received with 64*T1 as max.
	// How to let caller to cancel this?
	if err := d.respondSDP(localSDP, opt.Headers); err != nil {
		return nil, err
	}
	// Must be called after media and reader writer is setup
	return m, rtpSess.MonitorBackground()
}

func (d *DialogServerSession) ReadAck(req *sip.Request, tx sip.ServerTransaction) error {
	if d.isReliableInitialACKReplay(req) {
		return nil
	}
	d.dialogCallbacks.mu.Lock()
	mediaHanshaker := d.mediaHanshaker
	d.dialogCallbacks.mu.Unlock()

	var err error
	if mediaHanshaker != nil {
		if body := req.Body(); body != nil {
			err = mediaHanshaker.onRemoteSDP(d.Context(), body, true)
		}
		if err == nil {
			err = mediaHanshaker.onFinalize(d.Context())
		}
	}
	if err != nil {
		e := d.Hangup(d.Context())
		return errors.Join(err, e)
	}

	if err := d.readInviteACK(req, tx); err != nil {
		return err
	}
	if len(req.Body()) != 0 && req.CSeq().SeqNo == d.InviteRequest.CSeq().SeqNo {
		d.sessionTimer.rememberSDP(d.InviteResponse.Body(), req.Body())
	}
	d.confirmReInvite(req)
	return nil
}

func (d *DialogServerSession) Hangup(ctx context.Context) error {
	d.sessionTimer.stop()
	state := d.LoadState()
	if state >= sip.DialogStateConfirmed {
		return d.Bye(ctx)
	}
	return d.Respond(sip.StatusTemporarilyUnavailable, "Temporarly unavailable", nil)
}

func (d *DialogServerSession) Bye(ctx context.Context) error {
	return d.ByeWithHeaders(ctx)
}

func (d *DialogServerSession) ByeWithHeaders(ctx context.Context, headers ...sip.Header) error {
	d.sessionTimer.stop()
	bye := sip.NewRequest(sip.BYE, d.RemoteContact().Address)
	for _, header := range headers {
		bye.AppendHeader(header)
	}
	return d.DialogServerSession.WriteBye(ctx, bye)
}

func (d *DialogServerSession) ReInvite(ctx context.Context) error {
	mediaHanshaker := d.mediaHanshakerLocked()
	if mediaHanshaker == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	return d.reInviteMode(ctx, mediaHanshaker, "")
}

func (d *DialogServerSession) timerLocalContact() *sip.ContactHeader {
	return d.LocalContact()
}

func (d *DialogServerSession) reInviteSDP(ctx context.Context, sdp []byte) ([]byte, error) {
	req, err := newSDPReInviteRequest(d.RemoteContact(), d.LocalContact(), sdp)
	if err != nil {
		return nil, err
	}

	res, err := d.reInviteDo(ctx, req)
	if err != nil {
		return nil, err
	}
	return res.Body(), nil
}

func (d *DialogServerSession) reInviteDo(ctx context.Context, req *sip.Request) (*sip.Response, error) {

	for {
		res, err := d.sessionTimer.send(d, ctx, req, d.ackReInvite)
		if err != nil {
			return nil, err
		}

		if !res.IsSuccess() {
			// https://datatracker.ietf.org/doc/html/rfc3261#section-14.1
			// If a UAC receives a 491 response to a re-INVITE, it SHOULD start a
			//    timer with a value T chosen as follows:
			//       1. If the UAC is the owner of the Call-ID of the dialog ID
			//          (meaning it generated the value), T has a randomly chosen value
			//          between 2.1 and 4 seconds in units of 10 ms.

			//       2. If the UAC is not the owner of the Call-ID of the dialog ID, T
			//          has a randomly chosen value of between 0 and 2 seconds in units
			//          of 10 ms.

			if res.StatusCode == sip.StatusRequestPending {
				select {
				case <-time.After(time.Duration(2000+mrand.IntN(200)*10) * time.Millisecond):
					continue
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}

			return nil, sipgo.ErrDialogResponse{
				Res: res,
			}
		}

		return res, nil
	}
}

func (d *DialogServerSession) ackReInvite(ctx context.Context, res *sip.Response, tx sip.ClientTransaction) error {
	contact := res.Contact()
	if contact == nil {
		contact = d.RemoteContact()
	}
	if contact == nil {
		return errors.New("re-INVITE: no remote Contact for ACK")
	}
	return d.DialogServerSession.WriteReInviteAck(ctx, newReInviteAckRequest(contact.Address, res.CSeq().SeqNo), tx)
}

func (d *DialogServerSession) remoteContactUnsafe() *sip.ContactHeader {
	return d.remoteContact(d.InviteRequest.Contact())
}

// Refer tries todo refer (blind transfer) on call. For more control use ReferOptions
//
// NOTE: It is expected that after calling this you are hanguping call to send BYE
func (d *DialogServerSession) Refer(ctx context.Context, referTo sip.Uri, headers ...sip.Header) error {
	// cont := d.InviteRequest.Contact()
	// return dialogRefer(ctx, d, cont.Address, referTo, headers...)
	return d.ReferOptions(ctx, referTo, ReferServerOptions{
		Headers: headers,
	})
}

type ReferServerOptions struct {
	Headers  []sip.Header
	OnNotify func(statusCode int)
}

func (d *DialogServerSession) ReferOptions(ctx context.Context, referTo sip.Uri, opts ReferServerOptions) error {
	d.referNotify.legacy()
	cont := d.RemoteContact()
	d.dialogCallbacks.mu.Lock()
	if opts.OnNotify != nil {
		d.onReferNotify = opts.OnNotify
	}
	d.dialogCallbacks.mu.Unlock()
	return dialogRefer(ctx, d, cont.Address, referTo, d.LocalContact().Address, opts.Headers...)
}

func (d *DialogServerSession) handleReferNotify(req *sip.Request, tx sip.ServerTransaction) {
	if d.referNotify.handle(req, tx) {
		return
	}
	d.dialogCallbacks.mu.Lock()
	onReferNotify := d.onReferNotify
	d.dialogCallbacks.mu.Unlock()
	dialogHandleReferNotify(d, req, tx, onReferNotify)
}

func (d *DialogServerSession) handleRefer(dg *Diago, req *sip.Request, tx sip.ServerTransaction) error {
	d.dialogCallbacks.mu.Lock()
	onRefDialog := d.onReferDialog
	d.dialogCallbacks.mu.Unlock()
	if onRefDialog == nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptable, "Not Acceptable", nil))
	}

	return dialogHandleRefer(d, dg, req, tx, onRefDialog)
}

func (d *DialogServerSession) handleReInvite(req *sip.Request, tx sip.ServerTransaction) error {
	if err := d.waitUpdateCommit(d.Context()); err != nil {
		return err
	}
	// Check is current pending dialog
	if state := d.LoadState(); state == sip.DialogStateEstablished {
		// RFC 3261 §14.2 — UAS Behavior
		// If a UAS receives an INVITE request for an existing dialog while another INVITE transaction is in progress, it MUST return a 491 (Request Pending) response to the new INVITE.”
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusRequestPending, "Request Pending", nil))
	}

	// NOTE: Calling ReadRequest increases remote CSEQ.
	// We should not call this until dialog is confirmed, otherwise any intermidiate response
	// will have wrong CSEQ
	if err := d.ReadRequest(req, tx); err != nil {
		if errors.Is(err, sipgo.ErrDialogInvalidCseq) {
			// https://datatracker.ietf.org/doc/html/rfc3261#section-14.2
			// 			A UAS that receives a second INVITE before it sends the final
			//    response to a first INVITE with a lower CSeq sequence number on the
			//    same dialog MUST return a 500 (Server Internal Error)  response to the
			//    second INVITE and MUST include a Retry-After header field with a
			//    randomly chosen value of between 0 and 10 seconds.
			res := sip.NewResponseFromRequest(req, sip.StatusInternalServerError, "Internal Server Error", nil)
			res.AppendHeader(sip.NewHeader("Retry-After", strconv.Itoa(rand.IntN(10))))
			return tx.Respond(res)
		}

		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, err.Error(), nil))
	}

	agreement, status, reason := d.sessionTimer.accept(req)
	if status != 0 {
		return sessionTimerReject(req, tx, agreement, status, reason)
	}
	if !d.mediaOffer.TryLock() {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusRequestPending, "Request Pending", nil))
	}
	defer d.mediaOffer.Unlock()

	d.dialogCallbacks.mu.Lock()
	mediaHanshaker := d.mediaHanshaker
	d.dialogCallbacks.mu.Unlock()
	if mediaHanshaker != nil {
		localSDP, unchanged, err := d.sessionTimer.answerSDP(d.Context(), mediaHanshaker, req.Body())
		if err != nil {
			d.dialogCallbacks.abortMedia()
			return errors.Join(
				err,
				tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil)),
			)
		}
		res := sip.NewResponseFromRequest(req, sip.StatusOK, "OK", localSDP)
		res.AppendHeader(d.LocalContact())
		res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		for _, h := range agreement.responseHeaders() {
			res.AppendHeader(h)
		}
		accepted, err := d.sessionTimer.respondRefresh(d, req, tx, agreement, func() error {
			if err := d.respondReInvite(tx, res, !unchanged && len(req.Body()) != 0); err != nil {
				return err
			}
			d.setRemoteContact(req.Contact())
			d.sessionTimer.rememberSDP(localSDP, req.Body())
			return nil
		})
		if !accepted {
			d.dialogCallbacks.abortMedia()
			return err
		}
		return nil
	}

	return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptable, "Not Acceptable", nil))
}

func (d *DialogServerSession) readSIPInfoDTMF(req *sip.Request, tx sip.ServerTransaction) error {
	return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptable, "Not Acceptable", nil))
	// if err := d.ReadRequest(req, tx); err != nil {
	// 	tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
	// 	return
	// }

	// Parse this
	//Signal=1
	// Duration=160
	// reader := bytes.NewReader(req.Body())

	// for {

	// }
}

func (d *DialogServerSession) Hold(ctx context.Context) error {
	d.dialogCallbacks.mu.Lock()
	mediaHanshaker := d.mediaHanshaker
	d.dialogCallbacks.mu.Unlock()
	if mediaHanshaker == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	if err := d.reInviteMode(ctx, mediaHanshaker, sdp.ModeSendonly); err != nil {
		return err
	}
	return nil
}

func (d *DialogServerSession) Unhold(ctx context.Context) error {
	d.dialogCallbacks.mu.Lock()
	mediaHanshaker := d.mediaHanshaker
	d.dialogCallbacks.mu.Unlock()
	if mediaHanshaker == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	if err := d.reInviteMode(ctx, mediaHanshaker, sdp.ModeSendrecv); err != nil {
		return err
	}
	return nil
}

func (d *DialogServerSession) reInviteMode(
	ctx context.Context,
	mediaHanshaker mediaHanshaker,
	mode string,
) error {
	var confirmed *sip.Response
	d.mediaOffer.Lock()
	defer func() { d.finishLocalOffer(confirmed) }()
	sdp, previousAnswer, err := d.sessionTimer.offerSDP(ctx, mediaHanshaker, mode)
	if err != nil {
		return err
	}
	committed := false
	defer func() {
		if !committed {
			d.dialogCallbacks.abortMedia()
		}
	}()
	req, err := newSDPReInviteRequest(d.RemoteContact(), d.LocalContact(), sdp)
	if err != nil {
		return err
	}

	res, err := d.reInviteDo(ctx, req)
	if err != nil {
		return err
	}
	d.setRemoteContact(res.Contact())
	updated, err := sessionRefreshMedia(ctx, mediaHanshaker, previousAnswer, res.Body())
	if err != nil {
		return err
	}
	d.sessionTimer.rememberSDP(sdp, res.Body())
	committed = true
	if updated {
		confirmed = res
	}
	return nil
}
