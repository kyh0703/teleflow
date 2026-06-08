package ports

import (
	"context"

	"teleflow/internal/core/update/domain"
)

type ManifestFetchResult struct {
	Manifest    domain.Manifest
	RawManifest []byte
}

type ManifestFetcher interface {
	FetchManifest(ctx context.Context, manifestURL string) (*ManifestFetchResult, error)
}
