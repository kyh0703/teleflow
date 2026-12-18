package entitlement

import (
	"context"
	"errors"
	"os"

	"teleflow/internal/core/license"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/version"
)

var ErrProLicenseRequired = errors.New("a valid TeleFlow Pro license for this release is required; install license.tfl in the TeleFlow user config directory or set TELEFLOW_LICENSE_FILE")

type Status struct {
	State     string `json:"state"`
	ExpiresAt string `json:"expiresAt"`
	PortalURL string `json:"portalUrl"`
}

type authorizedRunKey struct{}

func AuthorizeProRun(ctx context.Context) (context.Context, error) {
	switch LicenseStatus(ctx).State {
	case "pro":
		return context.WithValue(ctx, authorizedRunKey{}, true), nil
	case "development", "trial":
		return ctx, nil
	default:
		return nil, ErrProLicenseRequired
	}
}

func CheckRun(ctx context.Context) error {
	if ports.LocalOnly(ctx) || ctx.Value(authorizedRunKey{}) == true {
		return nil
	}
	switch LicenseStatus(ctx).State {
	case "development", "pro", "trial":
		return nil
	default:
		return ErrProLicenseRequired
	}
}

func LicenseStatus(ctx context.Context) Status {
	status, token := localCredentials()
	if token != "" {
		status, _ = requestTrial(ctx, status.PortalURL, token, false)
	}
	return status
}

func PreflightRun() string {
	status, token := localCredentials()
	if status.State == "development" || status.State == "pro" {
		return "allowed"
	}
	if validTrialSecret(token) {
		return "unverified"
	}
	return "license"
}

func localCredentials() (Status, string) {
	status := localStatus()
	if status.State == "pro" || status.PortalURL == "" {
		return status, ""
	}
	if token := os.Getenv("TELEFLOW_TRIAL_TOKEN"); token != "" {
		return status, token
	}
	raw, err := readCredential("", "trial.token", trialSecretLength)
	if errors.Is(err, os.ErrNotExist) {
		return status, ""
	}
	if err != nil || len(raw) == 0 {
		status.State = "invalid"
		return status, ""
	}
	return status, string(raw)
}

func localStatus() Status {
	if version.LicensePublicKey == "" && version.ReleaseDate == "" && version.LicenseMode == "" && version.LicenseServerURL == "" {
		return Status{State: "development"}
	}
	if version.LicensePublicKey == "" || version.ReleaseDate == "" || version.LicenseMode != "" && version.LicenseMode != "sandbox" {
		return Status{State: "invalid"}
	}
	status := Status{State: "free"}
	if version.LicenseMode == "" {
		status.PortalURL = trialOrigin(version.LicenseServerURL)
	}
	raw, err := readCredential(os.Getenv("TELEFLOW_LICENSE_FILE"), "license.tfl", license.MaxFileSize)
	if err == nil && verifyLicense(raw) == nil {
		status.State = "pro"
		return status
	}
	if license.ValidateBuildMetadata(version.LicensePublicKey, version.ReleaseDate) != nil {
		return Status{State: "invalid"}
	}
	if !errors.Is(err, os.ErrNotExist) {
		status.State = "invalid"
	}
	return status
}
