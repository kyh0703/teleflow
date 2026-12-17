package diago

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"net"
	"os"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/audio"
	"github.com/emiago/diago/media"
	"github.com/pion/rtp"
)

func TestInbandDTMFDetectsKeypadFrequencies(t *testing.T) {
	for _, tc := range []struct {
		digit rune
		low   float64
		high  float64
	}{
		{'1', 697, 1209}, {'2', 697, 1336}, {'3', 697, 1477}, {'A', 697, 1633},
		{'4', 770, 1209}, {'5', 770, 1336}, {'6', 770, 1477}, {'B', 770, 1633},
		{'7', 852, 1209}, {'8', 852, 1336}, {'9', 852, 1477}, {'C', 852, 1633},
		{'*', 941, 1209}, {'0', 941, 1336}, {'#', 941, 1477}, {'D', 941, 1633},
	} {
		t.Run(string(tc.digit), func(t *testing.T) {
			pcm := inbandFixturePCM(160, tc.low*1.015, tc.high*0.985)
			if got := detectInbandDTMF(pcm); got != tc.digit {
				t.Fatalf("detected %q, want %q", got, tc.digit)
			}
		})
	}
}

func TestInbandDTMFRejectsInvalidSignals(t *testing.T) {
	noise := make([]byte, 320)
	rng := rand.New(rand.NewPCG(29, 84))
	for i := 0; i < len(noise); i += 2 {
		binary.LittleEndian.PutUint16(noise[i:], uint16(rng.IntN(20001)-10000))
	}
	for _, tc := range []struct {
		name string
		pcm  []byte
	}{
		{"silence", make([]byte, 320)},
		{"single frequency", inbandFixturePCM(160, 0, 1336)},
		{"two row frequencies", inbandFixturePCM(160, 697, 770)},
		{"noise", noise},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := detectInbandDTMF(tc.pcm); got != 0 {
				t.Fatalf("invalid signal detected as %q", got)
			}
		})
	}
}

func TestInbandDTMFSendsNegotiatedFramesWithRelease(t *testing.T) {
	for _, tc := range []struct {
		name     string
		pt       uint8
		interval time.Duration
		wantGap  time.Duration
	}{
		{"PCMU", 0, 0, 40 * time.Millisecond},
		{"PCMA", 8, 65 * time.Millisecond, 65 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sess, peer := inbandTestMedia(t, media.CodecAudioUlaw, media.CodecAudioAlaw)
			remote := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP %d\r\n", peer.LocalAddr().(*net.UDPAddr).Port, tc.pt)
			if err := sess.Sess.RemoteSDP([]byte(remote), true); err != nil {
				t.Fatal(err)
			}
			var m diago.DialogMedia
			writer := media.NewRTPPacketWriterSession(sess)
			t.Cleanup(writer.ClockDisable)
			m.InitMediaSession(sess.Sess, nil, writer)
			if err := peer.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
				t.Fatal(err)
			}
			if err := sendInbandDTMF(t.Context(), &m, "55D", tc.interval); err != nil {
				t.Fatal(err)
			}
			frames := sess.WriteStats().PacketsCount
			var buf [1500]byte
			var pcm [320]byte
			var lastTimestamp uint32
			var bursts []rune
			var tone, silence int
			for i := range frames {
				n, err := peer.Read(buf[:])
				if err != nil {
					t.Fatal(err)
				}
				var packet rtp.Packet
				if err := packet.Unmarshal(buf[:n]); err != nil {
					t.Fatal(err)
				}
				if packet.PayloadType != tc.pt || len(packet.Payload) != 160 {
					t.Fatalf("RTP payload type %d with %d samples, want %d with 160 samples", packet.PayloadType, len(packet.Payload), tc.pt)
				}
				if i > 0 && packet.Timestamp-lastTimestamp != 160 {
					t.Fatalf("RTP timestamp advanced by %d, want 160", packet.Timestamp-lastTimestamp)
				}
				lastTimestamp = packet.Timestamp
				decode := audio.DecodeUlawTo
				if tc.pt == 8 {
					decode = audio.DecodeAlawTo
				}
				if _, err := decode(pcm[:], packet.Payload); err != nil {
					t.Fatal(err)
				}
				var energy float64
				for j := 0; j < len(pcm); j += 2 {
					x := float64(int16(binary.LittleEndian.Uint16(pcm[j:])))
					energy += x * x
				}
				if energy < 160*16*16 {
					if tone > 0 && tone < 2 {
						t.Fatalf("tone lasted %d ms, want at least 40 ms", 20*tone)
					}
					tone = 0
					silence++
					continue
				}
				var digit rune
				for _, pair := range []struct {
					digit rune
					low   float64
					high  float64
				}{{'5', 770, 1336}, {'D', 941, 1633}} {
					if inbandFixturePower(pcm[:], pair.low) > 32*energy && inbandFixturePower(pcm[:], pair.high) > 32*energy {
						digit = pair.digit
					}
				}
				if digit == 0 {
					t.Fatal("voiced frame lacks both expected DTMF frequencies")
				}
				if tone == 0 {
					if len(bursts) > 0 && time.Duration(silence)*20*time.Millisecond < tc.wantGap {
						t.Fatalf("inter-digit gap lasted %d ms, want at least %v", silence*20, tc.wantGap)
					}
					bursts = append(bursts, digit)
				} else if digit != bursts[len(bursts)-1] {
					t.Fatalf("digit changed to %q without a release", digit)
				}
				tone++
				silence = 0
			}
			if string(bursts) != "55D" || silence < 2 {
				t.Fatalf("sent bursts %q and final silence %d ms, want 55D followed by release", string(bursts), silence*20)
			}
		})
	}
}

