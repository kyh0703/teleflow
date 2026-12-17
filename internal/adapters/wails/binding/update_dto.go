package binding

import (
	"time"

	"teleflow/internal/core/update/domain"
)

type UpdateStateDTO struct {
	AppVersion      string    `json:"appVersion"`
	AutoUpdate      bool      `json:"autoUpdate"`
	CheckedAt       time.Time `json:"checkedAt,omitempty"`
	Status          string    `json:"status"`
	RemoteVersion   string    `json:"remoteVersion,omitempty"`
	UpdateAvailable bool      `json:"updateAvailable"`
	PlatformKey     string    `json:"platformKey"`
	Size            int64     `json:"size,omitempty"`
	ReleaseNotes    string    `json:"releaseNotes,omitempty"`
	Error           string    `json:"error,omitempty"`
}

func newUpdateStateDTO(source *domain.State) *UpdateStateDTO {
	if source == nil {
		return nil
	}

	return &UpdateStateDTO{
		AppVersion:      source.AppVersion,
		AutoUpdate:      source.AutoUpdate,
		CheckedAt:       source.CheckedAt,
		Status:          string(source.Status),
		RemoteVersion:   source.RemoteVersion,
		UpdateAvailable: source.UpdateAvailable,
		PlatformKey:     source.PlatformKey,
		Size:            source.Size,
		ReleaseNotes:    source.ReleaseNotes,
		Error:           source.Error,
	}
}
