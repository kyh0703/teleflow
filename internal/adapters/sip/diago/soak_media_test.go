package diago

import (
	"context"
	"errors"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

type soakDatagram struct {
	sequence uint16
	payload  byte
	arrival  time.Duration
}

type soakSink struct {
	start time.Time
	got   []soakDatagram
	err   error
}

func (s *soakSink) WriteRTP(packet *rtp.Packet) error {
	s.got = append(s.got, soakDatagram{packet.SequenceNumber, packet.Payload[0], time.Since(s.start)})
	return s.err
}

func TestSoakDelayedRTPPreservesPacingAndSequenceGaps(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		sink := &soakSink{start: time.Now()}
		cfg := &ports.SoakOptions{DelayMS: 80, LossPercent: 25}
		w := newSoakWriter(t.Context(), sink, cfg)
		packet := rtp.Packet{Payload: []byte{0}}
		for i := range 5 {
			packet.SequenceNumber, packet.Payload[0] = uint16(100+i), byte(i+1)
			if err := w.WriteRTP(&packet); err != nil {
				t.Fatal(err)
			}
			time.Sleep(20 * time.Millisecond)
		}
		time.Sleep(80 * time.Millisecond)
		if err := w.close(); err != nil {
			t.Fatal(err)
		}
		want := []soakDatagram{{100, 1, 80 * time.Millisecond}, {101, 2, 100 * time.Millisecond}, {102, 3, 120 * time.Millisecond}, {104, 5, 160 * time.Millisecond}}
		if !slices.Equal(sink.got, want) || cfg.Dropped.Load() != 1 {
			t.Fatalf("wire got %v, drops %d", sink.got, cfg.Dropped.Load())
		}
	})
}

func TestSoakJitterIsReproducibleAndCancellable(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		run := func() []soakDatagram {
			sink := &soakSink{start: time.Now()}
			ctx, cancel := context.WithCancel(t.Context())
			w := newSoakWriter(ctx, sink, &ports.SoakOptions{DelayMS: 100, JitterMS: 40})
			for i := range 12 {
				if err := w.WriteRTP(&rtp.Packet{Header: rtp.Header{SequenceNumber: uint16(i)}, Payload: []byte{1}}); err != nil {
					t.Fatal(err)
				}
				time.Sleep(20 * time.Millisecond)
			}
			synctest.Wait()
			cancel()
			if err := w.close(); err != nil {
				t.Fatal(err)
			}
			return sink.got
		}
		a, b := run(), run()
		if !slices.Equal(a, b) || len(a) < 5 || len(a) > 8 {
			t.Fatalf("expected reproducible deliveries without late sends: %v vs %v", a, b)
		}
		delays := map[time.Duration]bool{}
		for _, datagram := range a {
			delay := datagram.arrival - time.Duration(datagram.sequence)*20*time.Millisecond
			if delay < 100*time.Millisecond || delay > 140*time.Millisecond {
				t.Fatalf("delay outside requested range: %v", delay)
			}
			delays[delay] = true
		}
		if len(delays) < 2 {
			t.Fatalf("no jitter on the wire: %v", a)
		}
	})
}

func TestSoakPropagatesDelayedSocketFailure(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		sink := &soakSink{err: errors.New("closed UDP socket")}
		w := newSoakWriter(t.Context(), sink, &ports.SoakOptions{DelayMS: 100})
		if err := w.WriteRTP(&rtp.Packet{Payload: []byte{1}}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		if err := w.close(); !errors.Is(err, sink.err) {
			t.Fatalf("lost UDP failure: %v", err)
		}
	})
}
