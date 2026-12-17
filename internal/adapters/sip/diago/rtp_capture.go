package diago

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"os"
	"syscall"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

const (
	rtpConfirmPoll   = 20 * time.Millisecond
	rtpTrendInterval = 250 * time.Millisecond
)

const (
	muLawPayload = iota + 1
	aLawPayload
	telephoneEventPayload
)

type connectedAudioWindow struct {
	dialog          *sipgo.Dialog
	direction       string
	sipCallID       string
	startedAt       time.Time
	emitTrend       func(time.Time, rtpquality.Sample)
	onAudio         func([]byte, uint8)
	qualityOnly     bool
	sample          ports.ConnectedAudioSample
	nat             *ports.NATMediaTrace
	quality         rtpquality.Window
	startedSequence int64
	readyAt         int64
}

func newConnectedAudioWindow(ctx context.Context, dialog diago.DialogSession) *connectedAudioWindow {
	nat := ports.NATChecks(ctx)
	var direction string
	switch dialog.(type) {
	case *diago.DialogClientSession:
		direction = "sent"
	case *diago.DialogServerSession:
		direction = "received"
	default:
		return nil
	}
	raw := dialog.DialogSIP()
	if raw == nil {
		return nil
	}
	window := &connectedAudioWindow{dialog: raw, direction: direction, startedAt: time.Now(),
		qualityOnly: !nat && !ports.ConnectedAudioChecks(ctx) && !ports.ResumeAudioChecks(ctx)}
	if nat {
		window.nat = &ports.NATMediaTrace{}
	}
	return window
}

func (w *connectedAudioWindow) confirm() bool {
	if w.dialog.LoadState() != sip.DialogStateConfirmed {
		return false
	}
	if w.sipCallID == "" && w.dialog.InviteRequest != nil {
		if id := w.dialog.InviteRequest.CallID(); id != nil {
			w.sipCallID = id.Value()
		}
	}
	return true
}

func (w *connectedAudioWindow) acceptsSource(session *media.MediaSession, received bool) bool {
	from, ok := session.ReadRTPFromAddr.(*net.UDPAddr)
	if !ok {
		return false
	}
	expected := session.RTPRemoteAddr()
	if from.Port != expected.Port || !from.IP.Equal(expected.IP) || from.Zone != expected.Zone {
		if w.nat != nil {
			if w.nat.UnexpectedPackets == 0 {
				w.nat.UnexpectedSource = rtpNATEndpoint(from)
			}
			w.nat.UnexpectedPackets++
		}
		return false
	}
	return received
}

func (w *connectedAudioWindow) observe(packet *rtp.Packet, kind uint8, arrival time.Time) {
	if w.onAudio != nil {
		w.onAudio(packet.Payload, kind)
	}
	if w.qualityOnly {
		return
	}
	w.sample.AudioPackets++
	codec := "PCMU"
	if kind == aLawPayload {
		codec = "PCMA"
	}
	if nonSilentG711(codec, packet.Payload) {
		w.sample.NonSilentPackets++
		if w.startedSequence != 0 && w.sample.NonSilentPackets == 3 {
			w.readyAt = arrival.UnixMilli()
		}
	}
}

func rtpNATEndpoint(addr *net.UDPAddr) string {
	endpoint := addr.AddrPort()
	if !endpoint.IsValid() || endpoint.Port() == 0 {
		return ""
	}
	return netip.AddrPortFrom(endpoint.Addr().Unmap(), endpoint.Port()).String()
}

