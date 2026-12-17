package main

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

func main() {
	if len(os.Args) != 4 {
		fmt.Fprintln(os.Stderr, "usage: updaterbundle <output.zip> <input-file-or-dir> <entry-name>")
		os.Exit(2)
	}
	if err := bundle(os.Args[1], os.Args[2], os.Args[3]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func splitTop(name string) (string, string, error) {
	clean := filepath.ToSlash(name)
	if clean == "" || strings.HasPrefix(clean, "/") || strings.Contains(clean, "../") || clean == ".." {
		return "", "", fmt.Errorf("invalid archive entry name %q", name)
	}
	parts := strings.SplitN(clean, "/", 2)
	if len(parts) == 1 {
		return parts[0], "", nil
	}
	return parts[0], parts[1], nil
}

func bundle(output, input, entryName string) error {
	top, _, err := splitTop(entryName)
	if err != nil || top != entryName || strings.Contains(entryName, "/") {
		return fmt.Errorf("entry name must be a single path segment: %q", entryName)
	}
	info, err := os.Lstat(input)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("input must not be a symlink: %s", input)
	}
	f, err := os.CreateTemp(filepath.Dir(output), ".teleflow-update-*.zip")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err := writeArchive(f, input, info, entryName); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), output)
}

func writeArchive(out io.Writer, input string, info os.FileInfo, entryName string) error {
	archive := zip.NewWriter(out)
	if info.IsDir() {
		if err := addDirectory(archive, input, entryName); err != nil {
			return err
		}
	} else if info.Mode().IsRegular() {
		if err := addFile(archive, input, entryName, info); err != nil {
			return err
		}
	} else {
		return fmt.Errorf("unsupported input type: %s", input)
	}
	return archive.Close()
}

func addDirectory(archive *zip.Writer, root, entryName string) error {
	return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		name := entryName
		if rel != "." {
			name = entryName + "/" + filepath.ToSlash(rel)
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		switch {
		case info.IsDir():
			header, err := zip.FileInfoHeader(info)
			if err != nil {
				return err
			}
			header.Name = strings.TrimSuffix(name, "/") + "/"
			header.Method = zip.Store
			_, err = archive.CreateHeader(header)
			return err
		case info.Mode()&os.ModeSymlink != 0:
			return addSymlink(archive, path, name, info)
		case info.Mode().IsRegular():
			return addFile(archive, path, name, info)
		default:
			return fmt.Errorf("unsupported file in update archive: %s", path)
		}
	})
}

func addSymlink(archive *zip.Writer, path, name string, info os.FileInfo) error {
	target, err := os.Readlink(path)
	if err != nil {
		return err
	}
	header, err := zip.FileInfoHeader(info)
	if err != nil {
		return err
	}
	header.Name = name
	header.Method = zip.Store
	writer, err := archive.CreateHeader(header)
	if err != nil {
		return err
	}
	_, err = writer.Write([]byte(target))
	return err
}

func addFile(archive *zip.Writer, path, name string, info os.FileInfo) error {
	source, err := os.Open(path)
	if err != nil {
		return err
	}
	defer source.Close()
	header, err := zip.FileInfoHeader(info)
	if err != nil {
		return err
	}
	header.Name = name
	header.Method = zip.Deflate
	writer, err := archive.CreateHeader(header)
	if err != nil {
		return err
	}
	_, err = io.Copy(writer, source)
	if err != nil {
		return errors.Join(err, source.Close())
	}
	return nil
}