func TestInbandDTMFReceivesFilteredWireAudioWithoutRepeatingHeldDigit(t *testing.T) {
	sess, peer := inbandTestMedia(t, media.CodecAudioUlaw, media.CodecAudioAlaw, media.CodecTelephoneEvent8000)
	remote := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 112 113 110\r\na=rtpmap:112 PCMU/8000\r\na=rtpmap:113 PCMA/8000\r\na=rtpmap:110 telephone-event/8000\r\n", peer.LocalAddr().(*net.UDPAddr).Port)
	if err := sess.Sess.RemoteSDP([]byte(remote), true); err != nil {
		t.Fatal(err)
	}
	var detector inbandDTMFReceiver
	var sequence uint16
	var timestamp uint32
	write := func(pt uint8, pcm []byte, frameSamples int) {
		t.Helper()
		encode := audio.EncodeAlawTo
		if pt == 0 {
			encode = audio.EncodeUlawTo
		}
		for len(pcm) > 0 {
			n := min(len(pcm)/2, frameSamples)
			payload := make([]byte, n)
			if _, err := encode(payload, pcm[:2*n]); err != nil {
				t.Fatal(err)
			}
			packet := rtp.Packet{Header: rtp.Header{Version: 2, PayloadType: pt, SequenceNumber: sequence, Timestamp: timestamp, SSRC: 1}, Payload: payload}
			wire, err := packet.Marshal()
			if err != nil {
				t.Fatal(err)
			}
			if _, err := peer.Write(wire); err != nil {
				t.Fatal(err)
			}
			sequence++
			if pt != 101 {
				timestamp += uint32(n)
			}
			pcm = pcm[2*n:]
		}
	}
	read := func(expected string, wait time.Duration) (rune, error) {
		ctx, cancel := context.WithTimeout(t.Context(), wait)
		defer cancel()
		return detector.receive(ctx, sess, expected)
	}
	write(0, inbandFixturePCM(640, 697, 1209), 80)
	write(0, make([]byte, 800), 80)
	write(101, inbandFixturePCM(640, 770, 1336), 160)
	write(8, inbandFixturePCM(160, 770, 1336), 160)
	write(8, make([]byte, 800), 160)
	if got, err := read("5", 40*time.Millisecond); got != 0 || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("unexpected digits, telephone events and short tones must not match: got %q, %v", got, err)
	}
	write(8, inbandFixturePCM(960, 770, 1336), 240)
	if got, err := read("5", time.Second); got != '5' || err != nil {
		t.Fatalf("first A-law digit: got %q, %v", got, err)
	}
	if got, err := read("", 40*time.Millisecond); got != 0 || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("held digit must not trigger the next wait: got %q, %v", got, err)
	}
	write(0, make([]byte, 800), 80)
	write(0, inbandFixturePCM(640, 770, 1336), 80)
	if got, err := read("5", time.Second); got != '5' || err != nil {
		t.Fatalf("digit after release and read deadline restoration: got %q, %v", got, err)
	}

	timestamp += 400
	payload := append(inbandFixturePCM(400, 697, 1209), make([]byte, 800)...)
	payload = append(payload, inbandFixturePCM(400, 941, 1633)...)
	write(8, payload, 1200)
	for _, want := range "1D" {
		if got, err := read("", time.Second); got != want || err != nil {
			t.Fatalf("new digit after timestamp gap and multiple digits in one packet: got %q, %v, want %q", got, err, want)
		}
	}
}

