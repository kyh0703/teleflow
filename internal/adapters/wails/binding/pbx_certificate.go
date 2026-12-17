package binding

import (
	"context"
	"errors"

	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/app/entitlement"
)

func (e *EngineBinding) CheckPbxCertificate(profile diago.PBXProbeProfile) (diago.PBXCertificateResult, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	ctx := e.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	if err := entitlement.CheckRun(ctx); err != nil {
		if errors.Is(err, entitlement.ErrProLicenseRequired) {
			return diago.PBXCertificateResult{Status: "license"}, nil
		}
		return diago.PBXCertificateResult{}, err
	}
	return diago.CheckPBXCertificate(ctx, profile), nil
}
