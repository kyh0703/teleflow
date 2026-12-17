package media

import (
	"bytes"
	"errors"
	"net"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/pion/rtp"
)

func TestCaptureG711NegotiatedPacketsAcrossForks(t *testing.T) {
	local, peer, foreign := symmetricRTPSessions(t, false)
	session := NewRTPSession(local)
	defer session.Close()
	type sample struct {
		sent, alaw bool
		timestamp  uint32
		value      byte
	}
	var got []sample
	stop, err := session.CaptureG711(func(frame G711Frame) error {
		got = append(got, sample{frame.Sent, frame.ALaw, frame.Timestamp, frame.Payload[0]})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = stop() })
	buf := make([]byte, RTPBufSize)
	var packet rtp.Packet
	read := func(s *RTPSession, source *MediaSession, pt uint8, seq uint16, accepted bool) {
		t.Helper()
		wire := symmetricRTPWire(t, pt, seq, uint32(seq)*160, 42)
		if _, err := source.rtpConn.WriteTo(wire, &local.Laddr); err != nil {
			t.Fatal(err)
		}
		n, err := s.ReadRTP(buf, &packet)
		if err != nil || (n > 0) != accepted || (accepted && !bytes.Equal(packet.Payload, []byte{1, 2, 3, 4})) {
			t.Fatalf("RTP delivery changed: n=%d packet=%v err=%v", n, packet, err)
		}
		clear(buf)
	}
	read(session, foreign, 0, 1, false)
	read(session, peer, 101, 2, true)
	read(session, peer, 13, 3, true)
	read(session, peer, 0, 4, true)
	out := rtp.Packet{Header: rtp.Header{Version: 2, SSRC: 9, SequenceNumber: 1, Timestamp: 160}, Payload: []byte{0x80}}
	if err := session.WriteRTP(&out); err != nil {
		t.Fatal(err)
	}
	out.Payload[0] = 0xaa
	fork := local.Fork()
	fork.Codecs = []Codec{CodecAudioAlaw}
	remote := CodecAudioAlaw
	remote.PayloadType = 112
	peer.Codecs = []Codec{remote}
	if err := fork.RemoteSDP(peer.LocalSDP(false), true); err != nil {
		t.Fatal(err)
	}
	next := session.Fork(fork)
	defer next.Close()
	read(next, peer, 8, 5, true)
	out.PayloadType, out.SequenceNumber, out.Timestamp = 112, 2, 320
	if err := next.WriteRTP(&out); err != nil {
		t.Fatal(err)
	}
	out.Payload[0] = 0
	if err := stop(); err != nil {
		t.Fatal(err)
	}
	read(next, peer, 8, 6, true)
	want := []sample{{false, false, 640, 1}, {true, false, 160, 0x80}, {false, true, 800, 1}, {true, true, 320, 0xaa}}
	if !slices.Equal(got, want) {
		t.Fatalf("captured %+v, want %+v", got, want)
	}
}

func TestCaptureG711RejectsForeignAudioAndUnsentPackets(t *testing.T) {
	local, _, foreign := symmetricRTPSessions(t, false)
	local.RTPNAT = RTPNATDisabled
	session := NewRTPSession(local)
	defer session.Close()
	var recorded int
	stop, err := session.CaptureG711(func(G711Frame) error { recorded++; return nil })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = stop() })
	if _, err := foreign.rtpConn.WriteTo(symmetricRTPWire(t, 0, 1, 160, 42), &local.Laddr); err != nil {
		t.Fatal(err)
	}
	var packet rtp.Packet
	if _, err := session.ReadRTP(make([]byte, RTPBufSize), &packet); err != nil {
		t.Fatal(err)
	}
	local.mode = "recvonly"
	if err := session.WriteRTP(&packet); err != nil {
		t.Fatal(err)
	}
	local.mode = "sendrecv"
	packet.PayloadType = 101
	if err := session.WriteRTP(&packet); err != nil {
		t.Fatal(err)
	}
	if err := local.rtpConn.SetWriteDeadline(time.Now().Add(-time.Second)); err != nil {
		t.Fatal(err)
	}
	packet.PayloadType = 0
	if err := session.WriteRTP(&packet); err == nil {
		t.Fatal("expired UDP write succeeded")
	}
	if err := stop(); err != nil || recorded != 0 {
		t.Fatalf("recorded %d unaccepted frames, error %v", recorded, err)
	}
}

func TestCaptureG711DoesNotBlockRTPOnSinkFailure(t *testing.T) {
	for _, tc := range []struct {
		name    string
		packets int
		sinkErr error
	}{{"write error", 1, net.ErrClosed}, {"stalled writer", 512, nil}} {
		t.Run(tc.name, func(t *testing.T) {
			local, peer, _ := symmetricRTPSessions(t, false)
			session := NewRTPSession(local)
			defer session.Close()
			release := make(chan struct{})
			resume := sync.OnceFunc(func() { close(release) })
			defer resume()
			stop, err := session.CaptureG711(func(G711Frame) error {
				<-release
				return tc.sinkErr
			})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = stop() })
			written := make(chan error, 1)
			go func() {
				buf := make([]byte, RTPBufSize)
				packet := rtp.Packet{Header: rtp.Header{Version: 2, SSRC: 1}, Payload: []byte{0x80}}
				for range tc.packets {
					packet.SequenceNumber++
					packet.Timestamp += 160
					if err := session.WriteRTP(&packet); err != nil {
						written <- err
						return
					}
					if _, _, err := peer.rtpConn.ReadFrom(buf); err != nil {
						written <- err
						return
					}
				}
				written <- nil
			}()
			select {
			case err := <-written:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(time.Second):
				t.Fatal("audio sink blocked the live RTP sender")
			}
			resume()
			if err := stop(); err == nil || tc.sinkErr != nil && !errors.Is(err, tc.sinkErr) {
				t.Fatalf("lost recording failure: %v", err)
			}
		})
	}
}
