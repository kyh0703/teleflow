package ports

import "context"

type localOnlyKey struct{}

func WithLocalOnly(ctx context.Context) context.Context {
	return context.WithValue(ctx, localOnlyKey{}, true)
}

func LocalOnly(ctx context.Context) bool {
	localOnly, _ := ctx.Value(localOnlyKey{}).(bool)
	return localOnly
}
