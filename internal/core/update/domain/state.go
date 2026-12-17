package domain

import "time"

type State struct {
	AppVersion      string    `json:"appVersion"`
	AutoUpdate      bool      `json:"autoUpdate"`
	CheckedAt       time.Time `json:"checkedAt,omitempty"`
	Status          Status    `json:"status"`
	RemoteVersion   string    `json:"remoteVersion,omitempty"`
	UpdateAvailable bool      `json:"updateAvailable"`
	PlatformKey     string    `json:"platformKey"`
	Size            int64     `json:"size,omitempty"`
	ReleaseNotes    string    `json:"releaseNotes,omitempty"`
	Error           string    `json:"error,omitempty"`
}
