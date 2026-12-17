package pcap

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"math/bits"
)

type captureInterface struct {
	link    uint16
	snaplen uint32
	units   uint64
	offset  int64
}

func (d *decoder) pcapng(ctx context.Context) error {
	var order binary.ByteOrder
	var interfaces []captureInterface
	for ctx.Err() == nil {
		header, err := d.reader.Peek(12)
		if err == io.EOF && len(header) == 0 {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read PCAPNG block: %w", err)
		}
		if binary.BigEndian.Uint32(header) == 0x0a0d0d0a {
			switch binary.BigEndian.Uint32(header[8:]) {
			case 0x1a2b3c4d:
				order = binary.BigEndian
			case 0x4d3c2b1a:
				order = binary.LittleEndian
			default:
				return errors.New("invalid PCAPNG byte order")
			}
		}
		size := order.Uint32(header[4:])
		if size < 12 || size%4 != 0 {
			return errors.New("invalid PCAPNG block length")
		}
		block, err := d.read(size)
		if err != nil {
			return err
		}
		if order.Uint32(block[size-4:]) != size {
			return errors.New("invalid PCAPNG block trailer")
		}
		body := block[8 : size-4]
		kind := order.Uint32(block)
		switch kind {
		case 0x0a0d0d0a:
			if len(body) < 16 || order.Uint16(body[4:]) != 1 {
				return errors.New("invalid or unsupported PCAPNG section")
			}
			interfaces = interfaces[:0]
			d.flushStreams()
		case 1:
			if len(interfaces) >= 4096 {
				return errors.New("too many PCAPNG interfaces")
			}
			iface, err := parseInterface(order, body)
			if err != nil {
				return err
			}
			interfaces = append(interfaces, iface)
		case 2, 3, 6:
			d.stats.Packets++
			link, micros, data := ngFrame(order, interfaces, kind, body)
			if len(data) == 0 {
				d.stats.Skipped++
				continue
			}
			if err := d.frame(ctx, link, micros, kind == 3, data); err != nil {
				return err
			}
		}
	}
	return ctx.Err()
}

func parseInterface(order binary.ByteOrder, body []byte) (captureInterface, error) {
	var iface captureInterface
	if len(body) < 8 {
		return iface, errors.New("short PCAPNG interface description")
	}
	iface.link = order.Uint16(body)
	iface.snaplen = order.Uint32(body[4:])
	iface.units = 1_000_000
	for opts := body[8:]; len(opts) >= 4; {
		code := order.Uint16(opts)
		n := int(order.Uint16(opts[2:]))
		if n > len(opts)-4 {
			return iface, errors.New("invalid PCAPNG interface option length")
		}
		value := opts[4 : 4+n]
		switch code {
		case 0:
			return iface, nil
		case 9:
			if n != 1 {
				return iface, errors.New("invalid PCAPNG timestamp resolution")
			}
			exp := value[0] & 0x7f
			if value[0]&0x80 != 0 && exp <= 63 {
				iface.units = 1 << exp
			} else if value[0] <= 19 {
				iface.units = 1
				for range exp {
					iface.units *= 10
				}
			} else {
				return iface, errors.New("unsupported PCAPNG timestamp resolution")
			}
		case 14:
			if n != 8 {
				return iface, errors.New("invalid PCAPNG timestamp offset")
			}
			seconds := int64(order.Uint64(value))
			if seconds > math.MaxInt64/1_000_000 || seconds < math.MinInt64/1_000_000 {
				return iface, errors.New("PCAPNG timestamp offset out of range")
			}
			iface.offset = seconds * 1_000_000
		}
		opts = opts[4+((n+3)&^3):]
	}
	return iface, nil
}

func ngFrame(order binary.ByteOrder, interfaces []captureInterface, kind uint32, body []byte) (uint16, int64, []byte) {
	var id, size uint32
	var micros int64
	if kind == 3 {
		if len(body) < 4 || len(interfaces) == 0 {
			return 0, 0, nil
		}
		size = order.Uint32(body)
		body = body[4:]
	} else {
		if len(body) < 20 {
			return 0, 0, nil
		}
		id = order.Uint32(body)
		if kind == 2 {
			id = uint32(order.Uint16(body))
		}
		if id >= uint32(len(interfaces)) {
			return 0, 0, nil
		}
		iface := interfaces[id]
		ticks := uint64(order.Uint32(body[4:]))<<32 | uint64(order.Uint32(body[8:]))
		hi, lo := bits.Mul64(ticks, 1_000_000)
		if hi >= iface.units {
			return 0, 0, nil
		}
		elapsed, _ := bits.Div64(hi, lo, iface.units)
		if elapsed > math.MaxInt64 || iface.offset > math.MaxInt64-int64(elapsed) {
			return 0, 0, nil
		}
		micros = int64(elapsed) + iface.offset
		if micros < -(1<<53-1) || micros > 1<<53-1 {
			return 0, 0, nil
		}
		size = order.Uint32(body[12:])
		if size != order.Uint32(body[16:]) {
			return 0, 0, nil
		}
		body = body[20:]
	}
	iface := interfaces[id]
	if size > uint32(len(body)) || (iface.snaplen != 0 && size > iface.snaplen) {
		return 0, 0, nil
	}
	return iface.link, micros, body[:size]
}
