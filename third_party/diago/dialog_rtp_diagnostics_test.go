package diago

import (
	"bytes"
	"errors"
	"fmt"
	"maps"
	"net"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago/media"
	"github.com/pion/rtp"
)

func diagnosticDialog(t *testing.T, secure bool, advertisedPort int) (*DialogMedia, *media.MediaSession) {
	t.Helper()
	newSession := func() *media.MediaSession {
		s := &media.MediaSession{
			Laddr:  net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)},
			Mode:   "sendrecv",
			Codecs: []media.Codec{media.CodecAudioUlaw, media.CodecAudioAlaw, media.CodecTelephoneEvent8000},
		}
		if secure {
			s.SecureRTP = 1
		}
		if err := s.Init(); err != nil {
			t.Fatal(err)
		}
		if err := s.StopRTP(1, 2*time.Second); err != nil {
			t.Fatal(err)
		}
		return s
	}
	local, peer := newSession(), newSession()
	t.Cleanup(func() { _ = peer.Close() })
	local.RTPNAT = media.RTPNATSymmetricGuarded
	peer.Codecs[1].PayloadType, peer.Codecs[2].PayloadType = 101, 112
	m := &DialogMedia{mediaSession: local}
	t.Cleanup(func() { _ = m.Close() })
	offer := peer.LocalSDP(false)
	if advertisedPort != 0 {
		offer = bytes.Replace(offer, fmt.Appendf(nil, "m=audio %d ", peer.Laddr.Port), fmt.Appendf(nil, "m=audio %d ", advertisedPort), 1)
	}
	if err := m.setupRTPSession(offer, media.NewRTPSession(local)); err != nil {
		t.Fatal(err)
	}
	if err := peer.RemoteSDP(local.LocalSDP(true), true); err != nil {
		t.Fatal(err)
	}
	return m, peer
}

