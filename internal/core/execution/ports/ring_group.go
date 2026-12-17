package ports

import "context"

type ringGroupChecksKey struct{}

func WithRingGroupChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, ringGroupChecksKey{}, true)
}

func RingGroupChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(ringGroupChecksKey{}).(bool)
	return enabled
}
