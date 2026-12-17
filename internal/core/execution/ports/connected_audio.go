package ports

import "context"

const MinConnectedAudioPackets = 3

type ConnectedAudioSample struct {
	G711             bool
	AudioPackets     int
	NonSilentPackets int
}

type connectedAudioChecksKey struct{}

func WithConnectedAudioChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, connectedAudioChecksKey{}, true)
}

func ConnectedAudioChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(connectedAudioChecksKey{}).(bool)
	return enabled
}
