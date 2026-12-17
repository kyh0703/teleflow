package diago

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago/media"
	"github.com/pion/rtp"
)

type dialogTraffic interface {
	RTPActivity() (sent, received uint64, active, enabled, ok bool)
}

func checkRTPCounts(t *testing.T, dialog dialogTraffic, tx, rx uint64) {
	t.Helper()
	if sent, received, _, _, ok := dialog.RTPActivity(); !ok || sent != tx || received != rx {
		t.Fatalf("RTP sent=%d received=%d available=%t, want %d/%d", sent, received, ok, tx, rx)
	}
}

func TestDialogRTPPacketCounts(t *testing.T) {
	dialog := &DialogServerSession{}
	if _, _, active, enabled, ok := dialog.RTPActivity(); ok || enabled || active {
		t.Fatal("unnegotiated dialog claimed measurable media")
	}
	sess, err := media.NewMediaSession(net.IPv4(127, 0, 0, 1), 0)
	if err != nil {
		t.Fatal(err)
	}
	m := &DialogMedia{mediaSession: sess}
	defer m.Close()
	peer, err := media.NewMediaSession(net.IPv4(127, 0, 0, 1), 0)
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	offer := peer.LocalSDP(false)
	if err := m.setupRTPSession(offer, media.NewRTPSession(sess)); err != nil {
		t.Fatal(err)
	}
	m.registerDialogCallbacks(&dialog.dialogCallbacks)
	if err := peer.RemoteSDP(sess.LocalSDP(true), true); err != nil {
		t.Fatal(err)
	}
	if _, _, active, enabled, _ := dialog.RTPActivity(); !enabled || active {
		t.Fatal("idle negotiated media must be receivable but not actively read")
	}
	checkRTPCounts(t, dialog, 0, 0)
	if err := sess.StopRTP(1, 2*time.Second); err != nil {
		t.Fatal(err)
	}
	session := m.RTPSession()
	pkt := rtp.Packet{Header: rtp.Header{Version: 2, SSRC: 123, SequenceNumber: 1}, Payload: []byte{1, 2}}
	buf := make([]byte, media.RTPBufSize)
	poll := time.NewTicker(time.Millisecond)
	defer poll.Stop()
	for _, source := range []uint32{123, 456} {
		pkt.SSRC = source
		if err := session.WriteRTP(&pkt); err != nil {
			t.Fatal(err)
		}
		read := make(chan error, 1)
		go func() {
			var got rtp.Packet
			_, err := session.ReadRTP(buf, &got)
			if err == nil && (got.SSRC != source || got.PayloadType != 0) {
				err = errors.New("wrong RTP packet delivered")
			}
			read <- err
		}()
		for {
			if _, _, active, _, _ := dialog.RTPActivity(); active {
				break
			}
			select {
			case err := <-read:
				t.Fatalf("read ended before reporting receiver activity: %v", err)
			case <-poll.C:
			}
		}
		pkt.PayloadType = 112
		if err := peer.WriteRTP(&pkt); err != nil {
			t.Fatal(err)
		}
		pkt.PayloadType = 0
		if err := peer.WriteRTP(&pkt); err != nil {
			t.Fatal(err)
		}
		if err := <-read; err != nil {
			t.Fatal(err)
		}
		if _, _, active, _, _ := dialog.RTPActivity(); active {
			t.Fatal("finished read still reported active")
		}
	}
	checkRTPCounts(t, dialog, 2, 2)
	for _, mode := range []string{"inactive", "sendonly", "recvonly", "sendrecv"} {
		if _, err := m.handleMediaUpdate([]byte(strings.Replace(string(offer), "a=sendrecv", "a="+mode, 1))); err != nil {
			t.Fatal(err)
		}
		if _, _, _, enabled, _ := dialog.RTPActivity(); enabled != (mode == "sendonly" || mode == "sendrecv") {
			t.Fatalf("wrong receive capability for remote %s", mode)
		}
		if err := m.RTPSession().WriteRTP(&pkt); err != nil {
			t.Fatal(err)
		}
	}
	checkRTPCounts(t, dialog, 4, 2)
	if err := m.Close(); err != nil {
		t.Fatal(err)
	}
	if err := m.RTPSession().WriteRTP(&pkt); !errors.Is(err, net.ErrClosed) {
		t.Fatalf("write after close: %v", err)
	}
	checkRTPCounts(t, dialog, 4, 2)
}

func TestWebRTCDialogRTPPacketCounts(t *testing.T) {
	dialog := &DialogClientSession{}
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	create := func() *media.MediaSessionWebrtc {
		conf, err := prepareWebrtcConfig(media.MediaSessionWebrtcConfig{
			IncludeLoopback: true,
			IPFamilies:      []media.ICEIPFamily{media.ICEIPFamilyIPv4},
			IPFilter:        netip.Addr.IsLoopback,
			CandidateTypes:  []media.ICECandidateType{media.ICECandidateHost},
		})
		if err != nil {
			t.Fatal(err)
		}
		s := &media.MediaSessionWebrtc{Codecs: []media.Codec{media.CodecAudioUlaw}}
		t.Cleanup(func() { _ = s.Close() })
		if err := s.Init(ctx, conf); err != nil {
			t.Fatal(err)
		}
		return s
	}
	local, peer := create(), create()
	offer, err := local.LocalSDP(ctx, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := peer.RemoteSDP(ctx, offer, false); err != nil {
		t.Fatal(err)
	}
	answer, err := peer.LocalSDP(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	if err := local.RemoteSDP(ctx, answer, true); err != nil {
		t.Fatal(err)
	}
	ready := make(chan error, 1)
	go func() { ready <- peer.Finalize(ctx) }()
	if err := errors.Join(local.Finalize(ctx), <-ready); err != nil {
		t.Fatal(err)
	}
	m := &DialogWebrtc{}
	m.Init(local, media.NewRTPSessionWebrtc(local))
	defer m.Close()
	m.registerDialogCallbacks(&dialog.dialogCallbacks)
	if _, _, _, enabled, _ := dialog.RTPActivity(); !enabled {
		t.Fatal("WebRTC receive disabled after negotiation")
	}
	if err := local.StopRTP(1, time.Second); err != nil {
		t.Fatal(err)
	}
	pkt := rtp.Packet{Header: rtp.Header{Version: 2, SSRC: 123, SequenceNumber: 1}, Payload: []byte{1, 2}}
	if err := m.RTPSession().WriteRTP(&pkt); err != nil {
		t.Fatal(err)
	}
	if err := peer.WriteRTP(&pkt); err != nil {
		t.Fatal(err)
	}
	var received rtp.Packet
	if _, err := m.RTPSession().ReadRTP(make([]byte, media.RTPBufSize), &received); err != nil {
		t.Fatal(err)
	}
	checkRTPCounts(t, dialog, 1, 1)
	hold := []byte(strings.Replace(string(answer), "a=sendrecv", "a=inactive", 1))
	if err := local.RemoteSDP(ctx, hold, true); err != nil {
		t.Fatal(err)
	}
	if err := local.Finalize(ctx); err != nil {
		t.Fatal(err)
	}
	if _, _, _, enabled, _ := dialog.RTPActivity(); enabled {
		t.Fatal("inactive WebRTC transport reported receive enabled")
	}
	if err := m.RTPSession().WriteRTP(&pkt); err != nil {
		t.Fatal(err)
	}
	checkRTPCounts(t, dialog, 1, 1)
}
