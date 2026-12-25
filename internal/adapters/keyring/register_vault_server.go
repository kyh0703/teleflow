//go:build server

package keyring

import (
	"os"
	"strings"

	"github.com/google/uuid"
)

func registerScope() string {
	id, err := uuid.Parse(strings.TrimSpace(os.Getenv("TELEFLOW_REGISTER_VAULT_SCOPE")))
	if err != nil || id == uuid.Nil {
		return ""
	}
	return "server." + id.String()
}
