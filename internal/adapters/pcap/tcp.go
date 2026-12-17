package pcap

import (
	"bytes"
	"container/list"
	"context"
	"net/netip"
	"slices"

	"teleflow/internal/app/pcapimport"
)

const (
	maxStreams = 256
	maxQueued  = 32
	maxMessage = 128 << 10
	maxSIPHead = 32 << 10
)

type direction struct {
	src, dst netip.AddrPort
}

type fragment struct {
	seq  uint32
	data []byte
}

type stream struct {
	key     direction
	entry   *list.Element
	started bool
	first   uint32
	next    uint32
	waiting []fragment
	queued  int
	partial []byte
	frames  int
	want    int
}

type streamTable struct {
	active map[direction]*stream
	recent list.List
}

func (d *decoder) closeStream(s *stream) {
	if s == nil {
		return
	}
	d.stats.Skipped += s.frames + len(s.waiting)
	d.streams.recent.Remove(s.entry)
	delete(d.streams.active, s.key)
}

func (d *decoder) flushStreams() {
	for _, s := range d.streams.active {
		d.closeStream(s)
	}
}

func (d *decoder) tcp(ctx context.Context, p pcapimport.Packet, seq uint32, flags byte) error {
	key := direction{p.Source, p.Destination}
	table := &d.streams
	s := table.active[key]
	syn, fin, rst := flags&2 != 0, flags&1 != 0, flags&4 != 0
	if syn {
		seq++
	}
	newSyn := syn && (s == nil || !s.started || s.first != seq)
	if newSyn || rst {
		d.closeStream(s)
		s = nil
		if rst || flags&16 == 0 {
			d.closeStream(table.active[direction{p.Destination, p.Source}])
		}
	}
	if rst {
		if len(p.Payload) != 0 {
			d.stats.Skipped++
		}
		return nil
	}
	if !syn && len(p.Payload) == 0 {
		if fin {
			d.closeStream(s)
		}
		return nil
	}
	if s == nil {
		if !syn && p.Payload[0] < ' ' && p.Payload[0] != '\r' && p.Payload[0] != '\n' {
			d.stats.Skipped++
			return nil
		}
		if table.active == nil {
			table.active = make(map[direction]*stream)
		}
		if len(table.active) == maxStreams {
			d.closeStream(table.recent.Back().Value.(*stream))
		}
		s = &stream{key: key}
		s.entry = table.recent.PushFront(s)
		table.active[key] = s
	} else {
		table.recent.MoveToFront(s.entry)
	}
	if !s.started && (syn || syncToken(p.Payload)) {
		s.started, s.first, s.next = true, seq, seq
	}
	if !s.started || int32(seq-s.next) > 0 {
		if !s.queue(seq, p.Payload) {
			d.stats.Skipped++
			return nil
		}
		if s.started || !s.syncQueued() {
			return nil
		}
	} else if err := d.accept(ctx, s, p, seq); err != nil {
		return err
	}
	for len(s.waiting) != 0 {
		part := s.waiting[0]
		if int32(part.seq-s.next) > 0 {
			break
		}
		s.queued -= len(part.data)
		s.waiting = slices.Delete(s.waiting, 0, 1)
		p.Payload = part.data
		if err := d.accept(ctx, s, p, part.seq); err != nil {
			return err
		}
	}
	if fin {
		d.closeStream(s)
	}
	return nil
}

func (s *stream) syncQueued() bool {
	if len(s.waiting) < 2 {
		return false
	}
	var prefix [32]byte
	first := s.waiting[0].seq
	n := 0
	for _, part := range s.waiting {
		pos := part.seq - first
		if pos > uint32(n) || n == len(prefix) {
			break
		}
		n = max(n, int(pos)+copy(prefix[pos:], part.data))
	}
	if !syncToken(prefix[:n]) {
		return false
	}
	s.started, s.first, s.next = true, first, first
	return true
}

func (s *stream) queue(seq uint32, data []byte) bool {
	if (s.started && seq-s.next > maxMessage) || len(s.waiting) >= maxQueued || s.queued+len(data) > maxMessage {
		return false
	}
	index := len(s.waiting)
	for i, part := range s.waiting {
		if part.seq == seq && len(part.data) >= len(data) {
			return true
		}
		if int32(part.seq-seq) > 0 {
			index = i
			break
		}
	}
	s.waiting = slices.Insert(s.waiting, index, fragment{seq, bytes.Clone(data)})
	s.queued += len(data)
	return true
}

func (d *decoder) accept(ctx context.Context, s *stream, p pcapimport.Packet, seq uint32) error {
	overlap := s.next - seq
	if overlap >= uint32(len(p.Payload)) {
		return nil
	}
	data := p.Payload[overlap:]
	s.next += uint32(len(data))
	prior := len(s.partial)
	if prior > 0 {
		data = append(s.partial, data...)
		s.partial = nil
	}
	s.frames++
	for len(data) != 0 {
		if err := ctx.Err(); err != nil {
			return err
		}
		if bytes.HasPrefix(data, []byte("\r\n")) {
			data, prior = data[2:], 0
			continue
		}
		if s.want == 0 {
			s.want = messageSize(data, prior)
		}
		if s.want < 0 {
			d.stats.Skipped += s.frames
			s.frames, s.want = 0, 0
			return nil
		}
		if s.want == 0 || len(data) < s.want {
			if prior == 0 {
				data = bytes.Clone(data)
			}
			s.partial = data
			return nil
		}
		p.Payload = data[:s.want:s.want]
		data, prior = data[s.want:], 0
		s.frames, s.want = 0, 0
		if err := d.emit(p); err != nil {
			return err
		}
	}
	s.frames = 0
	return nil
}
