package main

import (
	"archive/zip"
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBundleIncludesBinariesAndTheirModifiedDiagoSource(t *testing.T) {
	dir := t.TempDir()
	desktop, cli := filepath.Join(dir, "TeleFlow.exe"), filepath.Join(dir, "teleflow.exe")
	if err := os.Mkdir(filepath.Join(dir, "cli"), 0700); err != nil {
		t.Fatal(err)
	}
	cli = filepath.Join(dir, "cli", filepath.Base(cli))
	source := filepath.Join(dir, "diago")
	if err := os.MkdirAll(filepath.Join(source, "media"), 0700); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		desktop: "desktop binary", cli: "cli binary",
		filepath.Join(source, "LICENSE.txt"):          "Mozilla Public License Version 2.0",
		filepath.Join(source, "go.mod"):               "module github.com/emiago/diago",
		filepath.Join(source, "media", "modified.go"): "modified source used by this release",
	}
	for name, body := range files {
		if err := os.WriteFile(name, []byte(body), 0755); err != nil {
			t.Fatal(err)
		}
	}
	var archive bytes.Buffer
	if err := bundle(&archive, desktop, cli, source); err != nil {
		t.Fatal(err)
	}
	reader, err := zip.NewReader(bytes.NewReader(archive.Bytes()), int64(archive.Len()))
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"desktop/TeleFlow.exe": files[desktop], "cli/teleflow.exe": files[cli],
		"source/diago/LICENSE.txt":       files[filepath.Join(source, "LICENSE.txt")],
		"source/diago/go.mod":            files[filepath.Join(source, "go.mod")],
		"source/diago/media/modified.go": files[filepath.Join(source, "media", "modified.go")],
	}
	var notice string
	var guide string
	for _, f := range reader.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		content, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		if f.Name == "THIRD-PARTY-NOTICES.txt" {
			notice = string(content)
			continue
		}
		if f.Name == "SIP-TEST-QUICKSTART.md" {
			guide = string(content)
			continue
		}
		if expected, ok := want[f.Name]; !ok || string(content) != expected {
			t.Errorf("unexpected entry %s: %q", f.Name, content)
		}
		delete(want, f.Name)
	}
	if len(want) != 0 {
		t.Errorf("entries missing from release: %v", want)
	}
	if !strings.Contains(notice, "Mozilla Public License 2.0") || !strings.Contains(notice, "source/diago/LICENSE.txt") || !strings.Contains(notice, "source/diago/") {
		t.Errorf("notice does not tell the recipient where to get the corresponding source and license: %q", notice)
	}
	if !strings.Contains(guide, "teleflow check --output-dir") || !strings.Contains(guide, "JUnit") {
		t.Fatal("the release must give evaluators the offline SIP check command and CI report instructions")
	}
}

func TestWriteBundleDoesNotReplaceArchiveWhenLicenseIsMissing(t *testing.T) {
	dir := t.TempDir()
	output := filepath.Join(dir, "release.zip")
	binary := filepath.Join(dir, "teleflow")
	for _, name := range []string{output, binary} {
		if err := os.WriteFile(name, []byte("existing artifact"), 0755); err != nil {
			t.Fatal(err)
		}
	}
	if err := writeBundle(output, binary, binary, dir); err == nil || !strings.Contains(err.Error(), "LICENSE.txt") {
		t.Fatalf("missing license should block packaging: %v", err)
	}
	contents, err := os.ReadFile(output)
	if err != nil || string(contents) != "existing artifact" {
		t.Fatalf("previous archive was lost: %q, %v", contents, err)
	}
}
