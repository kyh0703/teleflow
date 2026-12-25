//go:build !server

package keyring

import "testing"

func TestRegisterOverlayDesktopScopeIgnoresServerEnvironment(t *testing.T) {
	t.Setenv("TELEFLOW_REGISTER_VAULT_SCOPE", "4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817")
	scope, err := NewRegisterKeyStore().Scope()
	if err != nil || scope != "desktop" {
		t.Fatalf("desktop scope = %q, %v", scope, err)
	}
	service, err := registerService(scope, "workspace-a")
	if err != nil || service != "com.overthinker.teleflow.register.desktop.workspace-a" {
		t.Fatalf("desktop service = %q, %v", service, err)
	}
}
