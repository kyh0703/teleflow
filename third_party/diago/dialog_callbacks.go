// SPDX-License-Identifier: MPL-2.0
// SPDX-FileCopyrightText: Copyright (c) 2024, Emir Aganovic

package diago

import (
	"context"
	"errors"
	"sync"

	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo/sip"
)

type dialogCallbacks struct {
	mu         sync.Mutex
	mediaOffer sync.Mutex

	beforeRequestSend requestSendObserver

	remoteContactTarget *sip.ContactHeader

	mediaHanshaker     mediaHanshaker
	onMediaFailure     func()
	onReferDialog      OnReferDialogFunc
	onReferNotify      func(statusCode int)
	referNotify        referNotifyState
	onClose            []func() error
	onReInviteAck      func(*sip.Response)
	onReInviteAudio    func(*sip.Response, media.Codec)
	pendingReInviteAck *sip.Response
	notifyReInvite     bool
	reInviteAcks       uint64
	reInviteReady      chan struct{}
	updating           bool
	updateCommit       chan struct{}
}

func (d *dialogCallbacks) RTPActivity() (sent, received uint64, active, enabled, ok bool) {
	switch m := d.mediaHanshakerLocked().(type) {
	case *DialogMedia:
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.rtpSession != nil {
			return m.rtpSession.RTPActivity()
		}
	case *DialogWebrtc:
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.rtpSession != nil {
			return m.rtpSession.RTPActivity()
		}
	}
	return 0, 0, false, false, false
}

func (d *dialogCallbacks) WatchNegotiatedAudio(fn func(*sip.Response, media.Codec)) (media.Codec, bool) {
	d.mu.Lock()
	d.onReInviteAudio = fn
	session := d.mediaHanshaker
	d.mu.Unlock()
	return negotiatedAudio(session)
}

func negotiatedAudio(session mediaHanshaker) (media.Codec, bool) {
	switch m := session.(type) {
	case *DialogMedia:
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.RTPPacketWriter == nil || m.mediaSession.Raddr.Port == 0 {
			return media.Codec{}, false
		}
		codec := m.RTPPacketWriter.Codec()
		for _, common := range m.mediaSession.CommonCodecs() {
			if !common.IsAuxiliary() && common.Matches(codec) && common.PayloadType == codec.PayloadType && common.PayloadTypeRecv() == codec.PayloadTypeRecv() {
				return codec, true
			}
		}
	case *DialogWebrtc:
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.RTPPacketWriter != nil {
			codec := m.RTPPacketWriter.Codec()
			return codec, codec.SampleRate != 0 && !codec.IsAuxiliary()
		}
	}
	return media.Codec{}, false
}

func (d *dialogCallbacks) finishLocalOffer(answer *sip.Response) {
	if answer == nil {
		d.mediaOffer.Unlock()
		return
	}
	d.mu.Lock()
	notify, session := d.onReInviteAudio, d.mediaHanshaker
	d.mu.Unlock()
	var codec media.Codec
	var ok bool
	if notify != nil {
		codec, ok = negotiatedAudio(session)
	}
	d.mediaOffer.Unlock()
	if ok {
		notify(answer, codec)
	}
}

func (d *dialogCallbacks) OnReInviteAck(fn func(*sip.Response)) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.onReInviteAck = fn
	d.pendingReInviteAck = nil
}

func (d *dialogCallbacks) respondReInvite(tx sip.ServerTransaction, answer *sip.Response, hasOffer bool) error {
	d.mu.Lock()
	d.pendingReInviteAck, d.notifyReInvite = answer, hasOffer
	d.mu.Unlock()
	err := tx.Respond(answer)
	if err != nil {
		d.mu.Lock()
		if d.pendingReInviteAck == answer {
			d.pendingReInviteAck = nil
		}
		d.mu.Unlock()
	}
	return err
}

func (d *dialogCallbacks) TakeReInviteAck() (received bool, ready <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.reInviteAcks > 0 {
		d.reInviteAcks--
		return true, nil
	}
	if d.reInviteReady == nil {
		d.reInviteReady = make(chan struct{})
	}
	return false, d.reInviteReady
}

func (d *dialogCallbacks) confirmReInvite(req *sip.Request) {
	d.mu.Lock()
	answer, callback := d.pendingReInviteAck, d.onReInviteAck
	if answer == nil || answer.CSeq().SeqNo != req.CSeq().SeqNo {
		d.mu.Unlock()
		return
	}
	d.pendingReInviteAck = nil
	d.reInviteAcks++
	if d.reInviteReady != nil {
		close(d.reInviteReady)
		d.reInviteReady = nil
	}
	if !d.notifyReInvite {
		d.mu.Unlock()
		return
	}
	notify, session := d.onReInviteAudio, d.mediaHanshaker
	d.mu.Unlock()
	if notify != nil {
		if codec, ok := negotiatedAudio(session); ok {
			notify(answer, codec)
		}
	}
	if callback != nil {
		callback(answer)
	}
}

type mediaHanshaker interface {
	onRemoteSDP(ctx context.Context, remoteSDP []byte, offered bool) error
	onLocalSDP(ctx context.Context, answered bool, mode string) ([]byte, error)
	onFinalize(ctx context.Context) error
}

func (d *dialogCallbacks) onFinalize(ctx context.Context) error {
	d.mu.Lock()
	mediaHanshaker := d.mediaHanshaker
	d.mu.Unlock()
	if mediaHanshaker == nil {
		return nil
	}
	return mediaHanshaker.onFinalize(ctx)
}

func (d *dialogCallbacks) abortMedia() {
	d.mu.Lock()
	onMediaFailure := d.onMediaFailure
	d.mu.Unlock()
	if onMediaFailure != nil {
		onMediaFailure()
	}
}

func (d *dialogCallbacks) mediaHanshakerLocked() mediaHanshaker {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.mediaHanshaker
}

func (d *dialogCallbacks) setRemoteContact(contact *sip.ContactHeader) {
	if contact == nil {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.remoteContactTarget = contact.Clone()
}

func (d *dialogCallbacks) remoteContact(defaultContact *sip.ContactHeader) *sip.ContactHeader {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.remoteContactTarget != nil {
		return d.remoteContactTarget
	}
	return defaultContact
}

func (d *dialogCallbacks) closeCallbacks() error {
	d.mu.Lock()
	onClose := d.onClose
	d.onClose = nil
	d.onReInviteAck = nil
	d.onReInviteAudio = nil
	d.pendingReInviteAck = nil
	d.mu.Unlock()

	var err error
	for _, f := range onClose {
		err = errors.Join(err, f())
	}
	return err
}
