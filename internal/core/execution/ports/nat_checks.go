package ports

import "context"

type NATRegisterTrace struct {
	Contact     string
	SentBy      string
	LocalSocket string
	Mapped      string
	Removing    bool
}

type NATMediaTrace struct {
	ExpectedSource    string
	UnexpectedSource  string
	UnexpectedPackets int
}

type natChecksKey struct{}

func WithNATChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, natChecksKey{}, true)
}

func NATChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(natChecksKey{}).(bool)
	return enabled
}
