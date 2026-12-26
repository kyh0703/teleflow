package ports

import "context"

type RegisterApproval struct {
	WorkspaceID string `json:"workspaceId"`
	FlowSHA256  string `json:"flowSha256"`
	ProfileID   string `json:"profileId"`
	Revision    string `json:"revision"`
}

type registerApprovalKey struct{}

func WithRegisterApproval(ctx context.Context, approval *RegisterApproval) context.Context {
	return context.WithValue(ctx, registerApprovalKey{}, approval)
}

func RegisterApprovalFromContext(ctx context.Context) *RegisterApproval {
	approval, _ := ctx.Value(registerApprovalKey{}).(*RegisterApproval)
	return approval
}
