package media

import (
	"net"
	"strings"
	"testing"
	"time"

	"github.com/pion/rtp"
)

func TestRemoteSDPRejectsIncompleteConnectionThenAcceptsValidOffer(t *testing.T) {
	session := &MediaSession{Codecs: []Codec{CodecAudioUlaw}, Laddr: net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)}, Mode: "sendrecv"}
	if err := session.Init(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = session.Close() })
	offer := func(connection string) []byte {
		return []byte("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=fixture\r\n" + connection + "\r\nt=0 0\r\nm=audio 23456 RTP/AVP 0\r\na=sendrecv\r\n")
	}
	if err := session.RemoteSDP(offer("c=IN IP4"), false); err == nil {
		t.Fatal("an incomplete SDP connection description was accepted")
	}
	if err := session.RemoteSDP(offer("c=IN IP4 127.0.0.1"), false); err != nil {
		t.Fatalf("valid offer after rejection: %v", err)
	}
	if got := session.Raddr.String(); got != "127.0.0.1:23456" {
		t.Fatalf("media destination %s, want the valid offer's endpoint", got)
	}
}

func TestRemoteSDPUsesAudioScopedConnectionBeforeSessionDefault(t *testing.T) {
	for _, tc := range []struct {
		name, session, audio string
	}{
		{"media overrides session", "c=IN IP4 192.0.2.5\r\n", "c=IN IP4 127.0.0.1\r\n"},
		{"media only", "", "c=IN IP4 127.0.0.1\r\n"},
		{"session fallback", "c=IN IP4 127.0.0.1\r\n", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			session := &MediaSession{Codecs: []Codec{CodecAudioUlaw}, Laddr: net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)}, Mode: "sendrecv"}
			if err := session.Init(); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = session.Close() })
			offer := []byte("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=fixture\r\n" + tc.session + "t=0 0\r\nm=audio 23456 RTP/AVP 0\r\n" + tc.audio)
			if err := session.RemoteSDP(offer, false); err != nil {
				t.Fatal(err)
			}
			if got := session.RTPRemoteAddr(); got.String() != "127.0.0.1:23456" {
				t.Fatalf("RTP destination %s, want loopback media address", &got)
			}
		})
	}
}

func TestInactiveNegotiatedMediaDoesNotSendOrDeliverRTP(t *testing.T) {
	for _, guarded := range []bool{false, true} {
		name := "ordinary RTP"
		if guarded {
			name = "guarded symmetric RTP"
		}
		t.Run(name, func(t *testing.T) {
			session, peer, _ := symmetricRTPSessions(t, false)
			if !guarded {
				session.RTPNAT = 0
			}
			activeOffer := peer.LocalSDP(false)
			inactiveOffer := []byte(strings.Replace(string(activeOffer), "a=sendrecv", "a=inactive", 1))
			if err := session.RemoteSDP(inactiveOffer, false); err != nil {
				t.Fatal(err)
			}
			if session.mode != "inactive" {
				t.Fatalf("media negotiation returned %q", session.mode)
			}
			pkt := &rtp.Packet{
				Header:  rtp.Header{Version: 2, SequenceNumber: 1, SSRC: 100, PayloadType: 0, Timestamp: 160},
				Payload: []byte{1, 2, 3},
			}
			if err := NewRTPSession(session).WriteRTP(pkt); err != nil {
				t.Fatal(err)
			}
			if err := peer.rtpConn.SetReadDeadline(time.Now().Add(30 * time.Millisecond)); err != nil {
				t.Fatal(err)
			}
			buf := make([]byte, RTPBufSize)
			if n, _, err := peer.rtpConn.ReadFrom(buf); err == nil {
				t.Errorf("inactive local leg sent %d RTP bytes", n)
			}
			raw, err := pkt.Marshal()
			if err != nil {
				t.Fatal(err)
			}
			if _, err := peer.rtpConn.WriteTo(raw, &session.Laddr); err != nil {
				t.Fatal(err)
			}
			var received rtp.Packet
			if n, err := session.ReadRTP(buf, &received); err != nil || n != 0 {
				t.Errorf("inactive local leg delivered RTP: n=%d err=%v", n, err)
			}
			if err := session.RemoteSDP(activeOffer, false); err != nil {
				t.Fatal(err)
			}
			pkt.SequenceNumber++
			raw, err = pkt.Marshal()
			if err != nil {
				t.Fatal(err)
			}
			if _, err := peer.rtpConn.WriteTo(raw, &session.Laddr); err != nil {
				t.Fatal(err)
			}
			if n, err := session.ReadRTP(buf, &received); err != nil || n == 0 || received.SequenceNumber != pkt.SequenceNumber {
				t.Fatalf("resumed media did not deliver the new RTP packet: n=%d seq=%d err=%v", n, received.SequenceNumber, err)
			}
		})
	}
}
