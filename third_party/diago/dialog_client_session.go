// SPDX-License-Identifier: MPL-2.0
// SPDX-FileCopyrightText: Copyright (c) 2024, Emir Aganovic

package diago

import (
	"context"
	"errors"
	"fmt"
	mrand "math/rand/v2"
	"net"
	"strings"
	"sync/atomic"
	"time"

	"github.com/emiago/diago/media"
	"github.com/emiago/diago/media/sdp"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

var (
	ErrClientEarlyMedia = errors.New("Early media detected")
)

// DialogClientSession represents outbound channel
type DialogClientSession struct {
	*sipgo.DialogClientSession

	dialogCallbacks

	mediaConfig         MediaConfig
	pinSIPAdvertisement bool
	closed              atomic.Uint32
	reliable            *reliableClientProvisional
	sessionTimer        dialogSessionTimer
}

func (d *DialogClientSession) Close() error {
	if !d.closed.CompareAndSwap(0, 1) {
		return nil
	}
	d.sessionTimer.stop()
	e1 := d.closeCallbacks()
	e2 := d.DialogClientSession.Close()
	return errors.Join(e1, e2)
}

func (d *DialogClientSession) Id() string {
	return d.ID
}

func (d *DialogClientSession) Hangup(ctx context.Context) error {
	return d.Bye(ctx)
}

func (d *DialogClientSession) Bye(ctx context.Context) error {
	return d.ByeWithHeaders(ctx)
}

func (d *DialogClientSession) ByeWithHeaders(ctx context.Context, headers ...sip.Header) error {
	d.sessionTimer.stop()
	if d.InviteResponse == nil {
		return d.DialogClientSession.Bye(ctx)
	}
	target := &d.InviteRequest.Recipient
	if contact := d.RemoteContact(); contact != nil {
		target = &contact.Address
	}
	bye := sip.NewRequest(sip.BYE, *target)
	for _, header := range headers {
		bye.AppendHeader(header)
	}
	bye.SetSource(d.InviteRequest.Source())
	return d.DialogClientSession.WriteBye(ctx, bye)
}

func (d *DialogClientSession) FromUser() string {
	return d.InviteRequest.From().Address.User
}

func (d *DialogClientSession) ToUser() string {
	return d.InviteRequest.To().Address.User
}

func (d *DialogClientSession) DialogSIP() *sipgo.Dialog {
	return &d.Dialog
}

func (d *DialogClientSession) RemoteContact() *sip.ContactHeader {
	return d.remoteContact(d.InviteResponse.Contact())
}

func (d *DialogClientSession) remoteContactUnsafe() *sip.ContactHeader {
	return d.remoteContact(d.InviteResponse.Contact())
}

// InviteClientOptions is passed on dialog client Invite with extra control over dialog
type InviteClientOptions struct {
	Originator DialogSession
	OnResponse func(res *sip.Response) error

	PRACK       bool
	BeforePRACK func(*sip.Request) func()
	OnEarlySDP  func(*DialogMedia, *sip.Response)

	// OnMediaUpdate called when media is changed.
	// NOTE: you should not block this call as it blocks response processing.
	OnMediaUpdate func(d *DialogMedia)
	// OnRefer is called on successfull REFER handling
	//
	// It creates new dialog (NewDialog) on which you need to call Invite() and Ack()
	// Any error from invite, ack or other processing should be returned for correct Notify handling
	OnRefer OnReferDialogFunc
	// For digest authentication
	Username string
	Password string

	// Custom headers to pass. DO NOT SET THIS to nil
	Headers []sip.Header
	// Stop on early media. ErrClientEarlyMedia will be returned
	EarlyMediaDetect bool

	// RTPNAT is media.MediaSession.RTPNAT, set before media starts
	// Check media.RTPNAT... options
	RTPNAT int
}

// WithAnonymousCaller sets from user Anonymous per RFC
func (o *InviteClientOptions) WithAnonymousCaller() {
	o.Headers = append(o.Headers, &sip.FromHeader{
		DisplayName: "Anonymous",
		Address:     sip.Uri{User: "anonymous", Host: "anonymous.invalid"},
		Params:      sip.NewParams(),
	})
}

// WithCaller allows simpler way modifying caller
func (o *InviteClientOptions) WithCaller(displayName string, callerID string, host string) {
	o.Headers = append(o.Headers, &sip.FromHeader{
		DisplayName: displayName,
		Address:     sip.Uri{User: callerID, Host: host},
		Params:      sip.NewParams(),
	})
}

// Invite sends Invite request and establishes [early] media. Normally you need to call Ack after.
//
// Normal Answer with 200 OK (SDP)
// - You MUST call Ack() after to acknowledge session.
//
// Early Media Detect:
// - EarlyMediaDetect=true must be set as part of options otherwise it ignores early media
// - It RETURNS ErrClientEarlyMedia if remote answers with 183 Session in Progress
// - Media is negotiated and setuped
// - You need to call WaitAnswer() if you want to proceed with answering call
//
// Errors:
// - sipgo.ErrDialogResponse
// - ErrClientEarlyMedia
//
// NOTE: It updates internal invite request so NOT THREAD SAFE.
// If you pass originator it will use originator to set correct from header and avoid media transcoding
func (d *DialogClientSession) Invite(ctx context.Context, opts InviteClientOptions) (*DialogMedia, error) {
	conf := d.mediaConfig
	conf.rtpNAT = opts.RTPNAT

	med := &DialogMedia{}
	if err := med.initMediaSessionFromConf(conf); err != nil {
		return nil, err
	}
	med.registerDialogCallbacks(&d.dialogCallbacks)

	// NOTE: this can be racy
	d.Dialog.OnState(func(s sip.DialogState) {
		if s == sip.DialogStateEnded {
			med.Close()
		}

		if s == sip.DialogStateConfirmed {
			// Do some finalize on ACK?
		}
	})

	if err := d.invite(ctx, med, opts); err != nil {
		if errors.Is(err, ErrClientEarlyMedia) {
			return med, err
		}
		med.Close()
		return nil, err
	}

	return med, nil
}

func (d *DialogClientSession) invite(ctx context.Context, med *DialogMedia, opts InviteClientOptions) error {
	sess := med.mediaSession
	inviteReq := d.InviteRequest
	originator := opts.Originator

	for _, h := range opts.Headers {
		inviteReq.AppendHeader(h)
	}

	if originator != nil {
		// In case originator then:
		// - check do we support this media formats by conf
		// - if we do, then filter and pass to dial endpoint filtered
		origInvite := originator.DialogSIP().InviteRequest
		if fromHDR := inviteReq.From(); fromHDR == nil {
			// From header should be preserved from originator
			fromHDROrig := origInvite.From()
			f := sip.FromHeader{
				DisplayName: fromHDROrig.DisplayName,
				Address:     *fromHDROrig.Address.Clone(),
				Params:      fromHDROrig.Params.Clone(),
			}
			inviteReq.AppendHeader(&f)
		}

		// Avoid transcoding if originator present
		// Check ContentType and body present
		contType := origInvite.ContentType()
		if body := origInvite.Body(); body != nil && (contType != nil && contType.Value() == "application/sdp") {
			// apply remote SDP
			if err := sess.RemoteSDP(body, false); err != nil {
				return fmt.Errorf("failed to apply originator sdp: %w", err)
			}
			// We do not want originator to be remote side, but we want to apply codec filtering
			sess.SetRemoteAddr(&net.UDPAddr{})

			// Now to totally remove transcoding a chance. Leave only one codec of different types
			audioCodec := media.Codec{}
			telEventCodec := media.Codec{}

			codecs := sess.CommonCodecs()
			if len(codecs) == 0 { // No negotiation yet happened
				codecs = sess.Codecs
			}

			for _, c := range codecs {
				// TODO refactor this
				if strings.HasPrefix(c.Name, "telephone-event") {
					if telEventCodec.SampleRate == 0 {
						telEventCodec = c
					}
					continue
				}

				if audioCodec.SampleRate == 0 {
					audioCodec = c
				}
			}

			// TODO: DO we need to be thread safe here?
			// In this case we want to rewrite what should be Offered in our SDP
			// NOTE: Generally this would require Session Fork, but for now we avoid this extra step.
			sessCodecs := sess.Codecs[:0]
			if audioCodec.SampleRate != 0 {
				sessCodecs = append(sessCodecs, audioCodec)
			}

			// TODO: should we only match telephone event with same sampling rate?
			if telEventCodec.SampleRate != 0 {
				sessCodecs = append(sessCodecs, telEventCodec)
			}

			if len(sessCodecs) == 0 {
				return fmt.Errorf("no codecs support found from originator")
			}
			sess.Codecs = sessCodecs
		}
	}

	// This only gets called after session established
	med.onMediaUpdate = opts.OnMediaUpdate
	d.dialogCallbacks.mu.Lock()
	d.onReferDialog = opts.OnRefer
	d.dialogCallbacks.mu.Unlock()

	if opts.PRACK {
		if !Has100rel(inviteReq, "Supported") {
			inviteReq.AppendHeader(sip.NewHeader("Supported", "100rel"))
		}
		d.reliable = &reliableClientProvisional{beforeSend: opts.BeforePRACK, onMedia: opts.OnEarlySDP}
	}

	d.sessionTimer.startRequest(inviteReq, opts.Username, opts.Password)

	if err := d.doInvite(ctx, sess.LocalSDP(false)); err != nil {
		// sess.Close()
		return err
	}
	ansOpts := sipgo.AnswerOptions{
		Username:   opts.Username,
		Password:   opts.Password,
		OnResponse: opts.OnResponse,
	}

	if opts.EarlyMediaDetect {
		return d.waitAnswerEarly(ctx, med, ansOpts)
	}

	return d.waitAnswer(ctx, med, ansOpts)
}

func (d *DialogClientSession) doInvite(ctx context.Context, sd []byte) error {
	inviteReq := d.InviteRequest

	// We have to manually do INVITE
	d.appendInviteContact(inviteReq)
	inviteReq.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	inviteReq.SetBody(sd)

	// We allow changing full from header, but we need to make sure it is correctly set
	if fromHDR := inviteReq.From(); fromHDR != nil {
		fromHDR.Params.Add("tag", sip.GenerateTagN(16))
	}

	// Build here request
	client := d.UA.Client
	if err := sipgo.ClientRequestBuild(client, inviteReq); err != nil {
		return err
	}

	// This only gets called after session established
	// d.onMediaUpdate = opts.OnMediaUpdate
	err := d.DialogClientSession.Invite(ctx, func(c *sipgo.Client, req *sip.Request) error {
		// Do nothing
		return nil
	})
	if err != nil {
		// sess.Close()
		return err
	}
	return nil
}

func (d *DialogClientSession) appendInviteContact(req *sip.Request) {
	contact := &d.UA.ContactHDR
	explicit := req.Contact()
	if explicit == nil {
		req.AppendHeader(contact)
		return
	}
	if !d.pinSIPAdvertisement {
		return
	}

	advertised := *explicit
	advertised.Address.Host = contact.Address.Host
	advertised.Address.Port = contact.Address.Port
	if transport, ok := contact.Address.UriParams.Get("transport"); ok && !advertised.Address.UriParams.Has("transport") {
		advertised.Address.UriParams = advertised.Address.UriParams.Clone()
		advertised.Address.UriParams.Add("transport", transport)
	}
	for i := len(req.Headers()) - 1; i >= 0; i-- {
		name := req.Headers()[i].Name()
		switch sip.HeaderToLower(name) {
		case "contact", "m":
			req.RemoveHeader(name)
		}
	}
	req.AppendHeader(&advertised)
}

// WaitAnswer waits dialog on answer. It should only be used if you have error Invite but still want to continue
// ex. ErrClientEarlyMedia was returned but you want to proceed with answering
func (d *DialogClientSession) WaitAnswer(ctx context.Context, med *DialogMedia, opts sipgo.AnswerOptions) error {
	if med == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	return d.waitAnswer(ctx, med, opts)
}

func (d *DialogClientSession) waitAnswerEarly(ctx context.Context, med *DialogMedia, opts sipgo.AnswerOptions) error {
	sess := med.mediaSession
	onResps := opts.OnResponse

	// Add early media check
	opts.OnResponse = func(res *sip.Response) error {
		// https://datatracker.ietf.org/doc/html/rfc3261#section-8.1.3.2
		// 		UAC MUST treat any provisional response different than 100 that it
		//    does not recognize as 183 (Session Progress).
		// Check any existing
		if onResps != nil {
			if err := onResps(res); err != nil {
				return err
			}
		}

		// handle 183 Session Progress early media
		if res.StatusCode != sip.StatusSessionInProgress {
			return nil
		}

		if cont := res.ContentType(); cont == nil || cont.Value() != "application/sdp" {
			return nil
		}

		remoteSDP := res.Body()
		if remoteSDP == nil {
			return nil
		}

		if err := sess.RemoteSDP(remoteSDP, true); err != nil {
			return err
		}

		if err := sess.Finalize(); err != nil {
			return err
		}

		rtpSess := media.NewRTPSession(sess)
		med.mu.Lock()
		med.initRTPSessionUnsafe(sess, rtpSess)
		if sess.RTPNAT == media.RTPNATSymmetricGuarded {
			med.earlyRemoteSDP = remoteSDP
		} else {
			med.onCloseUnsafe(func() error {
				return rtpSess.Close()
			})
		}
		med.mu.Unlock()

		// Must be called after reader and writer setup due to race
		if err := rtpSess.MonitorBackground(); err != nil {
			return err
		}

		return ErrClientEarlyMedia
	}
	return d.waitAnswer(ctx, med, opts)
}

func (d *DialogClientSession) waitAnswer(ctx context.Context, med *DialogMedia, opts sipgo.AnswerOptions) error {
	observe := opts.OnResponse
	provisionals := 0
	opts.OnResponse = func(res *sip.Response) error {
		if err := d.onReliableResponse(ctx, med, observe, res); err != nil {
			return err
		}
		if d.reliable != nil && res.IsProvisional() {
			provisionals++
			if provisionals == 6 {
				provisionals = 0
				return errContinueReliableInvite
			}
		}
		return nil
	}
	timerRetries := 0
	for {
		err := d.DialogClientSession.WaitAnswer(ctx, opts)
		if errors.Is(err, errContinueReliableInvite) {
			continue
		}
		if err != nil {
			var failure *sipgo.ErrDialogResponse
			if timerRetries == maxSessionTimerRetries || !errors.As(err, &failure) || failure.Res.StatusCode != sessionIntervalTooSmall {
				return err
			}
			retried, retryErr := d.retryInitialSessionTimer(ctx, failure.Res)
			if retryErr != nil {
				return retryErr
			}
			if !retried {
				return err
			}
			timerRetries++
			provisionals = 0
			continue
		}
		break
	}

	remoteSDP := d.InviteResponse.Body()
	if d.reliable != nil && d.reliable.winner != nil {
		winner := d.reliable.winner
		if err := winner.confirm(ctx); err != nil {
			return errors.Join(err, d.endUnusableInvite(ctx))
		}
		if len(remoteSDP) == 0 {
			remoteSDP = winner.sdp
		}
	}
	if len(remoteSDP) == 0 {
		return errors.Join(errors.New("no SDP in response"), d.endUnusableInvite(ctx))
	}

	if err := d.applyRemoteSDP(med, remoteSDP); err != nil {
		return errors.Join(err, d.endUnusableInvite(ctx))
	}
	d.sessionTimer.rememberSDP(d.InviteRequest.Body(), remoteSDP)

	return nil
}

func (d *DialogClientSession) retryInitialSessionTimer(ctx context.Context, res *sip.Response) (bool, error) {
	inviteKey, hasInviteKey := reliableTransaction(d.InviteRequest, sip.INVITE)
	responseKey, hasResponseKey := reliableTransaction(res, sip.INVITE)
	if !hasInviteKey || !hasResponseKey || inviteKey != responseKey || inviteKey.cseq == maxReliableSequence {
		return false, nil
	}
	req := d.InviteRequest.Clone()
	if !d.sessionTimer.retryInitial(req, res) {
		return false, nil
	}
	req.CSeq().SeqNo++
	req.RemoveHeader("Via")
	req.RemoveHeader("Authorization")
	req.RemoveHeader("Proxy-Authorization")
	if d.reliable != nil {
		d.reliable.forks, d.reliable.winner = nil, nil
	}
	d.InviteRequest = req
	return true, d.DialogClientSession.Invite(ctx, sipgo.ClientRequestAddVia)
}

func (d *DialogClientSession) applyRemoteSDP(med *DialogMedia, remoteSDP []byte) error {
	sess := med.mediaSession

	// Apply SDP on existing (Early) media if it exists
	if err := med.checkEarlyMedia(remoteSDP); err != errNoRTPSession {
		return err
	}

	if err := sess.RemoteSDP(remoteSDP, true); err != nil {
		return err
	}

	// Create RTP session. After this no media session configuration should be changed
	rtpSess := media.NewRTPSession(sess)
	med.mu.Lock()
	med.initRTPSessionUnsafe(sess, rtpSess)
	// d.onCloseUnsafe(func() error {
	// 	return rtpSess.Close()
	// })
	med.mu.Unlock()

	// Must be called after reader and writer setup due to race
	return rtpSess.MonitorBackground()
}

// Ack acknowledgeds media
// Before Ack normally you want to setup more stuff like bridging
func (d *DialogClientSession) Ack(ctx context.Context) error {
	inviteRequest := d.InviteRequest
	recipient := inviteRequest.Recipient
	if contact := d.InviteResponse.Contact(); contact != nil {
		recipient = contact.Address
	}

	if err := d.ack(ctx, recipient, nil, d.InviteResponse.CSeq().SeqNo, ""); err != nil {
		return err
	}

	d.sessionTimer.applyResponse(d, d.InviteResponse, d.sessionTimer.initialAgreement().minimum, time.Now())
	mediaHanshaker := d.mediaHanshakerLocked()
	if mediaHanshaker == nil {
		return nil
	}
	return mediaHanshaker.onFinalize(ctx)
}

// AckLate sends ACK with media. Use this in combination with late(delay) offer
// func (d *DialogClientSession) AckLate(ctx context.Context) error {
// 	return d.ack(ctx, d.mediaSession.LocalSDP())
// }

func (d *DialogClientSession) ack(ctx context.Context, remoteTarget sip.Uri, body []byte, sequence uint32, destination string) error {
	// inviteRequest := d.InviteRequest
	// recipient := &inviteRequest.Recipient
	// if contact := d.InviteResponse.Contact(); contact != nil {
	// 	recipient = &contact.Address
	// }
	ackRequest := sip.NewRequest(
		sip.ACK,
		remoteTarget,
	)
	ackRequest.AppendHeader(&sip.CSeqHeader{SeqNo: sequence, MethodName: sip.ACK})
	if destination != "" {
		ackRequest.SetDestination(destination)
	}

	if body != nil {
		// This is delayed offer
		ackRequest.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		ackRequest.SetBody(body)
	}

	if err := d.DialogClientSession.WriteAck(ctx, ackRequest); err != nil {
		return err
	}

	// Now dialog is established and can be add into store
	// if err := DialogsClientCache.DialogStore(ctx, d.ID, d); err != nil {
	// 	return err
	// }
	// d.OnClose(func() error {
	// 	return DialogsClientCache.DialogDelete(context.Background(), d.ID)
	// })
	return nil
}

// ReInvite sends new invite based on current media session
func (d *DialogClientSession) ReInvite(ctx context.Context) error {
	mediaHanshaker := d.mediaHanshakerLocked()
	if mediaHanshaker == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	return d.reInviteMode(ctx, mediaHanshaker, "")
}

func (d *DialogClientSession) timerLocalContact() *sip.ContactHeader {
	return d.LocalContact()
}

func (d *DialogClientSession) reInviteDo(ctx context.Context, req *sip.Request) (*sip.Response, error) {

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

func (d *DialogClientSession) ackReInvite(ctx context.Context, res *sip.Response, tx sip.ClientTransaction) error {
	reliableFork := d.reliable != nil && d.reliable.winner != nil
	contact := res.Contact()
	if reliableFork && contact == nil {
		return errors.New("no Contact in re-INVITE response")
	}
	if contact == nil {
		contact = d.RemoteContact()
	}
	if contact == nil {
		return errors.New("re-INVITE: no remote Contact for ACK")
	}
	ack := newReInviteAckRequest(contact.Address, res.CSeq().SeqNo)
	if reliableFork && d.UA.RewriteContact && len(d.InviteResponse.GetHeaders("Record-Route")) == 0 {
		ack.SetDestination(res.Source())
	}
	return d.DialogClientSession.WriteReInviteAck(ctx, ack, tx)
}

// reInvites withs empty SDP are way to keep alive or do some post media update after receiving offer on 2xx
func (d *DialogClientSession) reInviteKeepAlive(ctx context.Context) error {
	// NOTE: we do not change original invite request
	if d.mediaHanshakerLocked() == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	contact := d.RemoteContact()

	req := sip.NewRequest(sip.INVITE, contact.Address)
	req.AppendHeader(d.LocalContact())

	res, err := d.reInviteDo(ctx, req)
	if err != nil {
		return err
	}

	// Save new remote target contact
	d.setRemoteContact(res.Contact())

	return nil
}

// Refer tries todo refer (blind transfer) on call. For more control use ReferOptions
//
// NOTE: It is expected that after calling this you are hanguping call to send BYE
func (d *DialogClientSession) Refer(ctx context.Context, referTo sip.Uri, headers ...sip.Header) error {
	// cont := d.InviteRequest.Contact()
	// return dialogRefer(ctx, d, cont.Address, referTo, headers...)
	return d.ReferOptions(ctx, referTo, ReferClientOptions{
		Headers: headers,
	})
}

type ReferClientOptions struct {
	Headers []sip.Header
	// OnNotify sends notify status code.
	// If implemented you need to react on different status code.
	OnNotify func(statusCode int)
}

func (d *DialogClientSession) ReferOptions(ctx context.Context, referTo sip.Uri, opts ReferClientOptions) error {
	d.referNotify.legacy()
	cont := d.RemoteContact()
	d.dialogCallbacks.mu.Lock()
	if opts.OnNotify != nil {
		d.onReferNotify = opts.OnNotify
	}
	d.dialogCallbacks.mu.Unlock()
	return dialogRefer(ctx, d, cont.Address, referTo, d.LocalContact().Address, opts.Headers...)
}

func (d *DialogClientSession) handleReferNotify(req *sip.Request, tx sip.ServerTransaction) {
	if d.referNotify.handle(req, tx) {
		return
	}
	d.dialogCallbacks.mu.Lock()
	onReferNotify := d.onReferNotify
	d.dialogCallbacks.mu.Unlock()
	dialogHandleReferNotify(d, req, tx, onReferNotify)
}

func (d *DialogClientSession) handleRefer(dg *Diago, req *sip.Request, tx sip.ServerTransaction) error {
	d.dialogCallbacks.mu.Lock()
	onRefDialog := d.onReferDialog
	d.dialogCallbacks.mu.Unlock()
	if onRefDialog == nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptable, "Not Acceptable", nil))
	}

	return dialogHandleRefer(d, dg, req, tx, onRefDialog)
}

