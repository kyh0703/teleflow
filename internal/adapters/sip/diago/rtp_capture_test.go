package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"
	"github.com/pion/srtp/v3"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestCaptureRTPQualityReadsWirePacketsAndReturnsOnDeadline(t *testing.T) {
	rtpConn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rtpConn.Close() })
	rtcpConn, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rtcpConn.Close() })
	peer, err := net.Dial("udp4", rtpConn.LocalAddr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { peer.Close() })
	ms := &media.MediaSession{Codecs: []media.Codec{media.CodecAudioUlaw}}
	ms.InitWithListeners(rtpConn, rtcpConn, peer.LocalAddr().(*net.UDPAddr))
	session := media.NewRTPSession(ms)

	for i := range 26 {
		if i == 7 {
			continue
		}
		pkt := rtp.Packet{Header: rtp.Header{Version: 2, SequenceNumber: uint16(i), Timestamp: uint32(160 * i), SSRC: 9}, Payload: []byte{0xff}}
		wire, err := pkt.Marshal()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := peer.Write(wire); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	got, err := captureRTPQuality(ctx, session, nil)
	if err != nil || got.Received != 25 || got.Lost != 1 || got.JitterMS == nil || got.MOS == nil {
		t.Fatalf("wire sample: %+v (%v)", got, err)
	}
	ctx, cancel = context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	missing, err := captureRTPQuality(ctx, session, nil)
	if err != nil || missing.Received != 0 || missing.JitterMS != nil || missing.MOS != nil {
		t.Fatalf("silent sample: %+v (%v)", missing, err)
	}
}

func TestCaptureRTPQualityDoesNotCountNegotiatedDTMFAsAudioLoss(t *testing.T) {
	for _, tc := range []struct {
		name    string
		offered bool
		recvPT  uint8
	}{
		{"remote-offer", false, 110},
		{"remote-answer", true, 101},
	} {
		t.Run(tc.name, func(t *testing.T) {
			session, peer := rtpWithRemoteTelephoneEvent(t, 110, tc.offered)
			for i := range 25 {
				packet := rtp.Packet{Header: rtp.Header{Version: 2, SequenceNumber: uint16(i), Timestamp: uint32(i * 160), SSRC: 9}, Payload: []byte{0xff}}
				if i == 7 {
					packet.PayloadType = tc.recvPT
					packet.Payload = media.DTMFEncode(media.DTMFEvent{Event: 1, Duration: 160, Volume: 10})
				}
				wire, err := packet.Marshal()
				if err != nil {
					t.Fatal(err)
				}
				if _, err := peer.Write(wire); err != nil {
					t.Fatal(err)
				}
			}
			ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
			defer cancel()
			got, err := captureRTPQuality(ctx, session, nil)
			if err != nil || got.Received != 25 || got.Lost != 0 || got.MOS == nil {
				t.Fatalf("wire sample with PT %d: %+v (%v)", tc.recvPT, got, err)
			}
		})
	}
}

