package config

import (
	"errors"
	"io"
	"os"
	"strings"

	"github.com/google/uuid"
)

const pbxProfilesFile = "pbx-profiles.json"
const maxPBXProfilesBytes = 1 << 20

func GetPBXProfiles(workspaceID string) (string, error) {
	workspaceMu.Lock()
	defer workspaceMu.Unlock()
	root, err := openPBXWorkspace(workspaceID)
	if err != nil {
		return "", err
	}
	defer root.Close()
	return readPBXProfiles(root)
}

func SavePBXProfiles(workspaceID, previous, profiles string) (string, error) {
	if err := validatePBXProfiles(profiles); err != nil {
		return "", err
	}
	workspaceMu.Lock()
	defer workspaceMu.Unlock()
	root, err := openPBXWorkspace(workspaceID)
	if err != nil {
		return "", err
	}
	defer root.Close()
	current, err := readPBXProfiles(root)
	if err != nil {
		return "", err
	}
	if current != previous {
		return "", errors.New("PBX profiles changed; reload before saving")
	}
	tmp := ".pbx-profiles-" + uuid.NewString()
	file, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	if _, err = file.WriteString(profiles); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = root.Rename(tmp, pbxProfilesFile)
	}
	if err != nil {
		root.Remove(tmp)
		return "", err
	}
	return profiles, nil
}

func openPBXWorkspace(workspaceID string) (*os.Root, error) {
	if desktopWorkspace == nil || desktopWorkspace.active.ID != workspaceID {
		return nil, errors.New("workspace is not active")
	}
	dir, err := workspaceDirectory(desktopWorkspace.root, workspaceID)
	if err != nil {
		return nil, err
	}
	return os.OpenRoot(dir)
}

func readPBXProfiles(root *os.Root) (string, error) {
	info, err := root.Lstat(pbxProfilesFile)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Size() > maxPBXProfilesBytes {
		return "", errors.New("invalid PBX profiles file")
	}
	file, err := root.Open(pbxProfilesFile)
	if err != nil {
		return "", err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !os.SameFile(info, opened) {
		return "", errors.New("PBX profiles changed while opening")
	}
	var data strings.Builder
	data.Grow(int(info.Size()))
	if _, err := io.Copy(&data, io.LimitReader(file, maxPBXProfilesBytes+1)); err != nil {
		return "", err
	}
	profiles := data.String()
	if err := validatePBXProfiles(profiles); err != nil {
		return "", err
	}
	return profiles, nil
}
