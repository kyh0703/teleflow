package main

import (
	"encoding/json"
	"errors"
	"os"
	"time"

	"teleflow/internal/app/execution"
	"teleflow/internal/core/execution/ports"
)

type progressWriter struct {
	file    *os.File
	encoder *json.Encoder
	legs    map[string]*progressLeg
	err     error
}

type progressLeg struct {
	number int
	last   time.Time
}

func openProgress(path string) (*progressWriter, error) {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	return &progressWriter{file: file, encoder: json.NewEncoder(file)}, nil
}

func (p *progressWriter) record(name string, data map[string]any, poolID string) {
	if p.err != nil {
		return
	}
	if poolID != "" {
		if name != ports.EventPoolLoad {
			return
		}
		s, ok := data["sample"].(ports.PoolLoadSample)
		if !ok || s.PoolID != poolID {
			return
		}
		s.LastFailedCallID = ""
		p.err = p.encoder.Encode(struct {
			At   time.Time            `json:"at"`
			Pool ports.PoolLoadSample `json:"pool"`
		}{time.Now(), s})
		return
	}
	switch name {
	case execution.EventStarted, execution.EventCompleted, execution.EventFailed, execution.EventStopped:
		p.err = p.encoder.Encode(map[string]any{"at": time.Now(), "event": name})
	case ports.EventRTPTraffic:
		if p.legs == nil {
			p.legs = make(map[string]*progressLeg)
		}
		id, _ := data["instanceId"].(string)
		leg := p.legs[id]
		if leg == nil {
			leg = &progressLeg{number: len(p.legs) + 1}
			p.legs[id] = leg
		}
		now := time.Now()
		if data["final"] != true && now.Sub(leg.last) < 10*time.Second {
			return
		}
		leg.last = now
		p.err = p.encoder.Encode(map[string]any{"at": now, "leg": leg.number, "sent": data["sent"], "received": data["received"], "rxActive": data["rxActive"], "rxEnabled": data["rxEnabled"], "final": data["final"]})
	}
}

func (p *progressWriter) close() error { return errors.Join(p.err, p.file.Close()) }
