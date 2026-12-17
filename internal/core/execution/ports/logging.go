package ports

import "context"

type logSequencerKey struct{}
type logEmitterKey struct{}

func WithLogSequencer(ctx context.Context, next func() int64) context.Context {
	return context.WithValue(ctx, logSequencerKey{}, next)
}
func LogSequence(ctx context.Context) (int64, bool) {
	if ctx != nil {
		if next, ok := ctx.Value(logSequencerKey{}).(func() int64); ok {
			return next(), true
		}
	}
	return 0, false
}
func WithLogEmitter(ctx context.Context, emitter EventEmitter) context.Context {
	return context.WithValue(ctx, logEmitterKey{}, emitter)
}
func LogEmitter(ctx context.Context) EventEmitter {
	if ctx == nil {
		return nil
	}
	emitter, _ := ctx.Value(logEmitterKey{}).(EventEmitter)
	return emitter
}
