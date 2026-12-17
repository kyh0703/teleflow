package ports

import (
	"context"
	"teleflow/internal/core/execution/domain"
)

type phoneSession struct {
	lines     map[string]domain.SipInstanceConfig
	recording map[string]bool
}
type phoneKey struct{}

func WithPhoneLines(ctx context.Context, lines map[string]domain.SipInstanceConfig, recording map[string]bool) context.Context {
	return context.WithValue(ctx, phoneKey{}, phoneSession{lines, recording})
}
func PhoneLines(ctx context.Context) map[string]domain.SipInstanceConfig {
	session, _ := ctx.Value(phoneKey{}).(phoneSession)
	return session.lines
}
func PhoneRecording(ctx context.Context, instanceID string) bool {
	session, _ := ctx.Value(phoneKey{}).(phoneSession)
	return session.recording[instanceID]
}
