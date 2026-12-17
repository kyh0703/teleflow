package main

import (
	"archive/zip"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

//go:embed THIRD-PARTY-NOTICES.txt SIP-TEST-QUICKSTART.md
var releaseDocs embed.FS

func main() {
	if len(os.Args) != 5 {
		fmt.Fprintln(os.Stderr, "usage: releasebundle <output.zip> <desktop-binary> <cli-binary> <diago-source-dir>")
		os.Exit(2)
	}
	if err := writeBundle(os.Args[1], os.Args[2], os.Args[3], os.Args[4]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func writeBundle(output, desktop, cli, source string) error {
	f, err := os.CreateTemp(filepath.Dir(output), ".teleflow-release-*.zip")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err := errors.Join(bundle(f, desktop, cli, source), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), output)
}

func bundle(out io.Writer, desktop, cli, source string) error {
	for _, name := range []string{"LICENSE.txt", "go.mod"} {
		file := filepath.Join(source, name)
		info, err := os.Stat(file)
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("not a regular file: %s", file)
		}
	}
	archive := zip.NewWriter(out)
	for _, name := range []string{"THIRD-PARTY-NOTICES.txt", "SIP-TEST-QUICKSTART.md"} {
		data, err := releaseDocs.ReadFile(name)
		if err != nil {
			return err
		}
		w, err := archive.Create(name)
		if err != nil {
			return err
		}
		if _, err := w.Write(data); err != nil {
			return err
		}
	}
	if err := addFile(archive, "desktop/"+filepath.Base(desktop), desktop); err != nil {
		return err
	}
	if err := addFile(archive, "cli/"+filepath.Base(cli), cli); err != nil {
		return err
	}
	if err := filepath.WalkDir(source, func(file string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		if !d.Type().IsRegular() {
			return fmt.Errorf("not a regular file: %s", file)
		}
		rel, err := filepath.Rel(source, file)
		if err != nil {
			return err
		}
		return addFile(archive, "source/diago/"+filepath.ToSlash(rel), file)
	}); err != nil {
		return err
	}
	return archive.Close()
}

func addFile(archive *zip.Writer, name, path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("not a regular file: %s", path)
	}
	header, err := zip.FileInfoHeader(info)
	if err != nil {
		return err
	}
	header.Name = name
	header.Method = zip.Deflate
	w, err := archive.CreateHeader(header)
	if err != nil {
		return err
	}
	_, err = io.Copy(w, f)
	return err
}
