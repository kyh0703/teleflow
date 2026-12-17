package binding

import (
	"os"
	"runtime"
	"testing"

	"teleflow/internal/version"
)

func TestPreflightDeskLicenseRequired(t *testing.T) {
	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Cleanup(func() { version.LicensePublicKey, version.ReleaseDate = key, date })
	version.LicensePublicKey, version.ReleaseDate = "", "2026-01-01"
	var engine EngineBinding
	if got := engine.PreflightDesk(); got.Access != "license" {
		t.Fatalf("invalid build access = %q", got.Access)
	}
}

func TestPreflightDeskMeasuresRunnerHeadroom(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		t.Skip("requires the process descriptor directory")
	}
	var engine EngineBinding
	before := engine.PreflightDesk()
	if before.AvailableFD == nil || *before.AvailableFD >= before.LimitFD {
		t.Fatalf("expected the open descriptors to reduce capacity: %+v", before)
	}
	for range 8 {
		file, err := os.Open(os.DevNull)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { file.Close() })
	}
	after := engine.PreflightDesk()
	if after.AvailableFD == nil || after.LimitFD != before.LimitFD || *after.AvailableFD >= *before.AvailableFD {
		t.Fatalf("open files did not reduce measured headroom: before %d, after %+v", *before.AvailableFD, after)
	}
}
