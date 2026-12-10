package diago

import (
	"context"
	"errors"
	"mime"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/diago/media/sdp"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

func (ex *Executor) inviteObservingEarlyMedia(ctx context.Context, instanceID string, dialog answerReferDialog, opts diago.InviteClientOptions) (*diago.DialogMedia, error) {
	if opts.PRACK {
		var stop func()
		defer func() {
			if stop != nil {
				stop()
			}
		}()
		opts.OnEarlySDP = func(m *diago.DialogMedia, res *sip.Response) {
			at := time.Now().UnixMilli()
			early := m.MediaSession().Fork()
			if early.RemoteSDP(res.Body(), true) != nil || early.Finalize() != nil {
				return
			}
			if stop != nil {
				stop()
			}
			stop = ex.startEarlyMediaReader(ctx, instanceID, early, res, at)
		}
		next := opts.OnResponse
		opts.OnResponse = func(res *sip.Response) error {
			if res.StatusCode >= 200 && stop != nil {
				stop()
				stop = nil
			}
			if next != nil {
				return next(res)
			}
			return nil
		}
		return dialog.Invite(ctx, opts)
	}
	onResponse := opts.OnResponse
	var progress *sip.Response
	var signalAt int64
	opts.OnResponse = func(res *sip.Response) error {
		at := time.Now().UnixMilli()
		if onResponse != nil {
			if err := onResponse(res); err != nil {
				return err
			}
		}
		if res.StatusCode == sip.StatusSessionInProgress && len(res.Body()) != 0 {
			if contentType := res.ContentType(); contentType != nil {
				if kind, _, err := mime.ParseMediaType(contentType.Value()); err == nil && kind == "application/sdp" {
					progress, signalAt = res, at
					return diago.ErrClientEarlyMedia
				}
			}
		}
		return nil
	}
	m, err := dialog.Invite(ctx, opts)
	client, ok := dialog.(*diago.DialogClientSession)
	if !ok || m == nil || !errors.Is(err, diago.ErrClientEarlyMedia) {
		return m, err
	}

	var stop func()
	if progress != nil {
		earlySession := m.MediaSession().Fork()
		if earlySession.RemoteSDP(progress.Body(), true) == nil && earlySession.Finalize() == nil {
			stop = ex.startEarlyMediaReader(ctx, instanceID, earlySession, progress, signalAt)
			if stop != nil {
				defer stop()
			}
		}
	}
	err = client.WaitAnswer(ctx, m, sipgo.AnswerOptions{
		Username: opts.Username,
		Password: opts.Password,
		OnResponse: func(res *sip.Response) error {
			if res.StatusCode >= 200 && stop != nil {
				stop()
			}
			if onResponse != nil {
				return onResponse(res)
			}
			return nil
		},
	})
	return m, err
}

type earlyMediaSignal struct {
	instanceID    string
	instanceLabel string
	callID        string
	branch        string
	cseq          uint32
	toTag         string
	at            int64
}

func (ex *Executor) startEarlyMediaReader(ctx context.Context, instanceID string, session *media.MediaSession, res *sip.Response, signalAt int64) func() {
	emitter := ex.engine.emitter
	if emitter == nil || session == nil || res == nil || session.Raddr.Port <= 0 || session.Raddr.IP.IsUnspecified() {
		return nil
	}
	callID, via, cseq, to := res.CallID(), res.Via(), res.CSeq(), res.To()
	if callID == nil || via == nil || cseq == nil || cseq.MethodName != sip.INVITE || to == nil {
		return nil
	}
	branch, _ := via.Params.Get("branch")
	toTag, _ := to.Params.Get("tag")
	if callID.Value() == "" || branch == "" || toTag == "" {
		return nil
	}
	_, instanceLabel := ex.engine.actionLogContext(instanceID)
	signal := earlyMediaSignal{
		instanceID: instanceID, instanceLabel: instanceLabel, callID: callID.Value(), branch: branch,
		cseq: cseq.SeqNo, toTag: toTag, at: signalAt,
	}
	var payloads [128]earlyMediaPayload
	if !earlyMediaPayloads(&payloads, session, res.Body()) {
		return nil
	}
	readerCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		readEarlyMedia(readerCtx, session, &payloads, emitter, signal)
	}()
	stop := sync.OnceFunc(func() {
		cancel()
		_ = session.StopRTP(1, 0)
		<-done
		_ = session.StartRTP(1)
	})
	stopOnCancel := context.AfterFunc(ctx, stop)
	return func() {
		stopOnCancel()
		stop()
	}
}

