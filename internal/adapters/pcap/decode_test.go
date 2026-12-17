package pcap

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net/netip"
	"slices"
	"testing"

	"teleflow/internal/app/pcapimport"
)

func capture(order binary.AppendByteOrder, magic uint32, link uint32, frames ...[]byte) []byte {
	data := order.AppendUint32(nil, magic)
	data = order.AppendUint16(data, 2)
	data = order.AppendUint16(data, 4)
	data = append(data, make([]byte, 8)...)
	data = order.AppendUint32(data, 262144)
	data = order.AppendUint32(data, link)
	for i, frame := range frames {
		data = order.AppendUint32(data, uint32(100+i))
		data = order.AppendUint32(data, 987654)
		data = order.AppendUint32(data, uint32(len(frame)))
		data = order.AppendUint32(data, uint32(len(frame)))
		data = append(data, frame...)
	}
	return data
}

func ipv4(proto byte, payload []byte) []byte {
	ip := []byte{0x45, 0, 0, 0, 0, 0, 0, 0, 64, proto, 0, 0, 192, 0, 2, 1, 192, 0, 2, 2}
	binary.BigEndian.PutUint16(ip[2:], uint16(len(ip)+len(payload)))
	return append(ip, payload...)
}

func datagram(body string) []byte {
	udp := []byte{0x23, 0x28, 0x23, 0x29, 0, 0, 0, 0}
	binary.BigEndian.PutUint16(udp[4:], uint16(8+len(body)))
	return append(udp, body...)
}

func decodeCapture(t *testing.T, data []byte, want pcapimport.Stats) []pcapimport.Packet {
	t.Helper()
	var got []pcapimport.Packet
	stats, err := Decode(t.Context(), bytes.NewReader(data), func(p pcapimport.Packet) error {
		p.Payload = bytes.Clone(p.Payload)
		got = append(got, p)
		return nil
	})
	if err != nil || stats != want {
		t.Fatalf("Decode = %+v, %v; want %+v", stats, err, want)
	}
	return got
}

func TestDecodeUDPLinkTypes(t *testing.T) {
	const rtp = "\x80\x08\x00\x01\x00\x00\x00\x00\x12\x34\x56\x78\xff"
	ip := ipv4(17, datagram(rtp))
	for _, tt := range []struct {
		name string
		link uint32
		head []byte
	}{
		{"Ethernet", 1, append(make([]byte, 12), 8, 0)},
		{"QinQ", 1, append(make([]byte, 12), 0x88, 0xa8, 0, 3, 0x81, 0, 0, 7, 8, 0)},
		{"Linux cooked", 113, append(make([]byte, 14), 8, 0)},
		{"Linux cooked v2", 276, append([]byte{8, 0}, make([]byte, 18)...)},
		{"loopback", 0, []byte{2, 0, 0, 0}},
		{"loopback network order", 108, []byte{0, 0, 0, 2}},
		{"raw", 101, nil},
		{"IPv4", 228, nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			data := capture(binary.LittleEndian, 0xa1b2c3d4, tt.link, append(tt.head, ip...))
			got := decodeCapture(t, data, pcapimport.Stats{Format: "PCAP", Packets: 1})
			if len(got) != 1 || got[0].TimestampMS != 100987 || got[0].Transport != "UDP" || string(got[0].Payload) != rtp ||
				got[0].Source != netip.MustParseAddrPort("192.0.2.1:9000") || got[0].Destination != netip.MustParseAddrPort("192.0.2.2:9001") {
				t.Fatalf("unexpected UDP: %+v", got)
			}
		})
	}
}

func TestDecodeSkipsBadFramesWithoutLosingLaterPackets(t *testing.T) {
	fragment := ipv4(17, datagram("first fragment"))
	fragment[6] = 0x20
	short := ipv4(17, datagram("truncated"))
	badLength := ipv4(17, datagram("broken"))
	badLength[25] = 90
	data := capture(binary.BigEndian, 0xa1b23c4d, 101, fragment, short[:29], badLength, []byte{0x60}, ipv4(17, datagram("valid")))
	got := decodeCapture(t, data, pcapimport.Stats{Format: "PCAP", Packets: 5, Skipped: 4})
	if len(got) != 1 || got[0].TimestampMS != 104000 || string(got[0].Payload) != "valid" {
		t.Fatalf("unexpected packets: %+v", got)
	}
}

func ngBlock(order binary.AppendByteOrder, kind uint32, body []byte) []byte {
	size := uint32(12+len(body)+3) &^ 3
	block := order.AppendUint32(nil, kind)
	block = order.AppendUint32(block, size)
	block = append(block, body...)
	block = append(block, make([]byte, int(size)-4-len(block))...)
	return order.AppendUint32(block, size)
}

