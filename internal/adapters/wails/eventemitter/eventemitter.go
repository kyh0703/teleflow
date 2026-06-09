package eventemitter

import (
	"context"

	"github.com/wailsapp/wails/v3/pkg/application"
	"teleflow/internal/adapters/execution/eventpayload"
	"teleflow/internal/core/execution/ports"
)

type Emitter struct {
	ctx context.Context
}

func New(ctx context.Context) *Emitter {
	return &Emitter{ctx: ctx}
}

func (e *Emitter) Emit(event ports.Event) {
	if e.ctx == nil {
		return
	}

	eventName, data := eventpayload.Payload(event)
	app := application.Get()
	if app != nil {
		app.Event.Emit(eventName, data)
	}
}
