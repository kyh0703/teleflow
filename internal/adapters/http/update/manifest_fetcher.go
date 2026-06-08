package update

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"teleflow/internal/core/update/domain"
	"teleflow/internal/core/update/ports"
)

type ManifestFetcher struct {
	client *http.Client
}

type manifestDTO struct {
	Version      string                         `json:"version"`
	ReleaseDate  string                         `json:"release_date"`
	ReleaseNotes string                         `json:"release_notes"`
	Platforms    map[string]manifestPlatformDTO `json:"platforms"`
	Minimum      string                         `json:"minimum_version"`
	Mandatory    bool                           `json:"mandatory"`
}

type manifestPlatformDTO struct {
	URL      string `json:"url"`
	Size     int64  `json:"size"`
	Checksum string `json:"checksum"`
}

func NewManifestFetcher(client *http.Client) *ManifestFetcher {
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	return &ManifestFetcher{client: client}
}

func (f *ManifestFetcher) FetchManifest(ctx context.Context, manifestURL string) (*ports.ManifestFetchResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, manifestURL, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to create update manifest request: %w", err)
	}

	res, err := f.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()

	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("manifest request failed with status %d", res.StatusCode)
	}

	rawManifest, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read manifest response: %w", err)
	}

	var parsed manifestDTO
	if err := json.Unmarshal(rawManifest, &parsed); err != nil {
		return nil, fmt.Errorf("failed to parse manifest: %v", err)
	}

	return &ports.ManifestFetchResult{
		Manifest:    parsed.toDomain(),
		RawManifest: rawManifest,
	}, nil
}

func (m manifestDTO) toDomain() domain.Manifest {
	platforms := make(map[string]domain.PlatformAsset, len(m.Platforms))
	for key, platform := range m.Platforms {
		platforms[key] = domain.PlatformAsset{
			URL:      platform.URL,
			Size:     platform.Size,
			Checksum: platform.Checksum,
		}
	}

	return domain.Manifest{
		Version:      m.Version,
		ReleaseDate:  m.ReleaseDate,
		ReleaseNotes: m.ReleaseNotes,
		Platforms:    platforms,
		Minimum:      m.Minimum,
		Mandatory:    m.Mandatory,
	}
}
