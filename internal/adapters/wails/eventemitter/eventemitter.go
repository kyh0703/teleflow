package eventemitter

import (
	"context"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type Emitter struct {
	ctx context.Context
}

func New(ctx context.Context) *Emitter {
	return &Emitter{ctx: ctx}
}

func (e *Emitter) Emit(eventName string, data map[string]interface{}) {
	if e.ctx == nil {
		return
	}

	app := application.Get()
	if app != nil {
		app.Event.Emit(eventName, data)
	}
}
