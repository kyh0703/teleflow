package binding

import (
	"time"

	"teleflow/internal/core/update/domain"
)

type UpdateStateDTO struct {
	AppVersion      string    `json:"appVersion"`
	ManifestURL     string    `json:"manifestUrl"`
	CheckedAt       time.Time `json:"checkedAt,omitempty"`
	Status          string    `json:"status"`
	RemoteVersion   string    `json:"remoteVersion,omitempty"`
	UpdateAvailable bool      `json:"updateAvailable"`
	PlatformKey     string    `json:"platformKey"`
	DownloadURL     string    `json:"downloadUrl,omitempty"`
	Size            int64     `json:"size,omitempty"`
	Checksum        string    `json:"checksum,omitempty"`
	Mandatory       bool      `json:"mandatory"`
	ReleaseNotes    string    `json:"releaseNotes,omitempty"`
	Error           string    `json:"error,omitempty"`
}

func newUpdateStateDTO(source *domain.State) *UpdateStateDTO {
	if source == nil {
		return nil
	}

	return &UpdateStateDTO{
		AppVersion:      source.AppVersion,
		ManifestURL:     source.ManifestURL,
		CheckedAt:       source.CheckedAt,
		Status:          string(source.Status),
		RemoteVersion:   source.RemoteVersion,
		UpdateAvailable: source.UpdateAvailable,
		PlatformKey:     source.PlatformKey,
		DownloadURL:     source.DownloadURL,
		Size:            source.Size,
		Checksum:        source.Checksum,
		Mandatory:       source.Mandatory,
		ReleaseNotes:    source.ReleaseNotes,
		Error:           source.Error,
	}
}
