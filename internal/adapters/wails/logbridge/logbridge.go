package logbridge

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"teleflow/internal/core/execution/ports"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const eventActionLog = "scenario:action-log"

var defaultEmitter struct {
	sync.RWMutex
	value ports.EventEmitter
}

func SetEmitter(emitter ports.EventEmitter) {
	defaultEmitter.Lock()
	defaultEmitter.value = emitter
	defaultEmitter.Unlock()
}

type Option func(data map[string]interface{})

func WithSource(source string) Option {
	return func(data map[string]interface{}) {
		if source != "" {
			data["source"] = source
		}
	}
}

func WithInstanceID(instanceID string) Option {
	return func(data map[string]interface{}) {
		if instanceID != "" {
			data["instanceId"] = instanceID
		}
	}
}

func WithNodeID(nodeID string) Option {
	return func(data map[string]interface{}) {
		if nodeID != "" {
			data["nodeId"] = nodeID
		}
	}
}

func WithCallID(callID string) Option {
	return func(data map[string]interface{}) {
		if callID != "" {
			data["callId"] = callID
		}
	}
}

func Emit(ctx context.Context, level, message string, opts ...Option) {
	if ctx == nil {
		return
	}

	data := map[string]interface{}{
		"nodeId":     "",
		"instanceId": "",
		"message":    message,
		"level":      normalizeLevel(level),
		"source":     "backend",
		"timestamp":  time.Now().UnixMilli(),
	}

	for _, opt := range opts {
		opt(data)
	}

	if emitter := ports.LogEmitter(ctx); emitter != nil {
		emitter.Emit(eventActionLog, data)
		return
	}
	defaultEmitter.RLock()
	emitter := defaultEmitter.value
	defaultEmitter.RUnlock()
	if emitter != nil {
		emitter.Emit(eventActionLog, data)
		return
	}
	if app := application.Get(); app != nil {
		app.Event.Emit(eventActionLog, data)
	}
}

func EmitInfo(ctx context.Context, message string, opts ...Option) {
	Emit(ctx, "info", message, opts...)
}

func EmitWarning(ctx context.Context, message string, opts ...Option) {
	Emit(ctx, "warning", message, opts...)
}

func EmitError(ctx context.Context, message string, opts ...Option) {
	Emit(ctx, "error", message, opts...)
}

func RuntimeInfo(ctx context.Context, message string, opts ...Option) {
	if ctx != nil {
		if app := application.Get(); app != nil && app.Logger != nil {
			app.Logger.Info(message)
		}
	}
	EmitInfo(ctx, message, opts...)
}

func RuntimeWarning(ctx context.Context, message string, opts ...Option) {
	if ctx != nil {
		if app := application.Get(); app != nil && app.Logger != nil {
			app.Logger.Warn(message)
		}
	}
	EmitWarning(ctx, message, opts...)
}

func RuntimeError(ctx context.Context, message string, err error, opts ...Option) {
	fullMessage := message
	if err != nil {
		fullMessage = fmt.Sprintf("%s: %v", message, err)
	}
	if ctx != nil {
		if app := application.Get(); app != nil && app.Logger != nil {
			app.Logger.Error(fullMessage)
		}
	}
	EmitError(ctx, fullMessage, opts...)
}

func NewSlogLogger(ctx context.Context, instanceID string) *slog.Logger {
	return slog.New(&eventLogHandler{
		ctx:        ctx,
		instanceID: instanceID,
		source:     "library",
		attrs:      nil,
		groups:     nil,
	})
}

type eventLogHandler struct {
	ctx        context.Context
	instanceID string
	source     string
	attrs      []slog.Attr
	groups     []string
}

func (h *eventLogHandler) Enabled(_ context.Context, _ slog.Level) bool {
	return h.ctx != nil
}

func (h *eventLogHandler) Handle(_ context.Context, record slog.Record) error {
	if h.ctx == nil {
		return nil
	}

	var parts []string

	for _, group := range h.groups {
		if group != "" {
			parts = append(parts, fmt.Sprintf("group=%s", group))
		}
	}

	for _, attr := range h.attrs {
		parts = append(parts, formatAttr(attr))
	}

	record.Attrs(func(attr slog.Attr) bool {
		parts = append(parts, formatAttr(attr))
		return true
	})

	message := record.Message
	if suffix := strings.Join(filterEmpty(parts), " "); suffix != "" {
		message = fmt.Sprintf("%s %s", message, suffix)
	}

	Emit(h.ctx, levelToString(record.Level), message, WithInstanceID(h.instanceID), WithSource(h.source))
	return nil
}

func (h *eventLogHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	nextAttrs := append([]slog.Attr{}, h.attrs...)
	nextAttrs = append(nextAttrs, attrs...)
	return &eventLogHandler{
		ctx:        h.ctx,
		instanceID: h.instanceID,
		source:     h.source,
		attrs:      nextAttrs,
		groups:     append([]string{}, h.groups...),
	}
}

func (h *eventLogHandler) WithGroup(name string) slog.Handler {
	nextGroups := append([]string{}, h.groups...)
	nextGroups = append(nextGroups, name)
	return &eventLogHandler{
		ctx:        h.ctx,
		instanceID: h.instanceID,
		source:     h.source,
		attrs:      append([]slog.Attr{}, h.attrs...),
		groups:     nextGroups,
	}
}

func formatAttr(attr slog.Attr) string {
	return strings.Join(flattenAttr("", attr), " ")
}

func filterEmpty(parts []string) []string {
	filtered := make([]string, 0, len(parts))
	for _, part := range parts {
		if strings.TrimSpace(part) != "" {
			filtered = append(filtered, part)
		}
	}
	return filtered
}

func levelToString(level slog.Level) string {
	switch {
	case level >= slog.LevelError:
		return "error"
	case level >= slog.LevelWarn:
		return "warning"
	case level < slog.LevelInfo:
		return "debug"
	default:
		return "info"
	}
}

func normalizeLevel(level string) string {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "warn", "warning":
		return "warning"
	case "err", "error":
		return "error"
	case "debug":
		return "debug"
	default:
		return "info"
	}
}

func flattenAttr(prefix string, attr slog.Attr) []string {
	attr.Value = attr.Value.Resolve()

	key := attr.Key
	if prefix != "" && key != "" {
		key = prefix + "." + key
	}

	switch attr.Value.Kind() {
	case slog.KindGroup:
		items := attr.Value.Group()
		parts := make([]string, 0, len(items))
		for _, item := range items {
			parts = append(parts, flattenAttr(key, item)...)
		}
		return parts
	default:
		if key == "" {
			return []string{fmt.Sprintf("%v", attr.Value.Any())}
		}
		return []string{fmt.Sprintf("%s=%v", key, attr.Value.Any())}
	}
}
