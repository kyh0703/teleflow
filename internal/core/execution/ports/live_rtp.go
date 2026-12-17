package ports

import "context"

type liveRTPKey struct{}

func WithLiveRTP(ctx context.Context) context.Context {
	return context.WithValue(ctx, liveRTPKey{}, true)
}

func LiveRTP(ctx context.Context) bool {
	enabled, _ := ctx.Value(liveRTPKey{}).(bool)
	return enabled
}
