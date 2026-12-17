package pcap

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"testing"

	"teleflow/internal/app/pcapimport"
)

func segment(seq uint32, flags byte, body string) []byte {
	tcp := make([]byte, 20)
	binary.BigEndian.PutUint16(tcp, 9050)
	binary.BigEndian.PutUint16(tcp[2:], 9051)
	binary.BigEndian.PutUint32(tcp[4:], seq)
	tcp[12], tcp[13] = 0x50, flags
	return ipv4(6, append(tcp, body...))
}

const (
	invite = "INVITE sip:b@example.org SIP/2.0\r\nCall-ID: a\r\nContent-Length: 8\r\n\r\nv=0\r\nabc"
	ack    = "ACK sip:b@example.org SIP/2.0\r\ni: a\r\nl: 0\r\n\r\n"
)

func TestDecodeReassemblesOrderedTCPMessages(t *testing.T) {
	var start uint32 = 0xfffffff0
	stream := "\r\n" + invite + ack
	data := capture(binary.LittleEndian, 0xa1b2c3d4, 101,
		segment(start-1, 2, ""),
		segment(start, 16, stream[:5]),
		segment(start+35, 16, stream[35:len(invite)]),
		segment(start+35, 16, stream[35:len(invite)]),
		segment(start+3, 16, stream[3:36]),
		segment(start+uint32(len(invite)), 16, stream[len(invite):]),
		segment(start, 16, stream),
		segment(start+uint32(len(stream)), 17, ""),
	)
	got := decodeCapture(t, data, pcapimport.Stats{Format: "PCAP", Packets: 8})
	if len(got) != 2 || string(got[0].Payload) != invite || string(got[1].Payload) != ack ||
		got[0].Source.String() != "192.0.2.1:9050" || got[0].Destination.String() != "192.0.2.2:9051" ||
		got[0].Transport != "TCP" || got[0].TimestampMS != 105987 || got[1].TimestampMS != 105987 {
		t.Fatalf("unexpected SIP: %+v", got)
	}
}

func TestDecodeTCPOutOfOrderWithoutHandshake(t *testing.T) {
	for _, msg := range []string{invite, ack, "SIP/2.0 200 OK\r\nl: 3\r\n\r\nYES"} {
		for cut := 1; cut < len(msg); cut++ {
			data := capture(binary.LittleEndian, 0xa1b2c3d4, 101,
				segment(10+uint32(cut), 16, msg[cut:]), segment(10, 16, msg[:cut]),
			)
			var got []string
			stats, err := Decode(t.Context(), bytes.NewReader(data), func(p pcapimport.Packet) error {
				got = append(got, string(p.Payload))
				return nil
			})
			if err != nil || stats.Skipped != 0 || len(got) != 1 || got[0] != msg {
				t.Fatalf("split after %q: got %q, %+v, %v", msg[:cut], got, stats, err)
			}
		}
	}
}

func TestDecodeRetransmittedSYNDoesNotReplaySIP(t *testing.T) {
	data := capture(binary.LittleEndian, 0xa1b2c3d4, 101,
		segment(10, 2, ""), segment(11, 16, invite), segment(10, 2, ""), segment(11, 16, invite),
		segment(11+uint32(len(invite)), 16, ack),
	)
	got := decodeCapture(t, data, pcapimport.Stats{Format: "PCAP", Packets: 5})
	if len(got) != 2 || string(got[0].Payload) != invite || string(got[1].Payload) != ack {
		t.Fatalf("unexpected SIP: %+v", got)
	}
}

func TestDecodeTCPResponseAcrossSingleByteSegments(t *testing.T) {
	const response = "SIP/2.0 200 OK\r\nCall-ID: a\r\ncOnTeNt-LeNgTh: 4\r\n\r\nbody"
	var frames [][]byte
	for i := range len(response) {
		frames = append(frames, segment(uint32(i), 16, response[i:i+1]))
	}
	data := capture(binary.LittleEndian, 0xa1b2c3d4, 101, frames...)
	got := decodeCapture(t, data, pcapimport.Stats{Format: "PCAP", Packets: len(frames)})
	if len(got) != 1 || string(got[0].Payload) != response {
		t.Fatalf("unexpected SIP: %+v", got)
	}
}

func TestDecodeTCPCallbackErrorIsNotSkippedData(t *testing.T) {
	data := capture(binary.LittleEndian, 0xa1b2c3d4, 101, segment(7, 16, invite+ack))
	stop := errors.New("stop")
	stats, err := Decode(t.Context(), bytes.NewReader(data), func(pcapimport.Packet) error {
		return stop
	})
	if !errors.Is(err, stop) || stats.Skipped != 0 {
		t.Fatalf("expected callback error on valid data, got %+v, %v", stats, err)
	}
}

func TestDecodeSkipsUnreadableTCPData(t *testing.T) {
	for _, tt := range []struct {
		name string
		body string
	}{
		{"encrypted", "\x16\x03\x01\x00\x0a"},
		{"HTTP", "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"},
		{"incomplete", invite[:len(invite)-1]},
		{"overflow", "SIP/2.0 200 OK\r\nContent-Length: 999999999999999999999\r\n\r\n"},
		{"conflict", "SIP/2.0 200 OK\r\nContent-Length: 5\r\nl: 0\r\n\r\n"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			data := capture(binary.LittleEndian, 0xa1b2c3d4, 101,
				segment(1000, 16, tt.body), segment(1001, 2, ""), segment(1002, 16, ack))
			got := decodeCapture(t, data, pcapimport.Stats{Format: "PCAP", Packets: 3, Skipped: 1})
			if len(got) != 1 || string(got[0].Payload) != ack {
				t.Fatalf("unexpected SIP: %+v", got)
			}
		})
	}
}

func TestDecodeTCPStopsBetweenCoalescedMessages(t *testing.T) {
	data := capture(binary.LittleEndian, 0xa1b2c3d4, 101, segment(7, 16, invite+ack))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var emitted int
	_, err := Decode(ctx, bytes.NewReader(data), func(p pcapimport.Packet) error {
		emitted++
		cancel()
		return nil
	})
	if !errors.Is(err, context.Canceled) || emitted != 1 {
		t.Fatalf("expected cancellation after one message, got %d, %v", emitted, err)
	}
}
