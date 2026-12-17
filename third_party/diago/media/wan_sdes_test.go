package media

import (
	"net"
	"testing"
	"time"

	"github.com/pion/rtp"
	"github.com/stretchr/testify/require"
)

func TestSDESWANChangeProvidesFreshKeyToStrictPeer(t *testing.T) {
	sender, peer, _ := symmetricRTPSessions(t, true)
	const ssrc = 42
	const oldROC = 2
	sender.localCtxSRTP.SetROC(ssrc, oldROC)
	peer.remoteCtxSRTP.current.SetROC(ssrc, oldROC)

	var packet rtp.Packet
	buf := make([]byte, RTPBufSize)
	transfer := func(from, to *MediaSession, seq uint16) {
		t.Helper()
		sent := rtp.Packet{
			Header:  rtp.Header{Version: 2, PayloadType: CodecAudioUlaw.PayloadType, SequenceNumber: seq, Timestamp: uint32(seq) * 160, SSRC: ssrc},
			Payload: []byte{0x35, 0xc8},
		}
		require.NoError(t, from.WriteRTP(&sent))
		n, err := to.ReadRTP(buf, &packet)
		require.NoError(t, err)
		require.NotZero(t, n)
		require.Equal(t, sent.SequenceNumber, packet.SequenceNumber)
		require.Equal(t, sent.SSRC, packet.SSRC)
		require.Equal(t, sent.Payload, packet.Payload)
	}
	transfer(sender, peer, 101)

	oldKey := sender.localSDES.base64
	sameAddress, err := sender.ForkWithExternalIP(sender.Laddr.IP)
	require.NoError(t, err)
	require.Same(t, sender.localCtxSRTP, sameAddress.localCtxSRTP)
	rotated, err := sender.ForkWithExternalIP(net.IPv4(127, 0, 0, 2))
	require.NoError(t, err)
	strictAnswerer := peer.Fork()
	require.NoError(t, strictAnswerer.RemoteSDP(rotated.LocalSDP(false), false), "strict peer requires a new key when the advertised IP changes")
	require.NoError(t, rotated.ApplyAddressChangeAnswer(strictAnswerer.LocalSDP(true)))
	require.Same(t, sender.rtpConn, rotated.rtpConn)
	require.Same(t, sender.rtcpConn, rotated.rtcpConn)
	require.True(t, sender.localSDES.base64 == oldKey, "staging must preserve the original send key")
	require.True(t, rotated.localSDES.base64 != oldKey, "the new SDP must use a distinct send key")

	transfer(sender, peer, 102)
	transfer(rotated, strictAnswerer, 103)
	roc, ok := rotated.localCtxSRTP.ROC(ssrc)
	require.True(t, ok)
	require.Zero(t, roc, "changing the SDP address starts a new SRTP crypto context")
}

func TestSDESWANChangeAcceptsDelayedFirstPacket(t *testing.T) {
	offerer, answerer, _ := symmetricRTPSessions(t, true)
	movedOfferer, err := offerer.ForkWithExternalIP(net.IPv4(127, 0, 0, 2))
	require.NoError(t, err)
	movedAnswerer, err := answerer.ForkWithExternalIP(net.IPv4(127, 0, 0, 3))
	require.NoError(t, err)
	require.NoError(t, movedAnswerer.RemoteSDP(movedOfferer.LocalSDP(false), false))
	require.NoError(t, movedOfferer.ApplyAddressChangeAnswer(movedAnswerer.LocalSDP(true)))
	acceptedAt := time.Now()
	receiver := movedOfferer.remoteCtxSRTP

	open := func(sender *MediaSession, seq uint16) ([]byte, []byte, error) {
		t.Helper()
		raw := symmetricRTPWire(t, 0, seq, uint32(seq)*160, 42)
		sealed, err := sender.localCtxSRTP.EncryptRTP(nil, raw, nil)
		require.NoError(t, err)
		got, err := receiver.DecryptRTP(sealed, sealed, nil)
		return raw, got, err
	}

	raw, got, err := open(answerer, 1)
	require.NoError(t, err, "in-flight packets from the previous key are accepted during the grace period")
	require.Equal(t, raw, got)

	receiver.expire(acceptedAt.Add(6 * time.Second))
	_, _, oldKeyErr := open(answerer, 2)

	receiver.expire(acceptedAt.Add(33 * time.Second))
	raw, got, err = open(movedAnswerer, 3)
	require.NoError(t, err, "negotiated key must authenticate the first packet even after a quiet call")
	require.Equal(t, raw, got)
	require.Error(t, oldKeyErr, "the previous key must expire even before any packet authenticates with the new key")
}