func TestCaptureConnectedAudioFromWire(t *testing.T) {
	type frame struct {
		pt      uint8
		seq     uint16
		sample  byte
		foreign bool
	}
	for _, tc := range []struct {
		name   string
		codec  media.Codec
		format string
		frames []frame
		want   ports.ConnectedAudioSample
	}{
		{
			name: "negotiated PCMU silence", codec: media.CodecAudioUlaw, format: "0",
			frames: []frame{{0, 1, 0xff, false}, {0, 2, 0x7f, false}},
			want:   ports.ConnectedAudioSample{G711: true, AudioPackets: 2},
		},
		{
			name: "PCMA on a negotiated dynamic receive payload", codec: media.CodecAudioAlaw, format: "112",
			frames: []frame{
				{112, 65535, 0x01, false}, {112, 0, 0xd5, false}, {112, 1, 0x55, false},
				{112, 2, 0x02, false}, {112, 3, 0x03, false},
			},
			want: ports.ConnectedAudioSample{G711: true, AudioPackets: 5, NonSilentPackets: 3},
		},
		{
			name: "duplicates and unrelated RTP cannot supply audio", codec: media.CodecAudioUlaw, format: "0",
			frames: []frame{
				{0, 1, 0x01, false}, {0, 2, 0xff, false}, {0, 1, 0x01, false}, {0, 1, 0x01, false},
				{0, 3, 0x01, true}, {110, 4, 0x01, false}, {13, 5, 0x01, false}, {8, 6, 0x01, false},
			},
			want: ports.ConnectedAudioSample{G711: true, AudioPackets: 2, NonSilentPackets: 1},
		},
		{
			name: "negotiated PCMU without RTP", codec: media.CodecAudioUlaw, format: "0",
			want: ports.ConnectedAudioSample{G711: true},
		},
		{
			name: "negotiated G722 is unsupported", codec: media.CodecAudioG722, format: "9",
			frames: []frame{{9, 1, 0x01, false}, {9, 2, 0x02, false}, {9, 3, 0x03, false}},
			want:   ports.ConnectedAudioSample{},
		},
		{
			name: "static payload without negotiation cannot prove audio", codec: media.CodecAudioUlaw,
			frames: []frame{{0, 1, 0x01, false}, {0, 2, 0x02, false}, {0, 3, 0x03, false}},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			session, peer := inbandTestMedia(t, tc.codec, media.CodecTelephoneEvent8000, media.CodecComfortNoise8000)
			if tc.format != "" {
				sdp := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP %s 110 13\r\na=rtpmap:110 telephone-event/8000\r\na=rtpmap:13 CN/8000\r\n",
					peer.LocalAddr().(*net.UDPAddr).Port, tc.format)
				if tc.format == "112" {
					sdp += "a=rtpmap:112 PCMA/8000\r\n"
				}
				if err := session.Sess.RemoteSDP([]byte(sdp), false); err != nil {
					t.Fatal(err)
				}
			}
			sent := sendDuringConnectedMeasurement(t, func() error {
				for _, f := range tc.frames {
					packet := earlyMediaTestPacket(f.pt, f.seq, f.sample)
					if f.pt == 110 {
						packet.Payload = media.DTMFEncode(media.DTMFEvent{Event: 1, Duration: 160, Volume: 10})
					}
					if f.foreign {
						if err := writeForeignEarlyMediaPacket(peer.RemoteAddr().(*net.UDPAddr), &packet); err != nil {
							return err
						}
						continue
					}
					wire, err := packet.Marshal()
					if err != nil {
						return err
					}
					if _, err := peer.Write(wire); err != nil {
						return err
					}
				}
				return nil
			})
			dialog := sipgo.Dialog{InviteRequest: sip.NewRequest(sip.INVITE, sip.Uri{})}
			dialog.InitWithState(sip.DialogStateConfirmed)
			observation := connectedAudioWindow{dialog: &dialog, startedSequence: 1}
			ctx, cancel := context.WithTimeout(t.Context(), 75*time.Millisecond)
			defer cancel()
			if _, err := captureRTPQuality(ctx, session, &observation); err != nil {
				t.Fatal(err)
			}
			sent()
			if got := observation.sample; got != tc.want {
				t.Fatalf("connected audio = %+v, want %+v", got, tc.want)
			}
			if (observation.readyAt != 0) != (tc.want.NonSilentPackets >= 3) {
				t.Fatalf("readiness timestamp = %d with %d non-silent packets", observation.readyAt, tc.want.NonSilentPackets)
			}
		})
	}
}

