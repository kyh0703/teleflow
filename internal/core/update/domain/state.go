package domain

import "time"

type State struct {
	AppVersion      string    `json:"appVersion"`
	ManifestURL     string    `json:"manifestUrl"`
	CheckedAt       time.Time `json:"checkedAt,omitempty"`
	Status          Status    `json:"status"`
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
