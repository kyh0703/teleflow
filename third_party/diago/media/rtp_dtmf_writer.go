// SPDX-License-Identifier: MPL-2.0
// SPDX-FileCopyrightText: Copyright (c) 2024, Emir Aganovic

package media

import (
	"fmt"
	"io"
	"sync"
	"time"
)

type RTPDtmfWriter struct {
	codec        Codec
	writer       io.Writer
	packetWriter *RTPPacketWriter

	mu sync.Mutex
}

// RTP DTMF writer is midleware for passing RTP DTMF event.
// If it is chained it uses to block writer while writing DTFM events
func NewRTPDTMFWriter(codec Codec, rtpPacketizer *RTPPacketWriter, writer io.Writer) *RTPDtmfWriter {
	return &RTPDtmfWriter{
		codec:        codec,
		packetWriter: rtpPacketizer,
		writer:       writer,
	}
}

// Write is RTP io.Writer which adds more sync mechanism
func (w *RTPDtmfWriter) Write(b []byte) (int, error) {
	// If locked it means writer is currently writing DTMF over same stream
	w.mu.Lock()
	defer w.mu.Unlock()
	// Write whatever is intended
	n, err := w.writer.Write(b)
	if err != nil {
		return n, err
	}

	return n, nil
}

func (w *RTPDtmfWriter) WriteDTMF(dtmf rune) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.writeDTMF(dtmf)
}

func (w *RTPDtmfWriter) writeDTMF(dtmf rune) error {
	if w.codec.SampleRate != 8000 {
		return fmt.Errorf("only 8000Hz is supported")
	}

	p := w.packetWriter
	p.mu.Lock()
	defer p.mu.Unlock()

	var closed <-chan struct{}
	if session, ok := p.writer.(*RTPSession); ok {
		if !session.Sess.canSendRTP() || session.Sess.Raddr.Port == 0 || session.Sess.Raddr.IP.IsUnspecified() {
			return fmt.Errorf("RTP DTMF sending is disabled by the negotiated media")
		}
		if codec, ok := codecByPayloadType(session.Sess.CommonCodecs(), w.codec.PayloadType); !ok || !codec.Matches(w.codec) {
			return fmt.Errorf("telephone-event/8000 payload is no longer negotiated")
		}
		closed = session.rtcpClosed
	}

	ticker := p.clockTicker
	if ticker == nil {
		ticker = time.NewTicker(w.codec.SampleDur)
		defer ticker.Stop()
	} else {
		ticker.Reset(w.codec.SampleDur)
		if p.codec.SampleDur != w.codec.SampleDur {
			defer ticker.Reset(p.codec.SampleDur)
		}
	}
	step := w.codec.SampleTimestamp()
	var elapsed uint32
	defer func() { p.nextTimestamp += elapsed }()
	for i, event := range RTPDTMFEncode8000(dtmf) {
		select {
		case <-closed:
			return fmt.Errorf("RTP session closed during DTMF")
		default:
		}
		if _, err := p.writeSamplesUnsafe(p.writer, DTMFEncode(event), 0, i == 0, w.codec.PayloadType); err != nil {
			return err
		}
		elapsed += step
		p.lastSampleTime = <-ticker.C
	}
	return nil
}
