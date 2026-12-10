package ports

import "context"

type sessionTimerChecksKey struct{}

func WithSessionTimerChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, sessionTimerChecksKey{}, true)
}

func SessionTimerChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(sessionTimerChecksKey{}).(bool)
	return enabled
}
