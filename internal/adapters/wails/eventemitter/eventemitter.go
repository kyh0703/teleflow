package eventemitter

import (
	"context"

	"github.com/wailsapp/wails/v3/pkg/application"
	"teleflow/internal/core/execution/ports"
)

type Emitter struct {
	ctx        context.Context
	recordings *Recordings
}

func New(ctx context.Context, recordings *Recordings) *Emitter {
	return &Emitter{ctx: ctx, recordings: recordings}
}

func (e *Emitter) Emit(eventName string, data map[string]interface{}) {
	if e.ctx == nil {
		return
	}

	if eventName == ports.EventRTPTraffic {
		if path, ok := data["recordingPath"].(string); ok {
			delete(data, "recordingPath")
			data["recordingUrl"] = e.recordings.Publish(path)
		}
	}

	app := application.Get()
	if app != nil {
		app.Event.Emit(eventName, data)
	}
}
