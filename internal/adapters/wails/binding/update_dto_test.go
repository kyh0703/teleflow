package binding

import (
	"reflect"
	"testing"
	"time"

	"teleflow/internal/core/update/domain"
)

func TestUpdateBindingMethodsReturnBindingDTO(t *testing.T) {
	bindingType := reflect.TypeOf(&UpdateBinding{})
	for _, methodName := range []string{"GetUpdateStatus", "CheckForUpdates", "DownloadUpdate", "SetAutoUpdate"} {
		method, ok := bindingType.MethodByName(methodName)
		if !ok {
			t.Fatalf("missing method %s", methodName)
		}
		if method.Type.NumOut() != 2 {
			t.Fatalf("%s returns %d values, want 2", methodName, method.Type.NumOut())
		}

		resultType := method.Type.Out(0)
		if resultType.Kind() != reflect.Ptr {
			t.Fatalf("%s first return type = %s, want pointer", methodName, resultType)
		}
		if resultType.Elem().PkgPath() != "teleflow/internal/adapters/wails/binding" || resultType.Elem().Name() != "UpdateStateDTO" {
			t.Fatalf("%s first return type = %s, want *binding.UpdateStateDTO", methodName, resultType)
		}
	}
	restart, ok := bindingType.MethodByName("RestartToUpdate")
	if !ok || restart.Type.NumOut() != 1 || restart.Type.Out(0).String() != "error" {
		t.Fatalf("RestartToUpdate signature = %v, want one error", restart)
	}
	if _, ok := bindingType.MethodByName("SaveManifestURL"); ok {
		t.Fatal("SaveManifestURL should be removed")
	}
}

func TestNewUpdateStateDTOMapsDomainState(t *testing.T) {
	checkedAt := time.Date(2026, 6, 9, 12, 30, 0, 0, time.UTC)
	dto := newUpdateStateDTO(&domain.State{
		AppVersion:      "1.0.0",
		AutoUpdate:      true,
		CheckedAt:       checkedAt,
		Status:          domain.StatusAvailable,
		RemoteVersion:   "1.1.0",
		UpdateAvailable: true,
		PlatformKey:     "linux-amd64",
		Size:            42,
		ReleaseNotes:    "notes",
		Error:           "none",
	})

	if dto == nil {
		t.Fatal("expected DTO")
	}
	if dto.Status != string(domain.StatusAvailable) {
		t.Fatalf("status = %q, want %q", dto.Status, domain.StatusAvailable)
	}
	if dto.CheckedAt != checkedAt {
		t.Fatalf("checkedAt = %v, want %v", dto.CheckedAt, checkedAt)
	}
	if dto.AppVersion != "1.0.0" || !dto.AutoUpdate || dto.RemoteVersion != "1.1.0" {
		t.Fatalf("unexpected DTO fields: %#v", dto)
	}
	if !dto.UpdateAvailable || dto.PlatformKey != "linux-amd64" || dto.Size != 42 {
		t.Fatalf("unexpected update asset fields: %#v", dto)
	}
	if dto.ReleaseNotes != "notes" || dto.Error != "none" {
		t.Fatalf("unexpected metadata fields: %#v", dto)
	}
}

func TestNewUpdateStateDTONil(t *testing.T) {
	if dto := newUpdateStateDTO(nil); dto != nil {
		t.Fatalf("newUpdateStateDTO(nil) = %#v, want nil", dto)
	}
}