type earlyMediaPayload struct {
	codec      string
	auxiliary  bool
	negotiated bool
}

func earlyMediaPayloads(payloads *[128]earlyMediaPayload, session *media.MediaSession, body []byte) bool {
	desc := sdp.SessionDescription{}
	if err := sdp.Unmarshal(body, &desc); err != nil {
		return false
	}
	if mode := desc.MediaDirection(); mode == "inactive" || mode == sdp.ModeRecvonly {
		return false
	}
	md, err := desc.MediaDescription("audio")
	if err != nil {
		return false
	}
	for _, codec := range [...]media.Codec{
		media.CodecAudioUlaw, media.CodecAudioAlaw, media.CodecAudioG722, media.CodecAudioG729, media.CodecComfortNoise8000,
	} {
		payloads[codec.PayloadType] = earlyMediaPayload{codec: strings.ToUpper(codec.Name), auxiliary: codec.IsAuxiliary()}
	}
	for _, codec := range session.Codecs {
		if codec.IsAuxiliary() && codec.PayloadType < 128 {
			payloads[codec.PayloadType] = earlyMediaPayload{auxiliary: true}
		}
	}
	codecs := make([]media.Codec, len(md.Formats))
	n, _ := media.CodecsFromSDPRead(md.Formats, desc.Values("a"), codecs)
	for _, codec := range codecs[:n] {
		if codec.PayloadType < 128 {
			payloads[codec.PayloadType] = earlyMediaPayload{codec: strings.ToUpper(codec.Name), auxiliary: codec.IsAuxiliary()}
		}
	}
	for _, codec := range session.CommonCodecs() {
		if pt := codec.PayloadTypeRecv(); pt < 128 {
			payloads[pt] = earlyMediaPayload{codec: strings.ToUpper(codec.Name), auxiliary: codec.IsAuxiliary(), negotiated: true}
		}
	}
	return true
}

func readEarlyMedia(ctx context.Context, session *media.MediaSession, payloads *[128]earlyMediaPayload, emitter ports.EventEmitter, signal earlyMediaSignal) {
	var packet rtp.Packet
	buf := make([]byte, media.RTPBufSize)
	var sawRTP, sawAudio, sawMismatch bool
	for ctx.Err() == nil {
		n, err := session.ReadRTP(buf, &packet)
		if err != nil {
			if n > 0 {
				continue
			}
			return
		}
		if ctx.Err() != nil {
			return
		}
		if n == 0 || packet.Version != 2 || len(packet.Payload) == 0 {
			continue
		}
		from, ok := session.ReadRTPFromAddr.(*net.UDPAddr)
		expected := session.RTPRemoteAddr()
		if !ok || from.Port != expected.Port || !from.IP.Equal(expected.IP) {
			continue
		}
		pt := packet.PayloadType
		payload := payloads[pt]
		if payload.auxiliary {
			continue
		}
		if !payload.negotiated {
			if sawMismatch {
				continue
			}
			signal.emit(emitter, "mismatch", payload.codec, pt, time.Now().UnixMilli())
			sawMismatch = true
		} else {
			audible := !sawAudio && nonSilentG711(payload.codec, packet.Payload)
			if sawRTP && !audible {
				continue
			}
			at := time.Now().UnixMilli()
			if !sawRTP {
				signal.emit(emitter, "rtp", payload.codec, pt, at)
				sawRTP = true
			}
			if audible {
				signal.emit(emitter, "audio", payload.codec, pt, at)
				sawAudio = true
			}
		}
		if sawRTP && sawAudio && sawMismatch {
			return
		}
	}
}

func nonSilentG711(codec string, samples []byte) bool {
	var silenceMagnitude byte
	switch codec {
	case "PCMU":
		silenceMagnitude = 0x7f
	case "PCMA":
		silenceMagnitude = 0x55
	default:
		return false
	}
	for _, sample := range samples {
		if sample&0x7f != silenceMagnitude {
			return true
		}
	}
	return false
}

func (s earlyMediaSignal) emit(emitter ports.EventEmitter, kind, codec string, pt uint8, at int64) {
	data := map[string]any{
		"source": "early-media", "instanceId": s.instanceID, "callId": s.callID, "branch": s.branch,
		"cseq": s.cseq, "toTag": s.toTag, "timestamp": at, "signalAt": s.at,
		"kind": kind, "codec": codec, "payloadType": int(pt),
	}
	if s.instanceLabel != "" {
		data["instanceLabel"] = s.instanceLabel
	}
	emitter.Emit(ports.EventEarlyMedia, data)
}
