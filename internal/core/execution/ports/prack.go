package ports

import "context"

type prackChecksKey struct{}

func WithPRACKChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, prackChecksKey{}, true)
}

func PRACKChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(prackChecksKey{}).(bool)
	return enabled
}
