package diago

import (
	"context"
	"errors"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

func (src *playbackSource) playImpaired(ctx context.Context, m *diago.DialogMedia, cfg *ports.SoakOptions) (int64, error) {
	session := m.MediaSession()
	if !ports.LocalOnly(ctx) || !session.Laddr.IP.IsLoopback() || !session.RTPRemoteAddr().IP.IsLoopback() {
		return 0, errors.New("RTP impairment requires dedicated loopback endpoints")
	}
	writer := m.RTPPacketWriter
	original, codec := writer.Writer(), writer.Codec()
	faults := newSoakWriter(ctx, original, cfg)
	writer.UpdateWriter(faults, codec)
	played, err := src.play(ctx, m)
	if writer.Writer() == faults {
		writer.UpdateWriter(original, codec)
	}
	if sendErr := faults.close(); sendErr != nil {
		return played, sendErr
	}
	return played, err
}

type scheduledRTP struct {
	packet rtp.Packet
	at     time.Time
}

type soakWriter struct {
	cfg     *ports.SoakOptions
	target  media.RTPWriter
	loss    int
	jitter  *rand.Rand
	free    chan *scheduledRTP
	queue   chan *scheduledRTP
	cancel  context.CancelFunc
	done    chan struct{}
	err     error
}

func newSoakWriter(ctx context.Context, target media.RTPWriter, cfg *ports.SoakOptions) *soakWriter {
	w := &soakWriter{cfg: cfg, target: target}
	maxDelay := cfg.DelayMS + cfg.JitterMS
	if maxDelay == 0 {
		return w
	}
	if cfg.JitterMS != 0 {
		w.jitter = rand.New(rand.NewPCG(1, 2))
	}
	slots := make([]scheduledRTP, maxDelay/20+4)
	w.free = make(chan *scheduledRTP, len(slots))
	w.queue = make(chan *scheduledRTP, len(slots))
	for i := range slots {
		w.free <- &slots[i]
	}
	ctx, w.cancel = context.WithCancel(ctx)
	w.done = make(chan struct{})
	go w.deliver(ctx)
	return w
}

func (w *soakWriter) WriteRTP(p *rtp.Packet) error {
	w.loss += w.cfg.LossPercent
	if w.loss >= 100 {
		w.loss -= 100
		w.cfg.Dropped.Add(1)
		return nil
	}
	if w.queue == nil {
		return w.target.WriteRTP(p)
	}
	delay := w.cfg.DelayMS
	if w.jitter != nil {
		delay += w.jitter.IntN(w.cfg.JitterMS + 1)
	}
	at := time.Now().Add(time.Duration(delay) * time.Millisecond)
	select {
	case <-w.done:
		return w.err
	case slot := <-w.free:
		slot.at = at
		slot.packet.Header = p.Header
		slot.packet.Payload = append(slot.packet.Payload[:0], p.Payload...)
		w.queue <- slot
		return nil
	}
}

func (w *soakWriter) deliver(ctx context.Context) {
	defer close(w.done)
	pending := make([]*scheduledRTP, 0, cap(w.free))
	timer := time.NewTimer(0)
	defer timer.Stop()
	for ctx.Err() == nil {
		var wake <-chan time.Time
		if len(pending) > 0 {
			first := pending[0]
			wait := time.Until(first.at)
			if wait <= 0 {
				if w.err = w.target.WriteRTP(&first.packet); w.err != nil {
					return
				}
				w.free <- first
				pending = slices.Delete(pending, 0, 1)
				continue
			}
			timer.Reset(wait)
			wake = timer.C
		}
		select {
		case <-ctx.Done():
			return
		case slot := <-w.queue:
			i := len(pending)
			for i > 0 && pending[i-1].at.After(slot.at) {
				i--
			}
			pending = slices.Insert(pending, i, slot)
		case <-wake:
		}
	}
}

func (w *soakWriter) close() error {
	if w.cancel != nil {
		w.cancel()
		<-w.done
	}
	return w.err
}
