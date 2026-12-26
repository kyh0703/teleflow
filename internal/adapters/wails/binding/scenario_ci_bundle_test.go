package binding

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/core/scenario/domain"
)

func TestSaveCIBundlePreservesExistingFilesAndWritesReplayableArtifact(t *testing.T) {
	const gate = "asr>=100"
	rules := []string{"INVITE=200"}
	scenario := domain.Scenario{
		ID: "test-call", Name: "Independent SIP test",
		FlowData: `{"nodes":[{"id":"ua","type":"sipInstance","data":{"dn":"1100","pbxHost":"127.0.0.1","registerAuth":true,"authId":"saved-fixture-user","authPassword":"saved-fixture-password"}}],"edges":[]}`,
	}
	bundle, err := cibundle.Export(scenario, rules, gate)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "sip-test.json")
	if err := writeScenarioCIBundle(path, bundle); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := cibundle.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(loaded.Expectations, rules) || loaded.Gate != gate || bytes.Contains(data, []byte("saved-fixture-user")) || bytes.Contains(data, []byte("saved-fixture-password")) {
		t.Fatal("export omitted the test rules or leaked a saved password")
	}
	other, err := cibundle.Export(scenario, []string{"INVITE=486"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := writeScenarioCIBundle(path, other); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("existing export was not rejected: %v", err)
	}
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(after, data) {
		t.Fatal("second export changed the first artifact")
	}
}
