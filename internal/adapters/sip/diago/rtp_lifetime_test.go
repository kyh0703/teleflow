package diago

import (
	"context"
	"errors"
	"net"
	"os"
	"testing"
	"testing/synctest"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type timedRTPInput struct {
	*net.UDPConn
	peer     *net.UDPAddr
	deadline chan struct{}
	sequence uint16
}

func (c *timedRTPInput) SetReadDeadline(at time.Time) error {
	if !at.IsZero() {
		close(c.deadline)
	}
	return nil
}

func (c *timedRTPInput) ReadFrom(buf []byte) (int, net.Addr, error) {
	select {
	case <-c.deadline:
		return 0, nil, os.ErrDeadlineExceeded
	case <-time.After(20 * time.Millisecond):
		c.sequence++
		packet := earlyMediaTestPacket(0, c.sequence, 1)
		n, err := packet.MarshalTo(buf)
		return n, c.peer, err
	}
}

func TestMeasuredRTPBeyondOneMinute(t *testing.T) {
	requireUDPNetworking(t)
	for _, action := range []string{"Timeout", "PlayAudio"} {
		t.Run(action, func(t *testing.T) {
			body := []byte("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 8000 RTP/AVP 0\r\n")
			dialog, _ := newTestInboundServerDialog(t, "caller", "callee", "long-call", body)
			m, err := dialog.ProgressMedia(diago.ProgressMediaOptions{Codecs: []media.Codec{media.CodecAudioUlaw}})
			if err != nil {
				t.Fatal(err)
			}
			defer m.Close()
			dialog.DialogSIP().InitWithState(sip.DialogStateConfirmed)
			session := m.RTPSession()
			if err := session.MonitorClose(); err != nil {
				t.Fatal(err)
			}
			if err := session.Sess.Close(); err != nil {
				t.Fatal(err)
			}
			events := &TestEventEmitter{}
			ex := NewExecutor(&Engine{emitter: events}, &InstanceManager{})
			ex.sessions.StoreDialog("callee", "call", dialog)
			ex.sessions.setDialogMedia("callee", "call", dialog, m)
			node := &GraphNode{ID: action, CallID: "call", Data: map[string]any{"measureRtp": true}}
			rtp, rtcp := newNATLoopbackSocket(t), newNATLoopbackSocket(t)
			peer := newNATLoopbackSocket(t).LocalAddr().(*net.UDPAddr)
			if action == "PlayAudio" {
				pcm, err := os.CreateTemp(t.TempDir(), "*.pcm")
				if err != nil {
					t.Fatal(err)
				}
				if err := errors.Join(pcm.Truncate(65*16000), pcm.Close()); err != nil {
					t.Fatal(err)
				}
				node.FilePath = pcm.Name()
				m.RTPPacketWriter.ClockDisable()
			}
			synctest.Test(t, func(t *testing.T) {
				input := &timedRTPInput{UDPConn: rtp, peer: peer, deadline: make(chan struct{})}
				session.Sess.InitWithListeners(input, rtcp, peer)
				const duration = 65 * time.Second
				if action == "Timeout" {
					err = ex.executeTimeout(t.Context(), "callee", node, duration)
				} else {
					m.RTPPacketWriter.ClockEnable()
					defer m.RTPPacketWriter.ClockDisable()
					err = ex.executePlayAudio(t.Context(), "callee", node)
				}
				if err != nil {
					t.Fatal(err)
				}
			})
			if sent, _, _, _, _ := session.RTPActivity(); action == "PlayAudio" && sent != 3250 {
				t.Fatalf("65s of audio sent %d packets", sent)
			}
			finals := events.GetEventsByName(ports.EventRTPQuality)
			if len(finals) != 1 {
				t.Fatalf("expected one final measurement, got %v", finals)
			}
			data := finals[0].Data
			quality := data["rtpQuality"].(rtpquality.Sample)
			if data["timestamp"].(int64)-data["rtpStartedAt"].(int64) != 65000 || quality.Received < 3249 || quality.Received > 3250 || quality.Lost != 0 {
				t.Fatalf("65s at 50 packets/s: %v", data)
			}
		})
	}
}

func TestExecuteRelease_AfterEndedDialogPreservesPeerBYEFailure(t *testing.T) {
	ex, _ := newTestExecutor(t)
	inst := &ManagedInstance{}
	ex.im.instances["caller"] = inst
	dialog := newFakeHangupDialogWithCallID("failed-peer-bye")
	dialog.DialogSIP().InitWithState(sip.DialogStateEnded)
	ex.sessions.StoreDialog("caller", defaultCallID, dialog)
	result := &peerBYEResult{done: make(chan struct{}), err: errors.New("failed to send 200 OK")}
	close(result.done)
	inst.peerBYEs.Store(dialog.DialogSIP(), result)
	if err := ex.executeRelease(t.Context(), "caller", &GraphNode{}); !errors.Is(err, result.err) {
		t.Fatalf("ended dialog lost its peer BYE response error: %v", err)
	}
}

func TestWaitForPeerHangupOnWire(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name, local, peer string
		measure, stop     bool
	}{
		{"outgoing", "caller", "receiver", true, false},
		{"incoming", "receiver", "caller", true, false},
		{"without measurement", "receiver", "caller", false, false},
		{"stop", "caller", "receiver", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
				SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
				SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
			ex.engine.executor = ex
			connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
			node := &GraphNode{ID: "wait", CallID: "primary", Event: "Disconnected", Timeout: time.Millisecond,
				Data: map[string]any{"waitForPeerHangup": true, "measureRtp": tc.measure}}
			wait, stop := context.WithCancel(ctx)
			defer stop()
			done := make(chan error, 1)
			go func() { done <- ex.executeEvent(wait, tc.local, node) }()
			session := ex.sessions.dialogMedia(tc.local, "primary").RTPSession()
			if tc.measure {
				peer := ex.sessions.dialogMedia(tc.peer, "primary").MediaSession()
				ticker := time.NewTicker(20 * time.Millisecond)
				defer ticker.Stop()
				for seq := uint16(1); len(events.GetEventsByName(ports.EventRTPTrend)) == 0; seq++ {
					select {
					case err := <-done:
						t.Fatalf("ended before the peer disconnected: %v", err)
					case <-ctx.Done():
						t.Fatal(ctx.Err())
					case <-ticker.C:
						packet := earlyMediaTestPacket(0, seq, 0x01)
						if err := peer.WriteRTP(&packet); err != nil {
							t.Fatal(err)
						}
					}
				}
			}
			if tc.stop {
				stop()
				if err := <-done; !errors.Is(err, context.Canceled) {
					t.Fatalf("manual stop: %v", err)
				}
				if _, _, active, _, _ := session.RTPActivity(); active {
					t.Fatal("RTP reader still active after stop")
				}
				return
			}
			if err := ex.executeRelease(ctx, tc.peer, node); err != nil {
				t.Fatal(err)
			}
			if err := <-done; err != nil {
				t.Fatal(err)
			}
			if _, ok := ex.sessions.GetDialog(tc.local, "primary"); ok {
				t.Fatal("peer BYE left a live dialog")
			}
			if measured := len(events.GetEventsByName(ports.EventRTPQuality)) > 0; measured != tc.measure {
				t.Fatalf("measurement=%t, want %t", measured, tc.measure)
			}
		})
	}
}

