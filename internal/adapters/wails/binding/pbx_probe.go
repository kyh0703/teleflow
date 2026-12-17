package binding

import (
	"context"
	"errors"

	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/app/entitlement"
)

func (e *EngineBinding) CheckPbxConnection(profile diago.PBXProbeProfile) (diago.PBXProbeResult, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	ctx := e.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	if err := entitlement.CheckRun(ctx); err != nil {
		if errors.Is(err, entitlement.ErrProLicenseRequired) {
			return diago.PBXProbeResult{Status: "license"}, nil
		}
		return diago.PBXProbeResult{}, err
	}
	return diago.ProbePBX(ctx, profile), nil
}
