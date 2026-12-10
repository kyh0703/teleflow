package ports

import "context"

type transferChecksKey struct{}

func WithTransferChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, transferChecksKey{}, true)
}

func TransferChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(transferChecksKey{}).(bool)
	return enabled
}
