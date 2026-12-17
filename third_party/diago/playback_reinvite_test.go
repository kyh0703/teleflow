package diago

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"testing"
	"time"

	"github.com/emiago/diago/audio"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"
)

func TestPlaybackUpdatesG711AfterReinvite(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct {
		name        string
		firstPT     uint8
		secondPT    uint8
		firstCodec  string
		secondCodec string
		firstByte   byte
		secondByte  byte
		wav         bool
	}{
		{"PCMU to PCMA with PCM", 0, 8, "PCMU", "PCMA", 0xff, 0xd5, false},
		{"PCMA to PCMU with WAV", 8, 0, "PCMA", "PCMU", 0xd5, 0xff, true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			peer := playbackPeerSocket(t, ctx)
			rtpPeer := playbackPeerSocket(t, ctx)
			ua, err := sipgo.NewUA()
			if err != nil {
				t.Fatal(err)
			}
			defer ua.Close()
			dg := NewDiago(ua, WithTransport(Transport{Transport: "udp", BindHost: "127.0.0.1"}))
			if err := dg.ServeBackground(ctx, func(*DialogServerSession) {}); err != nil {
				t.Fatal(err)
			}
			var target sip.Uri
			if err := sip.ParseUri(fmt.Sprintf("sip:peer@%s", peer.LocalAddr()), &target); err != nil {
				t.Fatal(err)
			}
			dialog, err := dg.NewDialog(target, NewDialogOptions{})
			if err != nil {
				t.Fatal(err)
			}
			var dialogMedia *DialogMedia
			defer dialog.Close()
			ready := make(chan error, 1)
			go func() {
				m, err := dialog.Invite(ctx, InviteClientOptions{})
				dialogMedia = m
				if err == nil {
					err = dialog.Ack(ctx)
				}
				ready <- err
			}()
			invite, addr := readSessionTimerRequest(t, peer, sip.INVITE)
			port := rtpPeer.LocalAddr().(*net.UDPAddr).Port
			sendSessionTimerResponse(t, peer, addr, invite, 200, playbackPeerSDP(port, 1, tt.firstPT, tt.firstCodec))
			readSessionTimerRequest(t, peer, sip.ACK)
			if err := <-ready; err != nil {
				t.Fatal(err)
			}

			pb, err := dialogMedia.PlaybackCreate()
			if err != nil {
				t.Fatal(err)
			}
			const frameBytes = 320
			const pcmBytes = 2 * frameBytes
			var pcm [pcmBytes]byte
			encoded := pcm[:]
			mimeType := "audio/pcm"
			if tt.wav {
				var wav bytes.Buffer
				if _, err := audio.WavWriteVoipPCM(&wav, pcm[:]); err != nil {
					t.Fatal(err)
				}
				encoded, mimeType = wav.Bytes(), "audio/wav"
			}
			split := len(encoded) - frameBytes
			resume := make(chan struct{})
			reader := io.MultiReader(bytes.NewReader(encoded[:split]), playbackFrameGate{ctx, resume}, bytes.NewReader(encoded[split:]))
			played := make(chan error, 1)
			go func() {
				written, err := pb.Play(reader, mimeType)
				if err == nil && written != pcmBytes {
					err = fmt.Errorf("playback wrote %d PCM bytes, want %d", written, pcmBytes)
				}
				played <- err
			}()

			first := readPlaybackWebRTP(t, rtpPeer, tt.firstPT, tt.firstByte)
			go func() { ready <- dialog.Unhold(ctx) }()
			reinvite, addr := readSessionTimerRequest(t, peer, sip.INVITE)
			sendSessionTimerResponse(t, peer, addr, reinvite, 200, playbackPeerSDP(port, 2, tt.secondPT, tt.secondCodec))
			ack, _ := readSessionTimerRequest(t, peer, sip.ACK)
			if ack.CSeq().SeqNo != reinvite.CSeq().SeqNo || ack.CallID().Value() != invite.CallID().Value() {
				t.Fatal("re-INVITE was not ACKed on the original call")
			}
			if err := <-ready; err != nil {
				t.Fatal(err)
			}
			close(resume)
			second := readPlaybackWebRTP(t, rtpPeer, tt.secondPT, tt.secondByte)
			if second.SSRC != first.SSRC || second.SequenceNumber != first.SequenceNumber+1 || second.Timestamp-first.Timestamp != 160 {
				t.Fatal("switching G.711 codecs interrupted the RTP stream timeline")
			}
			if err := <-played; err != nil {
				t.Fatal(err)
			}
		})
	}
}

func playbackPeerSocket(t *testing.T, ctx context.Context) *net.UDPConn {
	t.Helper()
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	return conn
}

func playbackPeerSDP(port, version int, pt uint8, codec string) []byte {
	return fmt.Appendf(nil, "v=0\r\no=- 777 %d IN IP4 127.0.0.1\r\ns=loopback\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP %d\r\na=rtpmap:%d %s/8000\r\na=sendrecv\r\n", version, port, pt, pt, codec)
}

type playbackFrameGate struct {
	ctx    context.Context
	resume <-chan struct{}
}

func (g playbackFrameGate) Read([]byte) (int, error) {
	select {
	case <-g.resume:
		return 0, io.EOF
	case <-g.ctx.Done():
		return 0, g.ctx.Err()
	}
}

func readPlaybackWebRTP(t *testing.T, peer *net.UDPConn, payloadType uint8, encodedByte byte) rtp.Header {
	t.Helper()
	var buf [512]byte
	n, _, err := peer.ReadFromUDP(buf[:])
	if err != nil {
		t.Fatal(err)
	}
	var packet rtp.Packet
	if err := packet.Unmarshal(buf[:n]); err != nil {
		t.Fatal(err)
	}
	if packet.PayloadType != payloadType || len(packet.Payload) != 160 {
		t.Fatalf("got payload type %d and %d samples, want type %d and 160 samples", packet.PayloadType, len(packet.Payload), payloadType)
	}
	for _, sample := range packet.Payload {
		if sample != encodedByte {
			t.Fatalf("payload type %d carried byte %02x, want %02x", packet.PayloadType, sample, encodedByte)
		}
	}
	return packet.Header
}