func (d *DialogClientSession) handleReInvite(req *sip.Request, tx sip.ServerTransaction) error {
	if err := d.waitUpdateCommit(d.Context()); err != nil {
		return err
	}
	if err := d.ReadRequest(req, tx); err != nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request - "+err.Error(), nil))
	}

	agreement, status, reason := d.sessionTimer.accept(req)
	if status != 0 {
		return sessionTimerReject(req, tx, agreement, status, reason)
	}
	if !d.mediaOffer.TryLock() {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusRequestPending, "Request Pending", nil))
	}
	defer d.mediaOffer.Unlock()

	mediaHanshaker := d.mediaHanshakerLocked()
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

func (d *DialogClientSession) handleReInviteACK(req *sip.Request, tx sip.ServerTransaction) error {
	mediaHanshaker := d.mediaHanshakerLocked()
	if mediaHanshaker == nil {
		return nil
	}
	if body := req.Body(); body != nil {
		if err := mediaHanshaker.onRemoteSDP(d.Context(), body, true); err != nil {
			return err
		}
	}
	if err := mediaHanshaker.onFinalize(d.Context()); err != nil {
		return err
	}
	d.confirmReInvite(req)
	return nil
}

func (d *DialogClientSession) readSIPInfoDTMF(req *sip.Request, tx sip.ServerTransaction) error {
	return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptable, "Not Acceptable", nil))
}

func (d *DialogClientSession) Hold(ctx context.Context) error {
	mediaHanshaker := d.mediaHanshakerLocked()
	if mediaHanshaker == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	if err := d.reInviteMode(ctx, mediaHanshaker, sdp.ModeSendonly); err != nil {
		return err
	}
	return nil
}

func (d *DialogClientSession) Unhold(ctx context.Context) error {
	mediaHanshaker := d.mediaHanshakerLocked()
	if mediaHanshaker == nil {
		return fmt.Errorf("dialog media is not initialized")
	}
	if err := d.reInviteMode(ctx, mediaHanshaker, sdp.ModeSendrecv); err != nil {
		return err
	}
	return nil
}

func (d *DialogClientSession) reInviteMode(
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
	updated, err := sessionRefreshMedia(ctx, mediaHanshaker, previousAnswer, res.Body())
	if err != nil {
		return err
	}
	d.setRemoteContact(res.Contact())
	d.sessionTimer.rememberSDP(sdp, res.Body())
	committed = true
	if updated {
		confirmed = res
	}
	return nil
}
