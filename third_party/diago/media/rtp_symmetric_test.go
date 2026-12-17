package media

import (
	"net"
	"testing"
	"time"

	"github.com/pion/rtcp"
	"github.com/pion/rtp"
	"github.com/stretchr/testify/require"
)

func TestGuardedSymmetricRTPOnlyLearnsCoherentNegotiatedAudio(t *testing.T) {
	sess, sdpPeer, alternate := symmetricRTPSessions(t, false)
	reader := NewRTPSession(sess)
	buf := make([]byte, RTPBufSize)
	var got rtp.Packet
	read := func(peer *MediaSession, wire []byte, accepted bool) {
		t.Helper()
		_, err := peer.rtpConn.WriteTo(wire, &sess.Laddr)
		require.NoError(t, err)
		n, err := reader.ReadRTP(buf, &got)
		require.NoError(t, err)
		require.Equal(t, accepted, n != 0)
		if !accepted {
			require.Empty(t, got.Payload)
		}
	}

	_, rawErr := alternate.rtpConn.WriteTo(symmetricRTPWire(t, 0, 1, 160, 42), &sess.Laddr)
	require.NoError(t, rawErr)
	rawN, rawErr := sess.ReadRTPRaw(buf)
	require.NoError(t, rawErr)
	require.Zero(t, rawN)

	read(sdpPeer, symmetricRTPWire(t, 0, 1, 160, 42), true)
	for seq := uint16(1); seq <= 3; seq++ {
		read(alternate, symmetricRTPWire(t, 101, seq, uint32(seq)*160, 42), false)
		read(alternate, symmetricRTPWire(t, 13, seq, uint32(seq)*160, 42), false)
	}
	read(alternate, symmetricRTPWire(t, 0, 4, 640, 42), false)
	read(alternate, symmetricRTPWire(t, 0, 5, 800, 42), false)
	read(alternate, []byte{0x80, 0}, false)
	read(alternate, symmetricRTPWire(t, 0, 6, 960, 42), false)
	read(alternate, symmetricRTPWire(t, 0, 7, 960, 42), false)
	read(alternate, symmetricRTPWire(t, 0, 8, 1120, 43), false)
	read(alternate, symmetricRTPWire(t, 0, 10, 1440, 43), false)
	read(alternate, symmetricRTPWire(t, 0, 11, 1600, 43), false)
	assertSymmetricRTPDestination(t, sess, sdpPeer)

	read(alternate, symmetricRTPWire(t, 0, 12, 1760, 43), true)
	assertSymmetricRTPDestination(t, sess, alternate)
	for seq := uint16(13); seq <= 15; seq++ {
		read(sdpPeer, symmetricRTPWire(t, 0, seq, uint32(seq)*160, 43), false)
	}
	assertSymmetricRTPDestination(t, sess, alternate)

	_, err := alternate.rtcpConn.WriteTo([]byte{0x80, 201, 0, 1, 0, 0, 0, 43}, sess.rtcpConn.LocalAddr())
	require.NoError(t, err)
	var reports [1]rtcp.Packet
	n, err := sess.ReadRTCP(buf, reports[:])
	require.NoError(t, err)
	require.Equal(t, 1, n)
	require.NoError(t, sess.WriteRTCP(&rtcp.ReceiverReport{SSRC: 42}))
	_, _, err = sdpPeer.rtcpConn.ReadFrom(buf)
	require.NoError(t, err)

	fork := sess.Fork()
	require.NoError(t, fork.RemoteSDP(sdpPeer.LocalSDP(false), false))
	assertSymmetricRTPDestination(t, fork, sdpPeer)
}

func TestGuardedSymmetricRTPUsesNegotiatedReceivePayload(t *testing.T) {
	original, sdpPeer, alternate := symmetricRTPSessions(t, false)
	sess := original.Fork()
	sess.Codecs = []Codec{CodecAudioG722}
	remote := CodecAudioG722
	remote.PayloadType = 118
	sdpPeer.Codecs = []Codec{remote}
	require.NoError(t, sess.RemoteSDP(sdpPeer.LocalSDP(false), true))
	buf := make([]byte, RTPBufSize)
	var packet rtp.Packet
	read := func(pt uint8, seq uint16, timestamp uint32, accepted bool) {
		t.Helper()
		_, err := alternate.rtpConn.WriteTo(symmetricRTPWire(t, pt, seq, timestamp, 42), &sess.Laddr)
		require.NoError(t, err)
		n, err := sess.ReadRTP(buf, &packet)
		require.NoError(t, err)
		require.Equal(t, accepted, n != 0)
	}
	for i := uint16(1); i <= 3; i++ {
		read(118, i, uint32(i)*160, false)
	}
	assertSymmetricRTPDestination(t, sess, sdpPeer)

	read(9, 65534, 0xffffff60, false)
	read(9, 65535, 0, false)
	read(9, 0, 160, true)
	assertSymmetricRTPDestination(t, sess, alternate)
}

