package diago

import (
	"context"
	"errors"
	"net"
	"net/netip"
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

const rtpConfirmPoll = 20 * time.Millisecond

const (
	muLawPayload = iota + 1
	aLawPayload
	telephoneEventPayload
)

type rtpPacketID struct {
	ssrc     uint32
	sequence uint16
}

type connectedAudioWindow struct {
	dialog          *sipgo.Dialog
	direction       string
	confirmed       bool
	sample          ports.ConnectedAudioSample
	nat             *ports.NATMediaTrace
	seen            map[rtpPacketID]struct{}
	startedSequence int64
	readyAt         int64
}

func newConnectedAudioWindow(ctx context.Context, dialog diago.DialogSession) *connectedAudioWindow {
	nat := ports.NATChecks(ctx)
	if !nat && !ports.ConnectedAudioChecks(ctx) && !ports.ResumeAudioChecks(ctx) {
		return nil
	}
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
	window := &connectedAudioWindow{dialog: raw, direction: direction}
	if nat {
		window.nat = &ports.NATMediaTrace{}
	}
	return window
}

func (w *connectedAudioWindow) confirm() bool {
	if w.dialog.LoadState() != sip.DialogStateConfirmed {
		return false
	}
	w.confirmed = true
	return true
}

func (w *connectedAudioWindow) observe(session *media.MediaSession, packet *rtp.Packet, kind uint8, received bool, arrival time.Time) {
	if !w.confirm() {
		return
	}
	from, ok := session.ReadRTPFromAddr.(*net.UDPAddr)
	if !ok {
		return
	}
	expected := session.RTPRemoteAddr()
	if from.Port != expected.Port || !from.IP.Equal(expected.IP) || (!received && from.Zone != expected.Zone) {
		if w.nat != nil {
			if w.nat.UnexpectedPackets == 0 {
				w.nat.UnexpectedSource = rtpNATEndpoint(from)
			}
			w.nat.UnexpectedPackets++
		}
		return
	}
	if !received {
		return
	}
	id := rtpPacketID{ssrc: packet.SSRC, sequence: packet.SequenceNumber}
	if _, duplicate := w.seen[id]; duplicate {
		return
	}
	if w.seen == nil {
		w.seen = make(map[rtpPacketID]struct{})
	}
	w.seen[id] = struct{}{}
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

	var window rtpquality.Window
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
			}
		}
		if stopReading == nil {
			if err := session.Sess.StopRTP(1, rtpConfirmPoll); err != nil {
				return window.Snapshot(), err
			}
		}
		n, err := session.ReadRTP(buf[:], &packet)
		if err != nil {
			if ctx.Err() != nil || errors.Is(err, net.ErrClosed) {
				break
			}
			if timeout, ok := err.(net.Error); stopReading == nil && ok && timeout.Timeout() {
				continue
			}
			return window.Snapshot(), err
		}
		received := n != 0 && len(packet.Payload) > 0
		rejectedSource := n == 0 && session.Sess.RTPNAT == media.RTPNATSymmetricGuarded && session.Sess.ReadRTPFromAddr != nil
		if packet.Version != 2 || (!received && !rejectedSource) {
			continue
		}
		kind := payloadKinds[packet.PayloadType]
		switch kind {
		case muLawPayload, aLawPayload:
			arrival := time.Now()
			if received {
				window.Observe(packet.SSRC, packet.SequenceNumber, packet.Timestamp, arrival, true)
			}
			if stopReading != nil && connected != nil && connected.sample.G711 {
				connected.observe(session.Sess, &packet, kind, received, arrival)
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

func (ex *Executor) observeRTP(ctx context.Context, instanceID string, node *GraphNode, dialog diago.DialogSession, m *diago.DialogMedia, action func() error) error {
	var session *media.RTPSession
	if m != nil {
		session = m.RTPSession()
	}
	if session == nil {
		ex.emitRTPQuality(instanceID, node, rtpquality.Sample{}, nil)
		return errors.New("RTP measurement requires an established call")
	}
	captureCtx, cancel := context.WithTimeout(ctx, time.Minute)
	capture := func() error {
		connected := newConnectedAudioWindow(ctx, dialog)
		if connected != nil && ports.ResumeAudioChecks(ctx) {
			connected.startedSequence = ex.engine.nextActionLogSequence()
		}
		sample, err := captureRTPQuality(captureCtx, session, connected)
		ex.emitRTPQuality(instanceID, node, sample, connected)
		return err
	}
	if action == nil {
		defer cancel()
		return capture()
	}
	captured := make(chan error, 1)
	go func() {
		captured <- capture()
	}()
	err := action()
	cancel()
	return errors.Join(err, <-captured)
}

func (ex *Executor) emitRTPQuality(instanceID string, node *GraphNode, sample rtpquality.Sample, connected *connectedAudioWindow) {
	if ex.engine.emitter != nil {
		data := map[string]any{
			"instanceId": instanceID, "nodeId": node.ID, "callId": callIDOrDefault(node), "rtpQuality": sample,
		}
		if connected != nil && connected.confirmed && connected.dialog.InviteRequest != nil {
			invite := connected.dialog.InviteRequest
			callID, from := invite.CallID(), invite.From()
			if callID != nil && callID.Value() != "" && from != nil {
				if fromTag, _ := from.Params.Get("tag"); fromTag != "" {
					data["connectedAudio"] = connected.sample
					data["sipCallId"] = callID.Value()
					data["sipFromTag"] = fromTag
					data["sipLegDirection"] = connected.direction
					if connected.nat != nil {
						data["natMedia"] = *connected.nat
					}
					if connected.startedSequence != 0 {
						data["audioStartedSequence"] = connected.startedSequence
						if connected.readyAt != 0 {
							data["audioReadyAt"] = connected.readyAt
						}
					}
					if connected.startedSequence != 0 || connected.nat != nil {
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
		}
		ex.engine.emitter.Emit(ports.EventRTPQuality, data)
	}
}
