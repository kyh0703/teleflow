package binding

import (
	"errors"
	"testing"

	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/app/registerprofile"
	"teleflow/internal/core/execution/ports"
)

func TestRegisterProfileApprovalRejectedBeforeCISuiteDialog(t *testing.T) {
	binding := &ScenarioBinding{}
	_, err := binding.SaveScenarioCISuite([]testsuite.Item{{
		ScenarioID: "saved",
		RegisterApproval: &ports.RegisterApproval{
			WorkspaceID: "workspace",
			FlowSHA256:  "digest",
			ProfileID:   "profile",
			Revision:    "revision",
		},
	}})
	if !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("CI suite accepted runtime approval: %v", err)
	}
}