func TestGuardedSymmetricRTPRejectsPacketsFromOtherIP(t *testing.T) {
	sess, _, sender := symmetricRTPSessions(t, false)
	sdp := []byte("v=0\r\no=- 1 1 IN IP4 127.0.0.2\r\ns=-\r\nc=IN IP4 127.0.0.2\r\nt=0 0\r\nm=audio 30000 RTP/AVP 0\r\na=sendrecv\r\n")
	require.NoError(t, sess.RemoteSDP(sdp, false))
	buf := make([]byte, RTPBufSize)
	var packet rtp.Packet
	for seq := uint16(1); seq <= 3; seq++ {
		_, err := sender.rtpConn.WriteTo(symmetricRTPWire(t, 0, seq, uint32(seq)*160, 42), &sess.Laddr)
		require.NoError(t, err)
		n, err := sess.ReadRTP(buf, &packet)
		require.NoError(t, err)
		require.Zero(t, n)
		require.Empty(t, packet.Payload)
		require.Equal(t, sender.Laddr.String(), sess.ReadRTPFromAddr.String())
	}
}

func TestGuardedSymmetricRTPRejectsUnauthenticatedAndReplayedSRTP(t *testing.T) {
	sess, sdpPeer, alternate := symmetricRTPSessions(t, true)
	buf := make([]byte, RTPBufSize)
	var got rtp.Packet
	read := func(wire []byte, accepted bool) {
		t.Helper()
		_, err := alternate.rtpConn.WriteTo(wire, &sess.Laddr)
		require.NoError(t, err)
		n, err := sess.ReadRTP(buf, &got)
		require.NoError(t, err)
		require.Equal(t, accepted, n != 0)
	}
	seal := func(seq uint16) []byte {
		t.Helper()
		sealed, err := sdpPeer.localCtxSRTP.EncryptRTP(nil, symmetricRTPWire(t, 0, seq, uint32(seq)*160, 42), nil)
		require.NoError(t, err)
		return sealed
	}

	for seq := uint16(1); seq <= 3; seq++ {
		forged := seal(seq)
		forged[len(forged)-1] ^= 0xff
		read(forged, false)
	}
	first, second := seal(4), seal(5)
	read(first, false)
	read(second, false)
	_, err := alternate.rtpConn.WriteTo(first, &sess.Laddr)
	require.NoError(t, err)
	n, err := sess.ReadRTP(buf, &got)
	require.NoError(t, err)
	require.Zero(t, n)
	require.Nil(t, sess.ReadRTPFromAddr, "a rejected replay must not be exposed as authenticated RTP evidence")
	read(seal(6), false)
	read(seal(7), false)
	assertSymmetricRTPDestination(t, sess, sdpPeer)
	read(seal(8), true)
	assertSymmetricRTPDestination(t, sess, alternate)
}

func symmetricRTPSessions(t *testing.T, secure bool) (sess, sdpPeer, alternate *MediaSession) {
	t.Helper()
	newSession := func(secure bool, mode int) *MediaSession {
		t.Helper()
		s := &MediaSession{
			Codecs: []Codec{CodecAudioUlaw, CodecTelephoneEvent8000, CodecComfortNoise8000},
			Laddr:  net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)},
			Mode:   "sendrecv",
			RTPNAT: mode,
		}
		if secure {
			s.SecureRTP = 1
		}
		require.NoError(t, s.Init())
		t.Cleanup(func() { require.NoError(t, s.Close()) })
		require.NoError(t, s.rtpConn.SetReadDeadline(time.Now().Add(time.Second)))
		require.NoError(t, s.rtcpConn.SetReadDeadline(time.Now().Add(time.Second)))
		return s
	}
	sess, sdpPeer, alternate = newSession(secure, RTPNATSymmetricGuarded), newSession(secure, 0), newSession(false, 0)
	require.NoError(t, sess.RemoteSDP(sdpPeer.LocalSDP(false), false))
	require.NoError(t, sdpPeer.RemoteSDP(sess.LocalSDP(true), true))
	return sess, sdpPeer, alternate
}

func symmetricRTPWire(t *testing.T, pt uint8, seq uint16, timestamp, ssrc uint32) []byte {
	t.Helper()
	p := rtp.Packet{
		Header:  rtp.Header{Version: 2, PayloadType: pt, SequenceNumber: seq, Timestamp: timestamp, SSRC: ssrc},
		Payload: []byte{1, 2, 3, 4},
	}
	wire, err := p.Marshal()
	require.NoError(t, err)
	return wire
}

func assertSymmetricRTPDestination(t *testing.T, sess, peer *MediaSession) {
	t.Helper()
	wire := symmetricRTPWire(t, 0, 200, 32000, 123)
	_, err := sess.WriteRTPRaw(wire)
	require.NoError(t, err)
	buf := make([]byte, RTPBufSize)
	n, _, err := peer.rtpConn.ReadFrom(buf)
	require.NoError(t, err)
	require.Equal(t, wire, buf[:n])
}
