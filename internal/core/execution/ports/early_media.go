package ports

import "context"

const EventEarlyMedia = "scenario:early-media"

type earlyMediaChecksKey struct{}

func WithEarlyMediaChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, earlyMediaChecksKey{}, true)
}

func EarlyMediaChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(earlyMediaChecksKey{}).(bool)
	return enabled
}
