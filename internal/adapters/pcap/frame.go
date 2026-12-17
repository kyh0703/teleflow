package pcap

import (
	"context"
	"encoding/binary"
	"net/netip"

	"teleflow/internal/app/pcapimport"
)

func (d *decoder) frame(ctx context.Context, link uint16, micros int64, untimed bool, data []byte) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	src, dst, proto, body := networkPayload(ipFrame(link, data))
	if len(body) < 8 {
		d.stats.Skipped++
		return nil
	}
	p := pcapimport.Packet{
		Source:          netip.AddrPortFrom(src, binary.BigEndian.Uint16(body)),
		Destination:     netip.AddrPortFrom(dst, binary.BigEndian.Uint16(body[2:])),
		TimestampMS:     micros / 1000,
		TimestampMicros: micros,
		Untimed:         untimed,
	}
	switch proto {
	case 17:
		size := int(binary.BigEndian.Uint16(body[4:]))
		if size >= 8 && size <= len(body) {
			p.Transport = "UDP"
			p.Payload = body[8:size:size]
			return d.emit(p)
		}
	case 6:
		if len(body) >= 20 {
			offset := int(body[12]>>4) * 4
			if offset >= 20 && offset <= len(body) {
				p.Transport = "TCP"
				p.Payload = body[offset:]
				return d.tcp(ctx, p, binary.BigEndian.Uint32(body[4:]), body[13])
			}
		}
	}
	d.stats.Skipped++
	return nil
}

func ipFrame(link uint16, data []byte) []byte {
	var typ uint16
	switch {
	case link == 1 && len(data) >= 14:
		typ, data = binary.BigEndian.Uint16(data[12:]), data[14:]
	case link == 113 && len(data) >= 16:
		typ, data = binary.BigEndian.Uint16(data[14:]), data[16:]
	case link == 276 && len(data) >= 20:
		typ, data = binary.BigEndian.Uint16(data), data[20:]
	case (link == 0 || link == 108) && len(data) >= 4:
		family := binary.BigEndian.Uint32(data)
		if family > 255 && link == 0 {
			family = binary.LittleEndian.Uint32(data)
		}
		switch family {
		case 2:
			typ = 0x0800
		case 10, 24, 28, 30:
			typ = 0x86dd
		}
		data = data[4:]
	case link == 12 || link == 101:
		return data
	case link == 228:
		typ = 0x0800
	case link == 229:
		typ = 0x86dd
	default:
		return nil
	}
	for range 4 {
		if len(data) < 4 || (typ != 0x8100 && typ != 0x88a8 && typ != 0x9100) {
			break
		}
		typ, data = binary.BigEndian.Uint16(data[2:]), data[4:]
	}
	if len(data) > 0 && ((typ == 0x0800 && data[0]>>4 == 4) || (typ == 0x86dd && data[0]>>4 == 6)) {
		return data
	}
	return nil
}

func networkPayload(ip []byte) (src, dst netip.Addr, proto byte, payload []byte) {
	if len(ip) < 20 {
		return
	}
	switch ip[0] >> 4 {
	case 4:
		header, end := int(ip[0]&15)*4, int(binary.BigEndian.Uint16(ip[2:]))
		if header < 20 || end < header || end > len(ip) || binary.BigEndian.Uint16(ip[6:])&0x3fff != 0 {
			return
		}
		src = netip.AddrFrom4([4]byte(ip[12:]))
		dst = netip.AddrFrom4([4]byte(ip[16:]))
		return src, dst, ip[9], ip[header:end]
	case 6:
		end := 40 + int(binary.BigEndian.Uint16(ip[4:]))
		if end > len(ip) {
			return
		}
		src = netip.AddrFrom16([16]byte(ip[8:]))
		dst = netip.AddrFrom16([16]byte(ip[24:]))
		proto, payload = ip[6], ip[40:end]
		for range 8 {
			if len(payload) < 8 {
				break
			}
			var n int
			switch proto {
			case 0, 43, 60:
				n = (int(payload[1]) + 1) * 8
			case 44:
				if binary.BigEndian.Uint16(payload[2:])&0xfff9 != 0 {
					return src, dst, 0, nil
				}
				n = 8
			case 51:
				n = (int(payload[1]) + 2) * 4
			default:
				return
			}
			if n > len(payload) {
				return src, dst, 0, nil
			}
			proto, payload = payload[0], payload[n:]
		}
	}
	return
}
