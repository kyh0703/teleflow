package ports

import "context"

type linkMarkersKey struct{}

func WithLinkMarkers(ctx context.Context) context.Context {
	return context.WithValue(ctx, linkMarkersKey{}, true)
}

func LinkMarkers(ctx context.Context) bool {
	enabled, _ := ctx.Value(linkMarkersKey{}).(bool)
	return enabled
}
