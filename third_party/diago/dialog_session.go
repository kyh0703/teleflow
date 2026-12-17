// SPDX-License-Identifier: MPL-2.0
// SPDX-FileCopyrightText: Copyright (c) 2024, Emir Aganovic

package diago

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type DialogSession interface {
	Id() string
	Context() context.Context
	Hangup(ctx context.Context) error
	DialogSIP() *sipgo.Dialog
	Do(ctx context.Context, req *sip.Request) (*sip.Response, error)
	Close() error
}

//
// Here are many common functions built for dialog
//

func newDialogReferRequest(d DialogSession, recipient sip.Uri, referTo sip.Uri, referredBy sip.Uri, headers ...sip.Header) (*sip.Request, error) {
	if d.DialogSIP().LoadState() != sip.DialogStateConfirmed {
		return nil, fmt.Errorf("can only be called on answered dialog")
	}

	req := sip.NewRequest(sip.REFER, recipient)
	// Invite request tags must be preserved but switched
	req.AppendHeader(sip.NewHeader("Refer-To", uri2Header(referTo)))
	req.AppendHeader(sip.NewHeader("Referred-By", uri2Header(referredBy)))
	for _, h := range headers {
		if h == nil {
			return nil, fmt.Errorf("refer header is nil")
		}

		switch h.Name() {
		// Avoid duplicates
		case "Refer-To", "refer-to", "Referred-By", "reffered-by":
			req.ReplaceHeader(h)
			continue
		default:
			req.AppendHeader(h)
		}
	}
	return req, nil
}

func dialogRefer(ctx context.Context, d DialogSession, recipient sip.Uri, referTo sip.Uri, referredBy sip.Uri, headers ...sip.Header) error {
	req, err := newDialogReferRequest(d, recipient, referTo, referredBy, headers...)
	if err != nil {
		return err
	}

	res, err := d.Do(ctx, req)
	if err != nil {
		return err
	}

	if res.StatusCode != sip.StatusAccepted {
		return sipgo.ErrDialogResponse{
			Res: res,
		}
	}
	return nil
}

func dialogHandleReferNotify(d DialogSession, req *sip.Request, tx sip.ServerTransaction, onReferNotify func(statusCode int)) {
	// TODO how to know this is refer
	contentTypeHeader := req.ContentType()
	if contentTypeHeader == nil {
		tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
		return
	}
	contentType := contentTypeHeader.Value()
	// For now very basic check
	if !strings.HasPrefix(contentType, "message/sipfrag") {
		tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
		return
	}

	frag := string(req.Body())
	if len(frag) < len("SIP/2.0 100 xx") {
		tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
		return
	}

	tx.Respond(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil))

	code := func() int {
		v := strings.TrimPrefix(frag[:11], "SIP/2.0 ")
		switch v {
		case "100":
			return sip.StatusTrying
		case "200":
			return sip.StatusOK
		default:
			code, _ := strconv.Atoi(v)
			return code
		}
	}()

	if onReferNotify != nil {
		onReferNotify(code)
	} else if code >= 200 {
		d.Hangup(context.TODO())
	}
}

func dialogHandleRefer(d DialogSession, dg *Diago, req *sip.Request, tx sip.ServerTransaction, onReferDialog OnReferDialogFunc) error {
	referTo, err := ReferToURI(req)
	if err != nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
	}
	contact := req.Contact()
	if contact == nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
	}
	referTo, headers, err := referredInvite(referTo, req)
	if err != nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
	}
	if err := tx.Respond(sip.NewResponseFromRequest(req, sip.StatusAccepted, "Accepted", nil)); err != nil {
		return fmt.Errorf("send REFER acceptance: %w", err)
	}
	return dialogReferInvite(d, dg, referTo, contact.Address, onReferDialog, req, headers)
}

func dialogReferInvite(d DialogSession, dg *Diago, referTo sip.Uri, remoteTarget sip.Uri, onReferDialog OnReferDialogFunc, referReq *sip.Request, headers []sip.Header) error {
	notifier := ReferTransaction{d: d, remoteTarget: remoteTarget, Refer: referReq}
	ctx := d.Context()
	if err := notifier.sendNotify(ctx, sip.StatusTrying, "Trying", subState{state: "active", expires: 60}); err != nil {
		dg.log.Debug("REFER progress NOTIFY failed", "error", err)
	}

	opts := NewDialogOptions{}
	if referTo.Scheme == "sips" && !referTo.UriParams.Has("transport") {
		opts.Transport = "tls"
	}
	referDialog, err := dg.NewDialog(referTo, opts)
	status, reason := sip.StatusServiceUnavailable, "Service Unavailable"
	if err == nil {
		var confirmed atomic.Bool
		referDialog.OnState(func(state sip.DialogState) {
			if state == sip.DialogStateConfirmed {
				confirmed.Store(true)
			}
		})
		for _, h := range headers {
			referDialog.InviteRequest.AppendHeader(h)
		}
		err = onReferDialog(referDialog)
		if err == nil && confirmed.Load() {
			status, reason = sip.StatusOK, "OK"
		} else {
			if err == nil {
				err = errors.New("referred INVITE did not establish a dialog")
			}
			var response *sipgo.ErrDialogResponse
			if errors.As(err, &response) && response.Res.StatusCode >= 300 {
				status, reason = response.Res.StatusCode, response.Res.Reason
			}
			if confirmed.Load() {
				byeCtx, cancel := context.WithTimeout(referDialog.Context(), 5*time.Second)
				err = errors.Join(err, referDialog.Hangup(byeCtx))
				cancel()
			}
			err = errors.Join(err, referDialog.Close())
		}
	}
	notifyErr := notifier.sendNotify(ctx, status, reason, subState{state: "terminated", reason: "noresource"})
	return errors.Join(err, notifyErr)
}