func ngSection(order binary.AppendByteOrder) []byte {
	header := order.AppendUint32(nil, 0x1a2b3c4d)
	header = order.AppendUint16(header, 1)
	header = order.AppendUint16(header, 0)
	return ngBlock(order, 0x0a0d0d0a, order.AppendUint64(header, ^uint64(0)))
}

func ngPacket(order binary.AppendByteOrder, id uint32, timestamp uint64, frame []byte) []byte {
	body := order.AppendUint32(nil, id)
	body = order.AppendUint32(body, uint32(timestamp>>32))
	body = order.AppendUint32(body, uint32(timestamp))
	body = order.AppendUint32(body, uint32(len(frame)))
	body = order.AppendUint32(body, uint32(len(frame)))
	return ngBlock(order, 6, append(body, frame...))
}

func TestDecodePCAPNGMixedInterfacesAndSections(t *testing.T) {
	le, be := binary.LittleEndian, binary.BigEndian
	ip := make([]byte, 48)
	ip[0], ip[6], ip[23], ip[39], ip[40] = 0x60, 60, 1, 2, 17
	ip = append(ip, datagram("v6")...)
	be.PutUint16(ip[4:], uint16(len(ip)-40))
	ip4 := ipv4(17, datagram("v4"))
	data := slices.Concat(
		ngSection(le),
		ngBlock(le, 1, []byte{101, 0, 0, 0, 0, 0, 0, 0}),
		ngBlock(le, 1, []byte{0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 1, 0, 9, 0, 0, 0, 0, 0, 0, 0}),
		ngBlock(le, 0x1234, nil),
		ngPacket(le, 1, 6_123_456_789, append([]byte{30, 0, 0, 0}, ip...)),
		ngPacket(le, 0, 7_567_999, ip4),
		ngPacket(le, 4, 8, ip4),
		ngSection(be),
		ngBlock(be, 1, []byte{0, 101, 0, 0, 0, 1, 0, 0, 0, 9, 0, 1, 0x8a, 0, 0, 0, 0, 14, 0, 8, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0}),
		ngPacket(be, 0, 1536, ip4),
		ngBlock(be, 3, append(be.AppendUint32(nil, uint32(len(ip4))), ip4...)),
	)
	got := decodeCapture(t, data, pcapimport.Stats{Format: "PCAPNG", Packets: 5, Skipped: 1})
	if len(got) != 4 || got[0].Source.String() != "[::1]:9000" || got[0].Destination.String() != "[::2]:9001" ||
		string(got[0].Payload) != "v6" || got[0].TimestampMS != 6123 || got[1].TimestampMS != 7567 ||
		got[2].TimestampMS != 9500 || got[3].TimestampMS != 0 || string(got[3].Payload) != "v4" {
		t.Fatalf("unexpected packets: %+v", got)
	}
}

func TestDecodeRejectsCorruptCapture(t *testing.T) {
	le := binary.LittleEndian
	badTrailer := ngSection(le)
	badTrailer[len(badTrailer)-1] = 42
	oversize := capture(le, 0xa1b2c3d4, 1, nil)
	le.PutUint32(oversize[32:], 0xffffffff)
	for _, tc := range []struct {
		name string
		data []byte
	}{
		{"unknown format", []byte("not a capture")},
		{"incomplete record", capture(le, 0xa1b2c3d4, 1, []byte{1, 2})[:41]},
		{"oversize record", oversize},
		{"bad trailer", badTrailer},
		{"oversize block", append(ngSection(le), 6, 0, 0, 0, 0xfc, 0xff, 0xff, 0xff)},
		{"short block", append(ngSection(le), 6, 0, 0, 0, 8, 0, 0, 0)},
		{"bad option", slices.Concat(ngSection(le), ngBlock(le, 1, []byte{1, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0xff, 0xff}))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Decode(t.Context(), bytes.NewReader(tc.data), func(pcapimport.Packet) error {
				t.Fatal("corrupt capture emitted data")
				return nil
			})
			if err == nil {
				t.Fatal("expected invalid capture error")
			}
		})
	}
}

func TestDecodeStopsAtCancellationOrCallbackError(t *testing.T) {
	frame := ipv4(17, datagram("hello"))
	data := capture(binary.BigEndian, 0xa1b2c3d4, 101, frame, frame)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Decode(ctx, bytes.NewReader(data), nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
	stats, err := Decode(t.Context(), bytes.NewReader(data), func(pcapimport.Packet) error { return io.EOF })
	if !errors.Is(err, io.EOF) || stats.Packets != 1 {
		t.Fatalf("failed to stop on emit error: %+v, %v", stats, err)
	}
}
