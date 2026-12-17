package diago

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"

	"github.com/emiago/diago"
	"github.com/emiago/diago/audio"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo/sip"
)

const phoneFrameSamples = 160

var (
	errPhoneDisconnected = errors.New("device audio requires a connected call")
	errPhoneCodec        = errors.New("device audio requires 8 kHz PCMU or PCMA")
	errPhoneFrame        = errors.New("microphone audio requires one 20 ms PCM16 frame")
)

type phoneAudioRegistry struct {
	mu    sync.Mutex
	calls map[string]*phoneAudioCall
}

func (r *phoneAudioRegistry) get(instanceID string) *phoneAudioCall {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.calls[instanceID]
}

type phoneAudioCall struct {
	sipCallID string
	ctx       context.Context
	dialog    diago.DialogSession
	media     *diago.DialogMedia
	speaker   atomic.Bool

	tx         sync.Mutex
	microphone bool
	paused     int
	encoded    [phoneFrameSamples]byte
}

func (ex *Executor) startPhoneAudio(ctx context.Context, instanceID, callID string) func() {
	dialog, m := ex.sessions.dialogWithMedia(instanceID, callID)
	if dialog == nil || m == nil {
		return func() {}
	}
	r := &ex.engine.phoneAudio
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.calls[instanceID] != nil {
		return func() {}
	}
	if r.calls == nil {
		r.calls = make(map[string]*phoneAudioCall)
	}
	ctx, cancel := context.WithCancel(ctx)
	call := &phoneAudioCall{ctx: ctx, dialog: dialog, media: m, sipCallID: dialogSIPCallID(dialog)}
	r.calls[instanceID] = call
	done := make(chan struct{})
	go func() {
		defer close(done)
		var pcm []byte
		receive := func(payload []byte, kind uint8) {
			if !call.speaker.Load() || ex.engine.emitter == nil || ctx.Err() != nil {
				return
			}
			decode := audio.DecodeUlawTo
			if kind == aLawPayload {
				decode = audio.DecodeAlawTo
			}
			if len(pcm) < 2*len(payload) {
				pcm = make([]byte, 2*len(payload))
			}
			n, err := decode(pcm, payload)
			if err != nil {
				return
			}
			ex.engine.emitter.Emit("scenario:phone-audio", map[string]any{
				"instanceId": instanceID, "sipCallId": call.sipCallID, "pcm": base64.StdEncoding.EncodeToString(pcm[:n]),
			})
		}
		node := &GraphNode{CallID: callID}
		if err := ex.observeRTPWithAudio(ctx, instanceID, node, dialog, m, nil, receive); err != nil && ctx.Err() == nil && dialog.Context().Err() == nil {
			ex.engine.emitActionLog("", instanceID, "Phone RTP receive failed: "+err.Error(), "error", WithCallID(callID))
		}
		cancel()
		call.tx.Lock()
		call.microphone = false
		call.tx.Unlock()
		r.mu.Lock()
		delete(r.calls, instanceID)
		r.mu.Unlock()
	}()
	return func() {
		cancel()
		<-done
	}
}

func (ex *Executor) pausePhoneMicrophone(instanceID string) func() {
	call := ex.engine.phoneAudio.get(instanceID)
	if call == nil {
		return func() {}
	}
	call.tx.Lock()
	call.paused++
	call.tx.Unlock()
	return func() {
		call.tx.Lock()
		call.paused--
		call.tx.Unlock()
	}
}

func (c *phoneAudioCall) connected() bool {
	return c.ctx.Err() == nil && c.dialog.Context().Err() == nil && c.dialog.DialogSIP().LoadState() == sip.DialogStateConfirmed
}

func (e *Engine) PhoneMicrophone(instanceID, sipCallID string, microphone, speaker bool) error {
	call := e.phoneAudio.get(instanceID)
	if call == nil || sipCallID == "" || call.sipCallID != sipCallID {
		if !microphone && !speaker {
			return nil
		}
		return errPhoneDisconnected
	}
	call.tx.Lock()
	defer call.tx.Unlock()
	if microphone || speaker {
		if !call.connected() {
			return errPhoneDisconnected
		}
		codec := call.media.RTPPacketWriter.Codec()
		if !codec.Matches(media.CodecAudioUlaw) && !codec.Matches(media.CodecAudioAlaw) {
			return errPhoneCodec
		}
	}
	call.microphone = microphone
	call.speaker.Store(speaker)
	return nil
}

func (e *Engine) PhonePCM(instanceID, sipCallID, pcm string) error {
	const frameSize = phoneFrameSamples * 2
	if len(pcm) != base64.StdEncoding.EncodedLen(frameSize) {
		return errPhoneFrame
	}
	call := e.phoneAudio.get(instanceID)
	if call == nil || sipCallID == "" || call.sipCallID != sipCallID {
		return errPhoneDisconnected
	}
	call.tx.Lock()
	defer call.tx.Unlock()
	if !call.connected() {
		return errPhoneDisconnected
	}
	if !call.microphone {
		return errors.New("phone microphone is disabled")
	}
	if call.paused != 0 {
		return nil
	}
	session, generation := call.media.WatchRTPSession()
	if session == nil || !session.Sess.DuplexRTP() {
		return nil
	}
	var frame [frameSize + 1]byte
	if n, err := base64.StdEncoding.Strict().Decode(frame[:], []byte(pcm)); err != nil || n != frameSize {
		return errPhoneFrame
	}
	err := call.media.RTPPacketWriter.WriteEncodedFrame(func(codec media.Codec) ([]byte, error) {
		if err := generation.Err(); err != nil {
			return nil, err
		}
		if !call.connected() {
			return nil, errPhoneDisconnected
		}
		encode := audio.EncodeUlawTo
		if codec.Matches(media.CodecAudioAlaw) {
			encode = audio.EncodeAlawTo
		} else if !codec.Matches(media.CodecAudioUlaw) {
			return nil, errPhoneCodec
		}
		n, err := encode(call.encoded[:], frame[:frameSize])
		return call.encoded[:n], err
	})
	if err == nil || errors.Is(err, context.Canceled) && generation.Err() != nil {
		return nil
	}
	return fmt.Errorf("send phone microphone: %w", err)
}