type OnReferTransactionFunc func(referTransaction ReferTransaction) error

type ReferTransaction struct {
	d            DialogSession
	Refer        *sip.Request
	referTo      sip.Uri
	tx           sip.ServerTransaction
	dg           *Diago
	remoteTarget sip.Uri
}

func (r *ReferTransaction) Accept(ctx context.Context, opts InviteClientOptions) (*DialogClientSession, error) {
	dg := r.dg
	req := r.Refer
	referToUri := r.referTo

	log := dg.log
	log.Info("Accepting refer")
	if err := r.tx.Respond(sip.NewResponseFromRequest(req, 202, "Accepted", nil)); err != nil {
		return nil, fmt.Errorf("failed to send 202 Accepted")
	}

	referDialog, err := dg.NewDialog(referToUri, NewDialogOptions{})
	if err != nil {
		return nil, err
	}
	// defer referDialog.Close()

	// 	The final NOTIFY sent in response to a REFER MUST indicate
	//    the subscription has been "terminated" with a reason of "noresource".
	//    (The resource being subscribed to is the state of the referenced
	//    request).

	err = func() error {
		if h := req.GetHeader("refered-by"); h != nil {
			opts.Headers = append(opts.Headers, sip.HeaderClone(h))
		}
		if h := req.GetHeader("replaces"); h != nil {
			opts.Headers = append(opts.Headers, sip.HeaderClone(h))
		}

		if _, err := referDialog.Invite(ctx, opts); err != nil {
			return err
		}

		dg.log.Info("OnReferDialog handling failed with", "error", err)
		var resErr *sipgo.ErrDialogResponse
		if errors.As(err, &resErr) {
			return r.sendNotify(ctx, resErr.Res.StatusCode, resErr.Res.Reason, subState{
				state:  "terminated",
				reason: "noresource",
			})
		}

		// If call failed to be established but not yet confirmed
		state := referDialog.LoadState()
		if state == 0 || state == sip.DialogStateEstablished {
			return r.sendNotify(ctx, 400, "Bad Request", subState{
				state:  "terminated",
				reason: "noresource",
			})
		}
		return r.sendNotify(ctx, 200, "OK", subState{
			state:  "terminated",
			reason: "noresource",
		})
	}()
	if err != nil {
		r.sendNotify(ctx, 200, "OK", subState{
			state:  "terminated",
			reason: "noresource",
		})

		referDialog.Close()
		return nil, err
	}
	return referDialog, nil
}

type subState struct {
	state      string
	reason     string
	expires    int
	retryAfter int
}

func (r *ReferTransaction) sendNotify(ctx context.Context, statusCode int, reason string, sub subState) error {
	req := sip.NewRequest(sip.NOTIFY, r.remoteTarget)

	referParams := sip.NewParams()
	referParams.Add("refer", "")

	if r.Refer != nil && r.Refer.CSeq() != nil {
		referParams.Add("id", strconv.FormatUint(uint64(r.Refer.CSeq().SeqNo), 10))
	}

	stateParams := sip.NewParams()
	stateParams.Add(sub.state, "")
	if sub.reason != "" {
		stateParams.Add("reason", sub.reason)
	}
	if sub.retryAfter > 0 {
		stateParams.Add("retry-after", strconv.Itoa(sub.retryAfter))
	}

	if sub.expires > 0 {
		stateParams.Add("expires", strconv.Itoa(sub.expires))
	}

	req.AppendHeader(sip.NewHeader("Event", referParams.ToString(';')))
	req.AppendHeader(sip.NewHeader("Subscription-State", stateParams.ToString(';')))
	req.AppendHeader(sip.NewHeader("Content-Type", "message/sipfrag;version=2.0"))
	frag := fmt.Sprintf("SIP/2.0 %d %s\r\n", statusCode, reason)
	req.SetBody([]byte(frag))

	res, err := r.d.Do(ctx, req)
	if err != nil {
		return err
	}
	if res.StatusCode != 200 {
		return fmt.Errorf("notify received non 200 response. code=%d", res.StatusCode)
	}
	return nil
}

func dialogHandleReferTransaction(d DialogSession, dg *Diago, req *sip.Request, tx sip.ServerTransaction, onReferDialog OnReferTransactionFunc) error {
	log := dg.log
	referTo := req.GetHeader("Refer-To")
	if referTo == nil {
		log.Info("Received REFER without Refer-To header")
		return tx.Respond(sip.NewResponseFromRequest(req, 400, "Bad Request", nil))
	}

	referToUri := sip.Uri{}
	headerParams := sip.NewParams()

	_, err := sip.ParseAddressValue(referTo.Value(), &referToUri, &headerParams)
	if err != nil {
		log.Info("Received REFER but failed to parse Refer-To uri", "error", err)
		return tx.Respond(sip.NewResponseFromRequest(req, 400, "Bad Request", nil))
	}

	contact := req.Contact()
	if contact == nil {
		log.Info("Received REFER but no Contact Header present")
		return tx.Respond(sip.NewResponseFromRequest(req, 400, "Bad Request", []byte("No Contact Header")))
	}

	rtx := ReferTransaction{
		dg:           dg,
		tx:           tx,
		referTo:      referToUri,
		remoteTarget: contact.Address,
		Refer:        req,
	}
	return onReferDialog(rtx)
}