func captureRTPQuality(ctx context.Context, session *media.RTPSession, connected *connectedAudioWindow) (rtpquality.Sample, error) {
	if connected != nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithCancel(ctx)
		defer cancel()
		stopOnEnd := context.AfterFunc(connected.dialog.Context(), cancel)
		defer stopOnEnd()
	}
	if connected != nil && connected.nat != nil {
		defer func() {
			expected := session.Sess.RTPRemoteAddr()
			connected.nat.ExpectedSource = rtpNATEndpoint(&expected)
		}()
	}
	var payloadKinds [128]uint8
	codecs := session.Sess.CommonCodecs()
	if len(codecs) == 0 {
		payloadKinds[media.CodecAudioUlaw.PayloadType] = muLawPayload
		payloadKinds[media.CodecAudioAlaw.PayloadType] = aLawPayload
	}
	for _, codec := range codecs {
		pt := int(codec.PayloadTypeRecv())
		if pt >= len(payloadKinds) {
			continue
		}
		switch {
		case codec.Matches(media.CodecTelephoneEvent8000):
			payloadKinds[pt] = telephoneEventPayload
		case codec.Matches(media.CodecAudioUlaw):
			payloadKinds[pt] = muLawPayload
			if connected != nil {
				connected.sample.G711 = true
			}
		case codec.Matches(media.CodecAudioAlaw):
			payloadKinds[pt] = aLawPayload
			if connected != nil {
				connected.sample.G711 = true
			}
		}
	}

	var standalone rtpquality.Window
	window := &standalone
	if connected != nil {
		window = &connected.quality
	}
	var lastTrend time.Time
	var packet rtp.Packet
	buf := make([]byte, media.RTPBufSize)
	var stopReading func()
	var readSocket syscall.RawConn
	defer func() {
		if stopReading != nil {
			stopReading()
		}
		_ = session.Sess.StartRTP(1)
	}()
	if connected == nil {
		stopReading = interruptRTPRead(ctx, session.Sess)
	} else {
		defer connected.confirm()
	}
	for ctx.Err() == nil {
		if connected != nil && connected.dialog.LoadState() == sip.DialogStateEnded {
			break
		}
		if stopReading == nil && connected.confirm() {
			if readSocket == nil {
				var err error
				readSocket, err = session.Sess.RTPReadSocket()
				if err != nil {
					return window.Snapshot(), err
				}
			}
			ready, err := rtpQueueReadable(readSocket)
			if err != nil {
				return window.Snapshot(), err
			}
			if !ready {
				if err := session.Sess.StartRTP(1); err != nil {
					return window.Snapshot(), err
				}
				stopReading = interruptRTPRead(ctx, session.Sess)
				lastTrend = time.Now()
			}
		}
		if stopReading == nil {
			if err := session.Sess.StopRTP(1, rtpConfirmPoll); err != nil {
				return window.Snapshot(), err
			}
			if _, err := session.Sess.ReadRTPRaw(buf); err != nil {
				if ctx.Err() != nil || errors.Is(err, net.ErrClosed) {
					break
				}
				if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
					return window.Snapshot(), err
				}
			}
			continue
		}
		n, err := session.ReadRTP(buf[:], &packet)
		if err != nil {
			if ctx.Err() != nil || errors.Is(err, net.ErrClosed) {
				break
			}
			return window.Snapshot(), err
		}
		received := n != 0 && len(packet.Payload) > 0
		rejectedSource := n == 0 && session.Sess.RTPNAT == media.RTPNATSymmetricGuarded && session.Sess.ReadRTPFromAddr != nil
		if packet.Version != 2 || (!received && !rejectedSource) {
			continue
		}
		kind := payloadKinds[packet.PayloadType]
		if connected != nil && (!connected.confirm() || !connected.acceptsSource(session.Sess, received)) {
			continue
		}
		switch kind {
		case muLawPayload, aLawPayload:
			arrival := time.Now()
			accepted := received && window.Observe(packet.SSRC, packet.SequenceNumber, packet.Timestamp, arrival, true)
			if accepted && connected != nil && connected.emitTrend != nil && connected.sipCallID != "" && arrival.Sub(lastTrend) >= rtpTrendInterval {
				lastTrend = arrival
				connected.emitTrend(arrival, window.Snapshot())
			}
			if accepted && connected != nil && connected.sample.G711 {
				connected.observe(&packet, kind, arrival)
			}
		case telephoneEventPayload:
			if received {
				window.Observe(packet.SSRC, packet.SequenceNumber, packet.Timestamp, time.Time{}, false)
			}
		}
	}
	return window.Snapshot(), nil
}

func rtpQueueReadable(socket syscall.RawConn) (bool, error) {
	var ready bool
	var pollErr error
	if err := socket.Control(func(fd uintptr) {
		ready, pollErr = rtpSocketReadable(fd)
	}); err != nil {
		return false, err
	}
	return ready, pollErr
}

func interruptRTPRead(ctx context.Context, session *media.MediaSession) func() {
	interrupted := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		_ = session.StopRTP(1, 0)
		close(interrupted)
	})
	return func() {
		if !stop() {
			<-interrupted
		}
	}
}

func (ex *Executor) observeRTP(ctx context.Context, instanceID string, node *GraphNode, dialog diago.DialogSession, m *diago.DialogMedia, action func(context.Context) error) error {
	return ex.observeRTPWithAudio(ctx, instanceID, node, dialog, m, action, nil)
}

