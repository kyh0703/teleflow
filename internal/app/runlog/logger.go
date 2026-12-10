package runlog

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"teleflow/internal/core/execution/ports"
)

type logHandler struct {
	ctx      context.Context
	instance string
	attrs    []slog.Attr
	group    string
}

func NewLogger(ctx context.Context, instance string) *slog.Logger {
	return slog.New(&logHandler{ctx: ctx, instance: instance})
}
func (h *logHandler) Enabled(context.Context, slog.Level) bool { return ports.LogEmitter(h.ctx) != nil }
func (h *logHandler) Handle(_ context.Context, r slog.Record) error {
	emitter := ports.LogEmitter(h.ctx)
	if emitter == nil {
		return nil
	}
	var message strings.Builder
	message.WriteString(r.Message)
	add := func(a slog.Attr) bool { fmt.Fprintf(&message, " %s%s=%v", h.group, a.Key, a.Value); return true }
	for _, a := range h.attrs {
		add(a)
	}
	r.Attrs(add)
	level := "info"
	switch {
	case r.Level >= slog.LevelError:
		level = "error"
	case r.Level >= slog.LevelWarn:
		level = "warning"
	case r.Level < slog.LevelInfo:
		level = "debug"
	}
	emitter.Emit("scenario:action-log", map[string]any{"source": "library", "level": level, "instanceId": h.instance, "message": message.String(), "timestamp": r.Time.UnixMilli()})
	return nil
}
func (h *logHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	next := *h
	next.attrs = append(append([]slog.Attr(nil), h.attrs...), attrs...)
	return &next
}
func (h *logHandler) WithGroup(name string) slog.Handler {
	next := *h
	if name != "" {
		next.group += name + "."
	}
	return &next
}
