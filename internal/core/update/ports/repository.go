package ports

import "teleflow/internal/core/update/domain"

type Repository interface {
	ManifestURL() (string, error)
	SaveManifestURL(manifestURL string) error
	ResetState(appVersion, platformKey string) error
	State(appVersion, platformKey string) (*domain.State, error)
	SaveState(state domain.State, rawManifest []byte) error
}
