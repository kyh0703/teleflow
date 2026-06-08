package domain

type Manifest struct {
	Version      string
	ReleaseDate  string
	ReleaseNotes string
	Platforms    map[string]PlatformAsset
	Minimum      string
	Mandatory    bool
}

type PlatformAsset struct {
	URL      string
	Size     int64
	Checksum string
}
