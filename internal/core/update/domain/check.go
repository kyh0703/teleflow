package domain

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

func NewCheckedState(appVersion, manifestURL, platformKey string, checkedAt time.Time, manifest Manifest) State {
	asset := manifest.Platforms[platformKey]
	updateAvailable := CompareVersions(manifest.Version, appVersion) > 0
	state := State{
		AppVersion:      appVersion,
		ManifestURL:     manifestURL,
		CheckedAt:       checkedAt,
		Status:          StatusCurrent,
		RemoteVersion:   manifest.Version,
		UpdateAvailable: updateAvailable,
		PlatformKey:     platformKey,
		DownloadURL:     asset.URL,
		Size:            asset.Size,
		Checksum:        asset.Checksum,
		Mandatory:       manifest.Mandatory,
		ReleaseNotes:    manifest.ReleaseNotes,
	}
	if updateAvailable {
		state.Status = StatusAvailable
	}
	if manifest.Version == "" {
		state.Status = StatusError
		state.Error = "manifest version is empty"
	}
	if updateAvailable && asset.URL == "" {
		state.Status = StatusError
		state.Error = fmt.Sprintf("manifest has no asset for platform %s", platformKey)
	}

	return state
}

func CompareVersions(left, right string) int {
	leftCore, leftPre := splitVersion(left)
	rightCore, rightPre := splitVersion(right)
	for i := 0; i < 3; i++ {
		if leftCore[i] > rightCore[i] {
			return 1
		}
		if leftCore[i] < rightCore[i] {
			return -1
		}
	}
	if leftPre == rightPre {
		return 0
	}
	if leftPre == "" {
		return 1
	}
	if rightPre == "" {
		return -1
	}
	return strings.Compare(leftPre, rightPre)
}

func splitVersion(value string) ([3]int, string) {
	var parts [3]int
	trimmed := strings.TrimPrefix(strings.TrimSpace(value), "v")
	core, prerelease, _ := strings.Cut(trimmed, "-")
	for i, item := range strings.Split(core, ".") {
		if i >= len(parts) {
			break
		}
		parsed, _ := strconv.Atoi(item)
		parts[i] = parsed
	}
	return parts, prerelease
}
