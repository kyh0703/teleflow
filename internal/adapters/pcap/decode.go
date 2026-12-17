package pcap

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"

	"teleflow/internal/app/pcapimport"
)

const maxRecord = 1 << 20

type decoder struct {
	reader  *bufio.Reader
	buf     []byte
	emit    func(pcapimport.Packet) error
	stats   pcapimport.Stats
	streams streamTable
}

func Decode(ctx context.Context, r io.Reader, emit func(pcapimport.Packet) error) (pcapimport.Stats, error) {
	d := decoder{reader: bufio.NewReader(r), emit: emit}
	if err := ctx.Err(); err != nil {
		return d.stats, err
	}
	magic, err := d.reader.Peek(4)
	if err != nil {
		return d.stats, fmt.Errorf("read capture signature: %w", err)
	}
	switch binary.BigEndian.Uint32(magic) {
	case 0x0a0d0d0a:
		d.stats.Format = "PCAPNG"
		err = d.pcapng(ctx)
	case 0xa1b2c3d4, 0xd4c3b2a1, 0xa1b23c4d, 0x4d3cb2a1:
		d.stats.Format = "PCAP"
		err = d.classic(ctx)
	default:
		return d.stats, errors.New("not a PCAP or PCAPNG capture")
	}
	d.flushStreams()
	return d.stats, err
}

func (d *decoder) read(size uint32) ([]byte, error) {
	if size > maxRecord {
		return nil, errors.New("capture record exceeds 1 MiB")
	}
	if size > uint32(cap(d.buf)) {
		d.buf = make([]byte, size, min(maxRecord, max(2048, size*2)))
	}
	data := d.buf[:size]
	if _, err := io.ReadFull(d.reader, data); err != nil {
		if err == io.EOF {
			err = io.ErrUnexpectedEOF
		}
		return nil, fmt.Errorf("read capture record: %w", err)
	}
	return data, nil
}

func (d *decoder) classic(ctx context.Context) error {
	header, err := d.read(24)
	if err != nil {
		return err
	}
	var order binary.ByteOrder = binary.BigEndian
	if header[0] != 0xa1 {
		order = binary.LittleEndian
	}
	if order.Uint16(header[4:]) != 2 || order.Uint16(header[6:]) != 4 {
		return errors.New("unsupported PCAP version")
	}
	divisor := uint32(1)
	if order.Uint32(header) == 0xa1b23c4d {
		divisor = 1000
	}
	snaplen := order.Uint32(header[16:])
	link := uint16(order.Uint32(header[20:]))
	for ctx.Err() == nil {
		if _, err := d.reader.Peek(1); err == io.EOF {
			return nil
		} else if err != nil {
			return err
		}
		record, err := d.read(16)
		if err != nil {
			return err
		}
		micros := int64(order.Uint32(record))*1_000_000 + int64(order.Uint32(record[4:])/divisor)
		size, original := order.Uint32(record[8:]), order.Uint32(record[12:])
		frame, err := d.read(size)
		if err != nil {
			return err
		}
		d.stats.Packets++
		if size != original || (snaplen != 0 && size > snaplen) {
			d.stats.Skipped++
			continue
		}
		if err := d.frame(ctx, link, micros, false, frame); err != nil {
			return err
		}
	}
	return ctx.Err()
}
