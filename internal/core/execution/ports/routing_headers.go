package ports

import "context"

type RoutingHeaderValue struct {
	Values    []string `json:"values,omitempty"`
	Malformed bool     `json:"malformed,omitempty"`
}

type routingHeaderChecksKey struct{}

func WithRoutingHeaderChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, routingHeaderChecksKey{}, true)
}

func RoutingHeaderChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(routingHeaderChecksKey{}).(bool)
	return enabled
}
