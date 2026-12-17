package ports

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
)

type approvedFlowKey struct{}

var ErrScheduledFlowChanged = errors.New("scheduled scenario has changed; review before restarting")

func WithApprovedFlow(ctx context.Context, digest string) context.Context {
	return context.WithValue(ctx, approvedFlowKey{}, digest)
}
func CheckApprovedFlow(ctx context.Context, flow string) error {
	expected, scheduled := ctx.Value(approvedFlowKey{}).(string)
	if !scheduled {
		return nil
	}
	sum := sha256.Sum256([]byte(flow))
	if hex.EncodeToString(sum[:]) != expected {
		return ErrScheduledFlowChanged
	}
	return nil
}
