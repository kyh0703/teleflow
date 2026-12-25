//go:build server

package keyring

import (
	"errors"
	"testing"

	"teleflow/internal/app/registerprofile"
)

func TestRegisterProfileServerVaultNeedsScope(t *testing.T) {
	for _, scope := range []string{"", "not-a-uuid", "00000000-0000-0000-0000-000000000000"} {
		t.Setenv("TELEFLOW_REGISTER_VAULT_SCOPE", scope)
		if _, err := NewRegisterVault().ListUsers("workspace"); !errors.Is(err, registerprofile.ErrUnavailable) {
			t.Fatalf("server vault with scope %q was available: %v", scope, err)
		}
		keys := NewRegisterKeyStore()
		if _, err := keys.Key("workspace", true); !errors.Is(err, registerprofile.ErrUnavailable) {
			t.Fatalf("server key store with scope %q was available: %v", scope, err)
		}
		if got, err := keys.Scope(); !errors.Is(err, registerprofile.ErrUnavailable) || got != "" {
			t.Fatalf("server key store with scope %q reported %q: %v", scope, got, err)
		}
	}
}

func TestRegisterOverlayServerScopeComesFromEnvironment(t *testing.T) {
	t.Setenv("TELEFLOW_REGISTER_VAULT_SCOPE", " 4F3E2D1C-0B9A-4876-8E5D-4C3B2A190817 ")
	scope, err := NewRegisterKeyStore().Scope()
	if err != nil || scope != "server.4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817" {
		t.Fatalf("server scope = %q, %v", scope, err)
	}
	service, err := registerService(scope, "workspace-a")
	if err != nil || service != "com.overthinker.teleflow.register.server.4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817.workspace-a" {
		t.Fatalf("server service = %q, %v", service, err)
	}
}
