package ports

import "context"

type resumeAudioChecksKey struct{}

func WithResumeAudioChecks(ctx context.Context) context.Context {
	return context.WithValue(ctx, resumeAudioChecksKey{}, true)
}

func ResumeAudioChecks(ctx context.Context) bool {
	enabled, _ := ctx.Value(resumeAudioChecksKey{}).(bool)
	return enabled
}
