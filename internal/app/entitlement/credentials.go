package entitlement

import (
	"errors"
	"io"
	"os"
	"path/filepath"

	"teleflow/internal/core/license"
	"teleflow/internal/version"
)

func InstallLicense(raw []byte) error {
	if os.Getenv("TELEFLOW_LICENSE_FILE") != "" {
		return errors.New("cannot install a license while TELEFLOW_LICENSE_FILE is set")
	}
	if err := verifyLicense(raw); err != nil {
		return err
	}
	return writeCredential("license.tfl", raw)
}

func verifyLicense(raw []byte) error {
	switch version.LicenseMode {
	case "":
		return license.Verify(raw, version.LicensePublicKey, version.ReleaseDate)
	case "sandbox":
		return license.VerifySandbox(raw, version.LicensePublicKey, version.ReleaseDate)
	default:
		return ErrProLicenseRequired
	}
}

func credentialPath(name string) (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "teleflow", name), nil
}

func readCredential(path, name string, limit int64) ([]byte, error) {
	if path == "" {
		var err error
		path, err = credentialPath(name)
		if err != nil {
			return nil, err
		}
	}
	stat := os.Stat
	if name == "trial.token" {
		stat = os.Lstat
	}
	info, err := stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return nil, errors.New("invalid credential file")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(raw)) > limit {
		return nil, errors.New("credential file too large")
	}
	return raw, nil
}

func writeCredential(name string, raw []byte) error {
	path, err := credentialPath(name)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, "."+name+"-*")
	if err != nil {
		return err
	}
	_, err = file.Write(raw)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(file.Name(), path)
	}
	if err != nil {
		os.Remove(file.Name())
	}
	return err
}
