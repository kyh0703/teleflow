package media

import (
	"errors"
	"net"
	"sync"
	"time"

	"github.com/pion/rtp"
)

type G711Frame struct {
	At        time.Time
	Payload   []byte
	SSRC      uint32
	Timestamp uint32
	Sent      bool
	ALaw      bool
}

type g711Capture struct {
	mu      sync.Mutex
	free    chan *G711Frame
	pending chan *G711Frame
	stopped bool
	err     error
}

func (s *RTPSession) CaptureG711(consume func(G711Frame) error) (func() error, error) {
	traffic := s.traffic
	if traffic == nil || consume == nil {
		return nil, errors.New("G.711 capture requires an RTP session and a consumer")
	}
	const capacity = 128
	c := &g711Capture{free: make(chan *G711Frame, capacity), pending: make(chan *G711Frame, capacity)}
	frames := make([]G711Frame, capacity)
	for i := range frames {
		c.free <- &frames[i]
	}
	if !traffic.capture.CompareAndSwap(nil, c) {
		return nil, errors.New("G.711 capture already active")
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		for frame := range c.pending {
			if err := consume(*frame); err != nil {
				c.mu.Lock()
				c.err = errors.Join(c.err, err)
				c.mu.Unlock()
				return
			}
			c.free <- frame
		}
	}()
	return sync.OnceValue(func() error {
		traffic.capture.Store(nil)
		c.mu.Lock()
		c.stopped = true
		close(c.pending)
		c.mu.Unlock()
		<-done
		return c.err
	}), nil
}

func (c *g711Capture) receive(sess *MediaSession, pkt *rtp.Packet, now time.Time) {
	from, ok := sess.ReadRTPFromAddr.(*net.UDPAddr)
	if !ok || !sameRTPEndpoint(from, sess.rtpRemoteAddr()) {
		return
	}
	codec, _ := sess.localCodecByPayloadType(pkt.PayloadType)
	c.enqueue(false, codec, pkt, now)
}

func (c *g711Capture) enqueue(sent bool, codec Codec, pkt *rtp.Packet, now time.Time) {
	alaw := codec.Matches(CodecAudioAlaw)
	if len(pkt.Payload) == 0 || !alaw && !codec.Matches(CodecAudioUlaw) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.stopped || c.err != nil {
		return
	}
	select {
	case frame := <-c.free:
		frame.At, frame.Sent, frame.ALaw = now, sent, alaw
		frame.SSRC, frame.Timestamp = pkt.SSRC, pkt.Timestamp
		frame.Payload = append(frame.Payload[:0], pkt.Payload...)
		c.pending <- frame
	default:
		c.err = errors.New("G.711 capture queue full")
	}
}