func TestRTPDiagnosticsWildcardBindIsNotAdvertisedIP(t *testing.T) {
	m := &DialogMedia{}
	get := m.WatchRTPDiagnostics()
	if status := get(); status != nil {
		t.Fatalf("reported unnegotiated media: %v", status)
	}
	local, err := media.NewMediaSession(net.IPv4zero, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	m.mediaSession = local
	local.ExternalIP = net.IPv4(127, 0, 0, 1)
	peer, err := media.NewMediaSession(net.IPv4(127, 0, 0, 1), 0)
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	if err := m.setupRTPSession(peer.LocalSDP(false), media.NewRTPSession(local)); err != nil {
		t.Fatal(err)
	}
	if got, want := get()["localAddr"], fmt.Sprintf("*:%d", local.Laddr.Port); got != want {
		t.Fatalf("wildcard bind reported as %v, want %s", got, want)
	}
}

func TestRTPDiagnosticsSRTPKeepsSDPAndMeasuredEndpointsSeparate(t *testing.T) {
	sdpPeer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer sdpPeer.Close()
	m, peer := diagnosticDialog(t, true, sdpPeer.LocalAddr().(*net.UDPAddr).Port)
	s := m.RTPSession()
	get := m.WatchRTPDiagnostics()
	before := get()
	if before["localAddr"] != s.Sess.Laddr.String() || before["sdpRemote"] != sdpPeer.LocalAddr().String() || before["txAddr"] != nil || before["rxAddr"] != nil {
		t.Fatalf("unobserved endpoints: %v", before)
	}
	pkt := rtp.Packet{Header: rtp.Header{Version: 2, SSRC: 42}, Payload: bytes.Repeat([]byte{0xff, 0x7f}, 80)}
	buf := make([]byte, media.RTPBufSize)
	var received rtp.Packet
	start := time.Now().UnixMilli()
	for i := 1; i <= 4; i++ {
		pkt.SequenceNumber++
		pkt.Timestamp += 160
		if err := peer.WriteRTP(&pkt); err != nil {
			t.Fatal(err)
		}
		n, err := s.ReadRTP(buf, &received)
		if err != nil || (n > 0) != (i >= 3) {
			t.Fatalf("SRTP probation packet %d: n=%d err=%v", i, n, err)
		}
		if i < 3 && !maps.Equal(before, get()) {
			t.Fatalf("probation counted as received media: %v", get())
		}
	}
	if err := s.WriteRTP(&pkt); err != nil {
		t.Fatal(err)
	}
	if n, err := peer.ReadRTP(buf, &received); err != nil || n == 0 || !bytes.Equal(received.Payload, pkt.Payload) {
		t.Fatalf("peer did not receive authentic audio: n=%d err=%v", n, err)
	}
	got := get()
	if got["rxAddr"] != peer.Laddr.String() || got["txAddr"] != peer.Laddr.String() || got["sdpRemote"] != sdpPeer.LocalAddr().String() || got["silentMs"] != uint64(40) {
		t.Fatalf("wrong SRTP evidence: %v", got)
	}
	for _, k := range []string{"firstTxAt", "firstRxAt"} {
		if at, ok := got[k].(int64); !ok || at < start || at > time.Now().UnixMilli() {
			t.Fatalf("invalid %s: %v", k, got)
		}
	}
	if err := s.Sess.StopRTP(2, -time.Second); err != nil {
		t.Fatal(err)
	}
	pkt.SSRC++
	if err := s.WriteRTP(&pkt); !errors.Is(err, os.ErrDeadlineExceeded) || !maps.Equal(got, get()) {
		t.Fatalf("failed write altered evidence: err=%v got=%v", err, get())
	}
}

func TestRTPDiagnosticsNegotiatedEventsAndReinvite(t *testing.T) {
	m, peer := diagnosticDialog(t, false, 0)
	get := m.WatchRTPDiagnostics()
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				get()["txAddr"] = "changed by observer"
			}
		}
	}()
	defer func() { close(stop); <-done }()
	pkt := rtp.Packet{Header: rtp.Header{Version: 2, SSRC: 7, PayloadType: 109}, Payload: []byte{1, 10, 0, 160}}
	buf := make([]byte, media.RTPBufSize)
	var received rtp.Packet
	exchange := func() {
		t.Helper()
		pkt.SequenceNumber++
		if err := peer.WriteRTP(&pkt); err != nil {
			t.Fatal(err)
		}
		s := m.RTPSession()
		if n, err := s.ReadRTP(buf, &received); err != nil || n == 0 || received.SequenceNumber != pkt.SequenceNumber {
			t.Fatalf("RTP delivery: n=%d seq=%d err=%v", n, received.SequenceNumber, err)
		}
		if err := s.WriteRTP(&pkt); err != nil {
			t.Fatal(err)
		}
	}
	if err := peer.WriteRTP(&pkt); err != nil {
		t.Fatal(err)
	}
	pkt.PayloadType = 101
	exchange()
	if got := get(); got["unexpectedPT"] != uint8(109) || got["dtmfRx"] != uint64(0) || got["dtmfTx"] != uint64(0) {
		t.Fatalf("misclassified PCMA as a telephone event: %v", got)
	}
	pkt.PayloadType = 112
	for _, timestamp := range []uint32{160, 160, 960, 160, 960} {
		pkt.Timestamp = timestamp
		exchange()
		pkt.Payload[1] |= 0x80
	}
	pkt.Timestamp = 1200
	pkt.Payload = []byte{3, 0x8a, 0, 160, 4, 0x8a, 0, 160}
	exchange()
	exchange()
	pkt.Timestamp = 1520
	pkt.Payload = []byte{16, 0x8a, 0, 160}
	exchange()
	pkt.Payload = []byte{3, 0x8a, 0, 0}
	exchange()
	pkt.PayloadType, pkt.Timestamp = 101, 1120
	pkt.Payload = bytes.Repeat([]byte{0xd5, 0x55}, 80)
	exchange()
	first := get()
	if first["dtmfTx"] != uint64(4) || first["dtmfRx"] != uint64(4) || first["silentMs"] != uint64(20) || first["rxPT"] != uint8(101) {
		t.Fatalf("wrong unique events or PCMA silence: %v", first)
	}
	pkt.SSRC, pkt.PayloadType = 0, 0
	pkt.Payload[0] = 1
	for _, tc := range []struct {
		mode   string
		tx, rx bool
	}{{"inactive", false, false}, {"sendonly", false, true}, {"recvonly", true, false}, {"sendrecv", true, true}} {
		offer := strings.Replace(string(peer.LocalSDP(false)), "a=sendrecv", "a="+tc.mode, 1)
		if _, err := m.handleMediaUpdate([]byte(offer)); err != nil {
			t.Fatal(err)
		}
		m.RTPPacketReader.ResumeRTPSession(m.RTPSession())
		if err := m.MediaSession().StopRTP(1, 2*time.Second); err != nil {
			t.Fatal(err)
		}
		state := get()
		if state["txEnabled"] != tc.tx || state["rxEnabled"] != tc.rx || state["silentMs"] != nil {
			t.Fatalf("remote %s: %v", tc.mode, state)
		}
		for _, key := range []string{"txAddr", "rxAddr", "txPT", "rxPT", "txSSRC", "rxSSRC"} {
			if state[key] != nil {
				t.Errorf("remote %s: stale %s=%v after re-INVITE", tc.mode, key, state[key])
			}
		}
		if !tc.tx {
			if err := m.RTPSession().WriteRTP(&pkt); err != nil || !maps.Equal(state, get()) {
				t.Fatalf("blocked TX changed diagnostics: err=%v got=%v", err, get())
			}
		}
		if !tc.rx {
			if err := peer.WriteRTP(&pkt); err != nil {
				t.Fatal(err)
			}
			if n, err := m.RTPSession().ReadRTP(buf, &received); n != 0 || err != nil || !maps.Equal(state, get()) {
				t.Fatalf("blocked RX changed diagnostics: n=%d err=%v got=%v", n, err, get())
			}
		}
	}
	exchange()
	if err := m.Close(); err != nil {
		t.Fatal(err)
	}
	last := get()
	for key, want := range map[string]any{
		"rxChanges": uint64(1), "txChanges": uint64(1),
		"rxSSRC": uint32(0), "txSSRC": uint32(0),
		"rxPT": uint8(0), "txPT": uint8(0),
		"firstRxAt": first["firstRxAt"], "firstTxAt": first["firstTxAt"],
		"dtmfTx": uint64(4), "dtmfRx": uint64(4),
		"silentMs": uint64(0), "maxSilentMs": uint64(20), "txAddr": peer.Laddr.String(),
	} {
		if last[key] != want {
			t.Errorf("after re-INVITE: %s=%v, want %v", key, last[key], want)
		}
	}
}