func TestRTPTimeoutFollowsHoldResumeUntilPeerBYE(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	caller := ex.sessions.dialogMedia("caller", "primary")
	receiver := ex.sessions.dialogMedia("receiver", "primary")
	node := &GraphNode{ID: "wait", CallID: "primary", Data: map[string]any{"measureRtp": true}}
	done := make(chan error, 1)
	go func() { done <- ex.executeTimeout(ctx, "receiver", node, time.Hour) }()
	waitForRTP := func(count uint64) {
		t.Helper()
		ticker := time.NewTicker(time.Millisecond)
		defer ticker.Stop()
		for {
			_, received, active, _, _ := receiver.RTPSession().RTPActivity()
			if active && received == count {
				return
			}
			select {
			case err := <-done:
				t.Fatalf("measurement ended during the call: %v", err)
			case <-ctx.Done():
				t.Fatalf("receiver not reading after %d packets, want %d: %v", received, count, ctx.Err())
			case <-ticker.C:
			}
		}
	}
	waitForRTP(0)
	if err := writeConnectedTestRTP(caller, []byte{1, 2, 3}); err != nil {
		t.Fatal(err)
	}
	waitForRTP(3)
	if err := ex.executeHold(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeRetrieve(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	waitForRTP(3)
	if err := writeConnectedTestRTP(caller, []byte{4, 5, 6}); err != nil {
		t.Fatal(err)
	}
	waitForRTP(6)
	if err := ex.executeRelease(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("peer BYE: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("measured Timeout kept waiting after BYE")
	}
	if err := ex.executeRelease(ctx, "receiver", node); err != nil {
		t.Fatalf("release of ended dialog: %v", err)
	}
	finals := events.GetEventsByName(ports.EventRTPQuality)
	if len(finals) != 1 || finals[0].Data["rtpQuality"].(rtpquality.Sample).Received != 6 {
		t.Fatalf("want one quality sample spanning both media generations: %v", finals)
	}
}

func TestRTPMeasurementHandsResumedSocketBackToDTMF(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, _ := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	node := &GraphNode{CallID: "primary", Data: map[string]any{"measureRtp": true}}
	if err := ex.executeHold(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeRetrieve(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeTimeout(ctx, "receiver", node, 30*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	receiver := ex.sessions.dialogMedia("receiver", "primary")
	digitCtx, stop := context.WithTimeout(ctx, 50*time.Millisecond)
	defer stop()
	done := make(chan error, 1)
	go func() {
		_, err := receiveRTPEventDTMF(digitCtx, receiver, "1")
		done <- err
	}()
	select {
	case err := <-done:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("DTMF timeout: %v", err)
		}
	case <-time.After(500 * time.Millisecond):
		_ = receiver.MediaSession().StopRTP(1, 0)
		t.Fatalf("DTMF remained blocked past its deadline: %v", <-done)
	}
	if err := ex.executeSendDTMF(ctx, "caller", &GraphNode{CallID: "primary", Digits: "2"}); err != nil {
		t.Fatal(err)
	}
	if digit, err := receiveRTPEventDTMF(ctx, receiver, "2"); err != nil || digit != '2' {
		t.Fatalf("next DTMF reader got %q, %v", digit, err)
	}
	if err := ex.executeRelease(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
}

func TestRTPTimeoutStopsOnCancelAndExplicitOptOutStopsOnBYE(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	caller, m := ex.sessions.dialogWithMedia("caller", "primary")
	stop := make(chan struct{})
	ex.liveRTPStop = stop
	defer func() {
		close(stop)
		ex.liveRTPWG.Wait()
	}()
	node := &GraphNode{CallID: "primary", Data: map[string]any{"warnRtp": false, "measureRtp": true}}
	ex.watchNegotiatedAudio("caller", node, caller)
	measuring, interrupt := context.WithCancel(ctx)
	defer interrupt()
	done := make(chan error, 1)
	go func() { done <- ex.executeTimeout(measuring, "caller", node, time.Hour) }()
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for {
		if _, _, active, _, _ := m.RTPSession().RTPActivity(); active {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-ticker.C:
		}
	}
	interrupt()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("measurement cancellation: %v", err)
	}
	if _, _, active, _, _ := m.RTPSession().RTPActivity(); active {
		t.Fatal("RTP reader still owns the socket after cancellation")
	}
	if err := ex.executeRelease(ctx, "receiver", node); err != nil {
		t.Fatal(err)
	}
	delay, stopDelay := context.WithTimeout(ctx, 20*time.Millisecond)
	defer stopDelay()
	if err := ex.executeTimeout(delay, "caller", &GraphNode{CallID: "primary"}, time.Hour); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("ordinary delay was interrupted by BYE: %v", err)
	}
	node = &GraphNode{CallID: "primary", Data: map[string]any{"measureRtp": false}}
	short, limit := context.WithTimeout(ctx, time.Second)
	defer limit()
	if err := ex.executeTimeout(short, "caller", node, time.Hour); err != nil {
		t.Errorf("call timeout waited past BYE with measurement disabled: %v", err)
	}
	if err := ex.executeRelease(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	ex.liveRTPWG.Wait()
	traffic := events.GetEventsByName(ports.EventRTPTraffic)
	if len(traffic) < 2 || traffic[len(traffic)-1].Data["final"] != true {
		t.Fatalf("missing traffic baseline or final: %v", traffic)
	}
	for _, event := range traffic {
		if event.Data["warnRtp"] != false {
			t.Fatalf("warning opt-out was not retained: %v", event.Data)
		}
	}
}
