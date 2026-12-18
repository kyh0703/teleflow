package main

import "teleflow/internal/app/entitlement"

func (a *App) GetLicenseStatus() entitlement.Status {
	return entitlement.LicenseStatus(a.ctx)
}

func (a *App) ActivateTrial(code string) (entitlement.Status, error) {
	return entitlement.ActivateTrial(a.ctx, code)
}

func (a *App) InstallLicense(contents string) error {
	return entitlement.InstallLicense([]byte(contents))
}
