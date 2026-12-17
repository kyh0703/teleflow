package main

import (
	"archive/zip"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func readZip(t *testing.T, path string) map[string]string {
	t.Helper()
	reader, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	entries := map[string]string{}
	for _, file := range reader.File {
		switch file.Mode() & os.ModeType {
		case os.ModeSymlink:
			stream, err := file.Open()
			if err != nil {
				t.Fatal(err)
			}
			target, err := io.ReadAll(stream)
			stream.Close()
			if err != nil {
				t.Fatal(err)
			}
			entries[file.Name] = "symlink:" + string(target)
		case 0:
			stream, err := file.Open()
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(stream)
			stream.Close()
			if err != nil {
				t.Fatal(err)
			}
			entries[file.Name] = string(body)
		}
	}
	return entries
}

func TestBundleDirectoryKeepsSingleTopLevelAppAndSymlinks(t *testing.T) {
	dir := t.TempDir()
	app := filepath.Join(dir, "TeleFlow.app")
	if err := os.MkdirAll(filepath.Join(app, "Contents", "MacOS"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(app, "Contents", "MacOS", "TeleFlow"), []byte("binary"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(app, "Contents", "Info.plist"), []byte("plist"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("MacOS/TeleFlow", filepath.Join(app, "Contents", "current")); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "TeleFlow-0.2.0-darwin-arm64-update.zip")
	if err := bundle(out, app, "TeleFlow.app"); err != nil {
		t.Fatal(err)
	}
	entries := readZip(t, out)
	want := map[string]string{
		"TeleFlow.app/Contents/MacOS/TeleFlow": "binary",
		"TeleFlow.app/Contents/Info.plist":     "plist",
		"TeleFlow.app/Contents/current":        "symlink:MacOS/TeleFlow",
	}
	if len(entries) != len(want) {
		t.Fatalf("entries = %#v", entries)
	}
	for name, body := range want {
		if entries[name] != body {
			t.Fatalf("%s = %q, want %q", name, entries[name], body)
		}
	}
	for name := range entries {
		top, _, err := splitTop(name)
		if err != nil || top != "TeleFlow.app" {
			t.Fatalf("unexpected top-level entry %q", name)
		}
	}
}

func TestBundleFileUsesExactSingleEntryName(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "TeleFlow")
	if err := os.WriteFile(binary, []byte("exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "TeleFlow-0.2.0-linux-amd64-update.zip")
	if err := bundle(out, binary, "TeleFlow"); err != nil {
		t.Fatal(err)
	}
	entries := readZip(t, out)
	if len(entries) != 1 || entries["TeleFlow"] != "exe" {
		t.Fatalf("entries = %#v", entries)
	}
	reader, err := zip.OpenReader(out)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	if reader.File[0].Mode().Perm()&0o111 == 0 {
		t.Fatalf("executable bit lost: %v", reader.File[0].Mode())
	}
}

func TestBundleRejectsMissingEntryName(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "bin")
	if err := os.WriteFile(binary, []byte("exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := bundle(filepath.Join(dir, "out.zip"), binary, "../escape"); err == nil {
		t.Fatal("accepted escaping entry name")
	}
}