func TestMeasuredRTPEmitsConnectedAudioForBothDialogRoles(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	transport := diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"})
	server := diago.NewDiago(newSIPInfoTestUA(t), transport)
	type answeredCall struct {
		dialog *diago.DialogServerSession
		media  *diago.DialogMedia
		err    error
	}
	answered := make(chan answeredCall, 1)
	if err := server.ServeBackground(ctx, func(dialog *diago.DialogServerSession) {
		m, err := dialog.Answer(diago.AnswerOptions{Codecs: []media.Codec{media.CodecAudioUlaw}})
		answered <- answeredCall{dialog: dialog, media: m, err: err}
		if err == nil {
			<-ctx.Done()
		}
	}); err != nil {
		t.Fatal(err)
	}
	client := diago.NewDiago(newSIPInfoTestUA(t), transport)
	if err := client.ServeBackground(ctx, func(*diago.DialogServerSession) {}); err != nil {
		t.Fatal(err)
	}
	caller, err := client.NewDialog(boundSIPInfoContact(t, server, "udp"), diago.NewDialogOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer caller.Close()
	callerMedia, err := caller.Invite(ctx, diago.InviteClientOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if err := caller.Ack(ctx); err != nil {
		t.Fatal(err)
	}
	var callee answeredCall
	select {
	case callee = <-answered:
		if callee.err != nil {
			t.Fatal(callee.err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}

	emitter := &TestEventEmitter{}
	ex := NewExecutor(&Engine{emitter: emitter}, &InstanceManager{})
	ex.sessions.StoreDialog("caller", "call", caller)
	ex.sessions.setDialogMedia("caller", "call", caller, callerMedia)
	ex.sessions.StoreDialog("callee", "call", callee.dialog)
	ex.sessions.setDialogMedia("callee", "call", callee.dialog, callee.media)

	measured := ports.WithNATChecks(ctx)
	wait := &GraphNode{ID: "callee-wait", CallID: "call", Data: map[string]any{"measureRtp": true}}
	sent := sendDuringConnectedMeasurement(t, func() error {
		return writeConnectedTestRTP(callerMedia, []byte{0x01, 0x02, 0x03, 0x7f})
	})
	if err := ex.executeTimeout(measured, "callee", wait, 100*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	sent()
	pcm := filepath.Join(t.TempDir(), "play.pcm")
	if err := os.WriteFile(pcm, make([]byte, 3200), 0600); err != nil {
		t.Fatal(err)
	}
	play := &GraphNode{ID: "caller-play", CallID: "call", FilePath: pcm, Data: map[string]any{"measureRtp": true}}
	sent = sendDuringConnectedMeasurement(t, func() error {
		return writeConnectedTestRTP(callee.media, []byte{0x01, 0x02, 0x03})
	})
	if err := ex.executePlayAudio(measured, "caller", play); err != nil {
		t.Fatal(err)
	}
	sent()
	quiet := &GraphNode{ID: "caller-wait", CallID: "call", Data: map[string]any{"measureRtp": true}}
	if err := ex.executeTimeout(measured, "caller", quiet, 20*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	foreign, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer foreign.Close()
	sent = sendDuringConnectedMeasurement(t, func() error {
		return writeNATForeignRTP(foreign, &callerMedia.MediaSession().Laddr)
	})
	if err := ex.executeTimeout(measured, "caller", quiet, 75*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	sent()
	packet := earlyMediaTestPacket(0, 10, 0x01)
	sent = sendDuringConnectedMeasurement(t, func() error {
		return callee.media.MediaSession().WriteRTP(&packet)
	})
	if err := ex.executeTimeout(ctx, "caller", quiet, 75*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	sent()

	invite := callee.dialog.InviteRequest
	wireCallID := invite.CallID().Value()
	fromTag, _ := invite.From().Params.Get("tag")
	toTag, _ := callee.dialog.InviteResponse.To().Params.Get("tag")
	if wireCallID == "call" || fromTag == "" || fromTag == toTag {
		t.Fatal("dialog fixture must distinguish SIP identity from logical ID and To tag")
	}
	events := emitter.GetEventsByName(ports.EventRTPQuality)
	if len(events) != 5 {
		t.Fatalf("RTP events = %#v; want exactly one per measured node", events)
	}
	for i, want := range []struct {
		instance, node, direction string
		packets                   int
		remote                    string
	}{
		{"callee", "callee-wait", "received", 4, callerMedia.MediaSession().Laddr.String()},
		{"caller", "caller-play", "sent", 3, callee.media.MediaSession().Laddr.String()},
	} {
		data := events[i].Data
		if data["sipCallId"] != wireCallID || data["sipFromTag"] != fromTag || data["sipToTag"] != toTag ||
			data["sipLegDirection"] != want.direction || data["instanceId"] != want.instance ||
			data["nodeId"] != want.node || data["callId"] != "call" {
			t.Fatalf("event %d attributed incorrectly: %#v", i, data)
		}
		if trace, ok := data["natMedia"].(ports.NATMediaTrace); !ok || trace != (ports.NATMediaTrace{ExpectedSource: want.remote}) {
			t.Fatalf("event %d NAT evidence = %#v; want the negotiated endpoint %s and no foreign packets", i, data["natMedia"], want.remote)
		}
		if data["audioStartedSequence"] != nil || data["audioReadyAt"] != nil {
			t.Fatalf("NAT-only run exposed resume evidence: %#v", data)
		}
		sample, ok := data["connectedAudio"].(ports.ConnectedAudioSample)
		if !ok || sample != (ports.ConnectedAudioSample{G711: true, AudioPackets: want.packets, NonSilentPackets: 3}) {
			t.Fatalf("event %d connected audio = %+v; want %d packets and 3 non-silent", i, sample, want.packets)
		}
		if quality, ok := data["rtpQuality"].(rtpquality.Sample); !ok || quality.Received != want.packets {
			t.Fatalf("event %d RTP quality = %#v; want %d received", i, data["rtpQuality"], want.packets)
		}
	}
	if sample, ok := events[2].Data["connectedAudio"].(ports.ConnectedAudioSample); !ok || sample != (ports.ConnectedAudioSample{G711: true}) {
		t.Fatalf("confirmed measurement without RTP must report an empty G.711 sample: %#v", events[2].Data)
	}
	wantQuiet := ports.NATMediaTrace{ExpectedSource: callee.media.MediaSession().Laddr.String()}
	if trace, ok := events[2].Data["natMedia"].(ports.NATMediaTrace); !ok || trace != wantQuiet {
		t.Fatalf("zero-packet window must retain the expected source: %#v", events[2].Data)
	}
	foreignData := events[3].Data
	wantForeign := ports.NATMediaTrace{
		ExpectedSource: wantQuiet.ExpectedSource, UnexpectedSource: foreign.LocalAddr().String(), UnexpectedPackets: 3,
	}
	if trace, ok := foreignData["natMedia"].(ports.NATMediaTrace); !ok || trace != wantForeign {
		t.Fatalf("foreign RTP evidence = %#v, want %+v", foreignData, wantForeign)
	}
	if sample, ok := foreignData["connectedAudio"].(ports.ConnectedAudioSample); !ok || sample != (ports.ConnectedAudioSample{G711: true}) {
		t.Fatalf("foreign RTP must not supply connected audio: %#v", foreignData)
	}
	if quality, ok := foreignData["rtpQuality"].(rtpquality.Sample); !ok || quality.Received != 0 || quality.ExpectedForLoss != 0 {
		t.Fatalf("unrelated RTP must not supply quality evidence: %#v", foreignData["rtpQuality"])
	}
	data := events[4].Data
	if data["connectedAudio"] != nil || data["natMedia"] != nil || data["sipCallId"] != wireCallID || data["sipFromTag"] != fromTag ||
		data["sipToTag"] != toTag || data["sipLegDirection"] != "sent" {
		t.Fatalf("quality-only RTP must retain call identity without opt-in evidence: %#v", data)
	}
	if quality, ok := data["rtpQuality"].(rtpquality.Sample); !ok || quality.Received != 1 {
		t.Fatalf("opt-out RTP quality = %#v; want one received packet", data["rtpQuality"])
	}
}

func TestMeasuredRTPTrendTracksEachReceiverOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
		SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
	ex.engine.executor = ex
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	dialog, caller := ex.sessions.dialogWithMedia("caller", "primary")
	receiver := ex.sessions.dialogMedia("receiver", "primary")
	wireID := dialog.DialogSIP().InviteRequest.CallID().Value()
	if wireID == "" || wireID == "primary" {
		t.Fatal("expected a wire Call-ID distinct from the scenario alias")
	}

	start := time.Now().UnixMilli()
	captured := make(chan error, 2)
	for _, instance := range []string{"caller", "receiver"} {
		go func() {
			node := &GraphNode{ID: "measure-" + instance, CallID: "primary", Data: map[string]any{"measureRtp": true}}
			captured <- ex.executeTimeout(ctx, instance, node, time.Second)
		}()
	}
	sent := sendDuringConnectedMeasurement(t, func() error {
		ticker := time.NewTicker(20 * time.Millisecond)
		defer ticker.Stop()
		for i := 1; i <= 45; i++ {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-ticker.C:
			}
			seq := uint16(min(i, 31))
			packet := earlyMediaTestPacket(0, seq, 0x01)
			if seq != 4 {
				if err := caller.MediaSession().WriteRTP(&packet); err != nil {
					return err
				}
			}
			if seq%2 == 1 {
				packet = earlyMediaTestPacket(0, (seq+1)/2, 0x02)
				if err := receiver.MediaSession().WriteRTP(&packet); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err := errors.Join(<-captured, <-captured); err != nil {
		t.Fatal(err)
	}
	sent()
	end := time.Now().UnixMilli()
	trends := events.GetEventsByName(ports.EventRTPTrend)
	finals := events.GetEventsByName(ports.EventRTPQuality)
	if len(trends) != 4 || len(finals) != 2 {
		t.Fatalf("expected two live samples per receiver, none during duplicate-only RTP, and one final per receiver: trends=%v finals=%v", trends, finals)
	}
	for _, final := range finals {
		data := final.Data
		instance, _ := data["instanceId"].(string)
		started, _ := data["rtpStartedAt"].(int64)
		finished, _ := data["timestamp"].(int64)
		if data["sipCallId"] != wireID || data["nodeId"] != "measure-"+instance || started < start || finished > end || finished <= started || data["rtpTrend"] != nil {
			t.Fatalf("invalid RTP window: %#v", data)
		}
		received, lost := 30, 1
		if instance == "caller" {
			received, lost = 16, 0
		} else if instance != "receiver" {
			t.Fatalf("unexpected receiver: %q", instance)
		}
		quality, ok := data["rtpQuality"].(rtpquality.Sample)
		if !ok || quality.Received != received || quality.Lost != lost || quality.ExpectedForLoss != received+lost || (quality.MOS != nil) != (received >= 20) {
			t.Fatalf("incorrect final %s quality: %+v", instance, quality)
		}
		last, count, packets := started, 0, 0
		for _, trend := range trends {
			d := trend.Data
			if d["instanceId"] != instance {
				continue
			}
			at, _ := d["timestamp"].(int64)
			if d["sipCallId"] != wireID || d["nodeId"] != data["nodeId"] || d["rtpStartedAt"] != started || at-last < 240 || at >= finished || d["rtpQuality"] != nil {
				t.Fatalf("invalid trend identity, timing or payload: %#v", d)
			}
			sample, ok := d["rtpTrend"].(rtpquality.Sample)
			if !ok || sample.Received <= packets || sample.Received >= received || sample.Lost != lost || sample.ExpectedForLoss != sample.Received+lost || sample.JitterMS == nil {
				t.Fatalf("expected cumulative %s trend before final %+v, got %+v", instance, quality, sample)
			}
			last, packets = at, sample.Received
			count++
		}
		if count != 2 {
			t.Fatalf("expected two distinct %s snapshots, got %d", instance, count)
		}
	}
}

func TestNATMediaDoesNotRecordUnauthenticatedSRTP(t *testing.T) {
	requireUDPNetworking(t)
	newMedia := func() *media.MediaSession {
		session := &media.MediaSession{
			Laddr: net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)}, Codecs: []media.Codec{media.CodecAudioUlaw},
			Mode: "sendrecv", SecureRTP: 1,
		}
		if err := session.Init(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = session.Close() })
		return session
	}
	sender, receiver := newMedia(), newMedia()
	if err := receiver.RemoteSDP(sender.LocalSDP(false), false); err != nil {
		t.Fatal(err)
	}
	if err := sender.RemoteSDP(receiver.LocalSDP(true), true); err != nil {
		t.Fatal(err)
	}
	session := media.NewRTPSession(receiver)
	dialog := sipgo.Dialog{InviteRequest: sip.NewRequest(sip.INVITE, sip.Uri{})}
	dialog.InitWithState(sip.DialogStateConfirmed)
	window := connectedAudioWindow{dialog: &dialog, nat: &ports.NATMediaTrace{}}
	wantTrace := ports.NATMediaTrace{ExpectedSource: sender.Laddr.String()}
	sent := sendDuringConnectedMeasurement(t, func() error {
		packet := earlyMediaTestPacket(0, 1, 0x01)
		return sender.WriteRTP(&packet)
	})
	ctx, cancel := context.WithTimeout(t.Context(), 75*time.Millisecond)
	defer cancel()
	if _, err := captureRTPQuality(ctx, session, &window); err != nil {
		t.Fatal(err)
	}
	sent()
	if want := (ports.ConnectedAudioSample{G711: true, AudioPackets: 1, NonSilentPackets: 1}); window.sample != want || *window.nat != wantTrace {
		t.Fatalf("authenticated RTP did not supply connected audio: audio=%+v NAT=%+v", window.sample, window.nat)
	}

	forged := earlyMediaTestPacket(0, 2, 0x01)
	forged.Payload = make([]byte, 160)
	sent = sendDuringConnectedMeasurement(t, func() error {
		return writeForeignEarlyMediaPacket(&receiver.Laddr, &forged)
	})
	invalid := connectedAudioWindow{dialog: &dialog, nat: &ports.NATMediaTrace{}}
	invalidCtx, stop := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer stop()
	quality, err := captureRTPQuality(invalidCtx, session, &invalid)
	sent()
	if !errors.Is(err, srtp.ErrFailedToVerifyAuthTag) {
		t.Fatalf("forged RTP error = %v, want authentication failure", err)
	}
	if quality.Received != 0 || invalid.sample != (ports.ConnectedAudioSample{G711: true}) || *invalid.nat != wantTrace {
		t.Fatalf("unauthenticated RTP was recorded: quality=%+v audio=%+v NAT=%+v", quality, invalid.sample, invalid.nat)
	}
}

func TestMeasuredRTPDoesNotEmitConnectedAudioBeforeACK(t *testing.T) {
	requireUDPNetworking(t)
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	body := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\n", peer.LocalAddr().(*net.UDPAddr).Port)
	dialog, _ := newTestInboundServerDialog(t, "caller", "callee", "early-call", []byte(body))
	m, err := dialog.ProgressMedia(diago.ProgressMediaOptions{Codecs: []media.Codec{media.CodecAudioUlaw}})
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	for i := range 3 {
		packet := earlyMediaTestPacket(0, uint16(i+1), 0x01)
		wire, err := packet.Marshal()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := peer.WriteToUDP(wire, &m.MediaSession().Laddr); err != nil {
			t.Fatal(err)
		}
	}

	emitter := &TestEventEmitter{}
	ex := NewExecutor(&Engine{emitter: emitter}, &InstanceManager{})
	ex.sessions.StoreDialog("callee", "call", dialog)
	ex.sessions.setDialogMedia("callee", "call", dialog, m)
	node := &GraphNode{ID: "waiting-early", CallID: "call", Data: map[string]any{"measureRtp": true}}
	if err := ex.executeTimeout(ports.WithNATChecks(t.Context()), "callee", node, 75*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	events := emitter.GetEventsByName(ports.EventRTPQuality)
	if len(events) != 1 {
		t.Fatalf("RTP events = %#v; want one RTP quality event", events)
	}
	data := events[0].Data
	if quality, ok := data["rtpQuality"].(rtpquality.Sample); !ok || quality.Received != 0 {
		t.Fatalf("pre-ACK RTP must not supply quality evidence: %#v", data["rtpQuality"])
	}
	if data["connectedAudio"] != nil || data["natMedia"] != nil || data["sipCallId"] != nil || len(emitter.GetEventsByName(ports.EventRTPTrend)) != 0 {
		t.Fatalf("pre-ACK RTP was reported as confirmed media: %#v", emitter.GetEvents())
	}
}

func TestConfirmedMeasurementRejectsBufferedEarlyRTP(t *testing.T) {
	requireUDPNetworking(t)
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	body := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\n", peer.LocalAddr().(*net.UDPAddr).Port)
	dialog, _ := newTestInboundServerDialog(t, "caller", "callee", "buffered-early-call", []byte(body))
	m, err := dialog.ProgressMedia(diago.ProgressMediaOptions{Codecs: []media.Codec{media.CodecAudioUlaw}})
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	for seq := uint16(1); seq <= 3; seq++ {
		packet := earlyMediaTestPacket(0, seq, 0x01)
		wire, err := packet.Marshal()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := peer.WriteToUDP(wire, &m.MediaSession().Laddr); err != nil {
			t.Fatal(err)
		}
	}
	dialog.DialogSIP().InitWithState(sip.DialogStateConfirmed)

	emitter := &TestEventEmitter{}
	ex := NewExecutor(&Engine{emitter: emitter}, &InstanceManager{})
	ex.sessions.StoreDialog("callee", "call", dialog)
	ex.sessions.setDialogMedia("callee", "call", dialog, m)
	node := &GraphNode{ID: "waiting-confirmed", CallID: "call", Data: map[string]any{"measureRtp": true}}
	if err := ex.executeTimeout(ports.WithConnectedAudioChecks(t.Context()), "callee", node, 60*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	events := emitter.GetEventsByName(ports.EventRTPQuality)
	if len(events) != 1 {
		t.Fatalf("RTP events = %#v; want one RTP quality event", events)
	}
	data := events[0].Data
	if quality, ok := data["rtpQuality"].(rtpquality.Sample); !ok || quality.Received != 0 {
		t.Fatalf("queued early RTP must not supply quality evidence: %#v", data["rtpQuality"])
	}
	if sample, ok := data["connectedAudio"].(ports.ConnectedAudioSample); !ok || sample != (ports.ConnectedAudioSample{G711: true}) {
		t.Fatalf("buffered early RTP must not be evidence of connected audio: %#v", data["connectedAudio"])
	}

	sent := sendDuringConnectedMeasurement(t, func() error {
		for seq := uint16(4); seq <= 6; seq++ {
			packet := earlyMediaTestPacket(0, seq, 0x02)
			wire, err := packet.Marshal()
			if err != nil {
				return err
			}
			if _, err := peer.WriteToUDP(wire, &m.MediaSession().Laddr); err != nil {
				return err
			}
		}
		return nil
	})
	if err := ex.executeTimeout(ports.WithConnectedAudioChecks(t.Context()), "callee", node, 60*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	sent()
	events = emitter.GetEventsByName(ports.EventRTPQuality)
	if len(events) != 2 {
		t.Fatalf("RTP events = %#v; want one event per window", events)
	}
	if sample, ok := events[1].Data["connectedAudio"].(ports.ConnectedAudioSample); !ok || sample.NonSilentPackets != 3 {
		t.Fatalf("post-answer RTP on the same socket must be counted: %#v", events[1].Data)
	}
	if quality, ok := events[1].Data["rtpQuality"].(rtpquality.Sample); !ok || quality.Received != 3 {
		t.Fatalf("fresh RTP must supply quality evidence: %#v", events[1].Data["rtpQuality"])
	}
}

func TestConfirmedMeasurementDrainsQueuedUDPDespiteExpiredDeadline(t *testing.T) {
	requireUDPNetworking(t)
	listen := func() *net.UDPConn {
		conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		return conn
	}
	rtpConn, rtcpConn, peer := listen(), listen(), listen()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	reader := &expiredFirstRTPRead{UDPConn: rtpConn, cancel: cancel}
	ms := &media.MediaSession{Codecs: []media.Codec{media.CodecAudioUlaw}}
	ms.InitWithListeners(reader, rtcpConn, peer.LocalAddr().(*net.UDPAddr))
	offer := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\n", peer.LocalAddr().(*net.UDPAddr).Port)
	if err := ms.RemoteSDP([]byte(offer), false); err != nil {
		t.Fatal(err)
	}
	for seq := uint16(1); seq <= 3; seq++ {
		p := earlyMediaTestPacket(0, seq, 0x01)
		wire, err := p.Marshal()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := peer.WriteToUDP(wire, rtpConn.LocalAddr().(*net.UDPAddr)); err != nil {
			t.Fatal(err)
		}
	}
	dialog := sipgo.Dialog{InviteRequest: sip.NewRequest(sip.INVITE, sip.Uri{})}
	dialog.InitWithState(sip.DialogStateConfirmed)
	window := connectedAudioWindow{dialog: &dialog}
	q, err := captureRTPQuality(ctx, media.NewRTPSession(ms), &window)
	if err != nil {
		t.Fatal(err)
	}
	if !reader.expired || reader.received != 3 {
		t.Fatalf("read synchronization: expired deadline = %t, packets = %d", reader.expired, reader.received)
	}
	if q.Received != 0 || window.sample != (ports.ConnectedAudioSample{G711: true}) {
		t.Fatalf("queued RTP must not count for either measurement: quality = %+v, connected audio = %+v", q, window.sample)
	}
}

type expiredFirstRTPRead struct {
	*net.UDPConn
	cancel   context.CancelFunc
	expired  bool
	received int
}

func (c *expiredFirstRTPRead) ReadFrom(b []byte) (int, net.Addr, error) {
	if !c.expired {
		if err := c.UDPConn.SetReadDeadline(time.Unix(1, 0)); err != nil {
			return 0, nil, err
		}
		c.expired = true
	}
	n, addr, err := c.UDPConn.ReadFrom(b)
	if err == nil {
		c.received++
		if c.received == 3 {
			c.cancel()
		}
	}
	return n, addr, err
}

func sendDuringConnectedMeasurement(t *testing.T, send func() error) func() {
	t.Helper()
	done := make(chan struct{})
	var sendErr error
	timer := time.AfterFunc(15*time.Millisecond, func() {
		defer close(done)
		sendErr = send()
	})
	t.Cleanup(func() {
		if !timer.Stop() {
			<-done
		}
	})
	return func() {
		t.Helper()
		<-done
		if sendErr != nil {
			t.Fatal(sendErr)
		}
	}
}

func writeConnectedTestRTP(m *diago.DialogMedia, samples []byte) error {
	for i, sample := range samples {
		packet := earlyMediaTestPacket(0, uint16(i+1), sample)
		if err := m.MediaSession().WriteRTP(&packet); err != nil {
			return err
		}
	}
	return nil
}