func TestInbandDTMFSendCancellationDuringGap(t *testing.T) {
	sess, peer := inbandTestMedia(t, media.CodecAudioUlaw)
	var m diago.DialogMedia
	writer := media.NewRTPPacketWriterSession(sess)
	t.Cleanup(writer.ClockDisable)
	m.InitMediaSession(sess.Sess, nil, writer)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	var sendErr error
	go func() {
		defer close(done)
		sendErr = sendInbandDTMF(ctx, &m, "55", 5*time.Second)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	if err := peer.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var buf [1500]byte
	for {
		n, err := peer.Read(buf[:])
		if err != nil {
			t.Fatal(err)
		}
		var packet rtp.Packet
		if err := packet.Unmarshal(buf[:n]); err != nil {
			t.Fatal(err)
		}
		silent := len(packet.Payload) > 0
		for _, b := range packet.Payload {
			silent = silent && (b == 0xff || b == 0x7f)
		}
		if silent {
			break
		}
	}
	cancel()
	select {
	case <-done:
		if !errors.Is(sendErr, context.Canceled) {
			t.Fatalf("canceled sender returned %v", sendErr)
		}
	case <-time.After(500 * time.Millisecond):
		t.Error("canceled sender is still writing silence")
	}
}

func inbandFixturePCM(samples int, low, high float64) []byte {
	pcm := make([]byte, 2*samples)
	for i := range samples {
		t := 2 * math.Pi * float64(i) / 8000
		x := 6200*math.Sin(low*t) + 5300*math.Sin(high*t)
		binary.LittleEndian.PutUint16(pcm[2*i:], uint16(int16(x)))
	}
	return pcm
}

func inbandFixturePower(pcm []byte, freq float64) float64 {
	var sine, cosine float64
	for i := 0; i < len(pcm); i += 2 {
		x := float64(int16(binary.LittleEndian.Uint16(pcm[i:])))
		s, c := math.Sincos(math.Pi * freq * float64(i) / 8000)
		sine += s * x
		cosine += c * x
	}
	return sine*sine + cosine*cosine
}

func inbandTestMedia(t *testing.T, codecs ...media.Codec) (*media.RTPSession, *net.UDPConn) {
	t.Helper()
	rtpConn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rtpConn.Close() })
	rtcpConn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rtcpConn.Close() })
	peer, err := net.DialUDP("udp4", nil, rtpConn.LocalAddr().(*net.UDPAddr))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { peer.Close() })
	ms := &media.MediaSession{Codecs: codecs}
	ms.InitWithListeners(rtpConn, rtcpConn, peer.LocalAddr().(*net.UDPAddr))
	session := media.NewRTPSession(ms)
	t.Cleanup(func() {
		if err := session.Close(); err != nil && !errors.Is(err, os.ErrClosed) {
			t.Error(err)
		}
	})
	return session, peer
}
