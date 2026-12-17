package ports

import (
	"context"
	"sync/atomic"
)

type SoakOptions struct {
	DelayMS     int
	JitterMS    int
	LossPercent int
	Dropped     atomic.Uint64
}

type soakMediaKey struct{}

func WithSoak(ctx context.Context, media *SoakOptions) context.Context {
	return context.WithValue(ctx, soakMediaKey{}, media)
}

func SoakFromContext(ctx context.Context) *SoakOptions {
	media, _ := ctx.Value(soakMediaKey{}).(*SoakOptions)
	return media
}