func (ex *Executor) observeRTPWithAudio(ctx context.Context, instanceID string, node *GraphNode, dialog diago.DialogSession, m *diago.DialogMedia, action func(context.Context) error, onAudio func([]byte, uint8)) error {
	var session *media.RTPSession
	var generation context.Context
	if m != nil {
		session, generation = m.WatchRTPSession()
	}
	if session == nil {
		ex.emitRTPQuality(instanceID, node, rtpquality.Sample{}, nil)
		return errors.New("RTP measurement requires an established call")
	}
	connected := newConnectedAudioWindow(ctx, dialog)
	if connected == nil {
		ex.emitRTPQuality(instanceID, node, rtpquality.Sample{}, nil)
		return errors.New("RTP measurement requires a SIP dialog")
	}
	capture := func(captureCtx context.Context) error {
		recovery := action != nil && node.Data["autoRecoverRtp"] == true
		for {
			m.RTPPacketReader.ResumeRTPSession(session)
			connected.onAudio = onAudio
			if ports.ResumeAudioChecks(ctx) {
				connected.startedSequence = ex.engine.nextActionLogSequence()
			}
			window, stop := context.WithCancelCause(captureCtx)
			stopOnReplace := context.AfterFunc(generation, func() { stop(nil) })
			if emitter := ex.engine.emitter; emitter != nil {
				connected.emitTrend = func(at time.Time, sample rtpquality.Sample) {
					if generation.Err() != nil || window.Err() != nil {
						return
					}
					data := rtpEventData(instanceID, node, connected, at)
					data["rtpTrend"] = sample
					emitter.Emit(ports.EventRTPTrend, data)
				}
			}
			var monitored <-chan struct{}
			if recovery && session.Sess.RTPNAT == media.RTPNATSymmetricGuarded && session.Sess.DuplexRTP() {
				monitored = ex.watchRTPPlayback(window, stop, connected.dialog, dialog, instanceID, callIDOrDefault(node), session)
			}
			sample, err := captureRTPQuality(window, session, connected)
			stopOnReplace()
			stop(nil)
			if monitored != nil {
				<-monitored
			}
			if err == nil && errors.Is(context.Cause(window), errRTPPlaybackGap) &&
				captureCtx.Err() == nil && generation.Err() == nil && connected.dialog.LoadState() == sip.DialogStateConfirmed {
				if err := ex.renegotiateRTP(ctx, instanceID, node, dialog); err != nil {
					return err
				}
				recovery = false
			}
			next, nextGeneration := m.WatchRTPSession()
			if next != nil && next != session {
				if errors.Is(err, os.ErrDeadlineExceeded) {
					err = nil
				}
				if err == nil && captureCtx.Err() == nil && connected.dialog.Context().Err() == nil {
					session, generation = next, nextGeneration
					if connected.qualityOnly {
						connected.quality.BreakContinuity()
					} else {
						connected = newConnectedAudioWindow(ctx, dialog)
					}
					continue
				}
				if !connected.qualityOnly {
					sample = rtpquality.Sample{}
					connected.sample = ports.ConnectedAudioSample{G711: connected.sample.G711}
					connected.nat = nil
					connected.readyAt = 0
				}
			}
			if _, _, meter := ex.engine.actionLogContext(instanceID); meter != nil {
				if sent, received, _, enabled, ok := session.RTPActivity(); ok {
					meter.observe(ports.EventRTPTraffic, map[string]any{
						"instanceId": instanceID, "sipCallId": connected.sipCallID, "sent": sent, "received": received,
						"rxEnabled": enabled, "final": true,
					})
				}
			}
			ex.emitRTPQuality(instanceID, node, sample, connected)
			return err
		}
	}
	if action == nil {
		return capture(ctx)
	}
	captureCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	stopOnEnd := context.AfterFunc(dialog.Context(), cancel)
	defer stopOnEnd()
	captured := make(chan error, 1)
	go func() {
		captured <- capture(captureCtx)
	}()
	err := action(captureCtx)
	cancel()
	return errors.Join(err, <-captured)
}

func rtpEventData(instanceID string, node *GraphNode, connected *connectedAudioWindow, at time.Time) map[string]any {
	started := at
	if connected != nil {
		started = connected.startedAt
	}
	data := map[string]any{
		"instanceId": instanceID, "nodeId": node.ID, "callId": callIDOrDefault(node),
		"timestamp": at.UnixMilli(), "rtpStartedAt": started.UnixMilli(),
	}
	if connected != nil && connected.sipCallID != "" {
		data["sipCallId"] = connected.sipCallID
	}
	return data
}

func (ex *Executor) emitRTPQuality(instanceID string, node *GraphNode, sample rtpquality.Sample, connected *connectedAudioWindow) {
	_, _, meter := ex.engine.actionLogContext(instanceID)
	if ex.engine.emitter != nil || meter != nil {
		data := rtpEventData(instanceID, node, connected, time.Now())
		data["rtpQuality"] = sample
		if connected != nil && connected.sipCallID != "" {
			invite := connected.dialog.InviteRequest
			if from := invite.From(); from != nil {
				if fromTag, _ := from.Params.Get("tag"); fromTag != "" {
					data["sipFromTag"] = fromTag
					data["sipLegDirection"] = connected.direction
					if cseq := invite.CSeq(); cseq != nil {
						data["sipInviteCSeq"] = cseq.SeqNo
					}
					if !connected.qualityOnly {
						data["connectedAudio"] = connected.sample
					}
					if connected.nat != nil {
						data["natMedia"] = *connected.nat
					}
					if connected.startedSequence != 0 {
						data["audioStartedSequence"] = connected.startedSequence
						if connected.readyAt != 0 {
							data["audioReadyAt"] = connected.readyAt
						}
					}
					if answer := connected.dialog.InviteResponse; answer != nil {
						if to := answer.To(); to != nil {
							if toTag, _ := sipTraceTag(to.Params); toTag != "" {
								data["sipToTag"] = toTag
							}
						}
					}
				}
			}
		}
		if meter != nil {
			meter.observe(ports.EventRTPQuality, data)
		}
		if ex.engine.emitter != nil {
			ex.engine.emitter.Emit(ports.EventRTPQuality, data)
		}
	}
}
