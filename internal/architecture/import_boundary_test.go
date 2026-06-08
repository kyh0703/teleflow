package architecture

import (
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

var forbiddenCoreImports = []string{
	"database/sql",
	"github.com/emiago/",
	"github.com/uptrace/bun",
	"github.com/wailsapp/",
	"modernc.org/sqlite",
	"teleflow/internal/adapters/",
	"teleflow/internal/app/",
	"teleflow/internal/config",
	"teleflow/internal/adapters/sip/diagoengine",
	"teleflow/internal/pkg/",
}

func TestCoreDoesNotImportFrameworksOrAdapters(t *testing.T) {
	root := repositoryRoot(t)
	coreRoot := filepath.Join(root, "internal", "core")

	err := filepath.WalkDir(coreRoot, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() || !strings.HasSuffix(path, ".go") {
			return nil
		}

		file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}

		for _, spec := range file.Imports {
			importPath, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				return err
			}
			for _, forbidden := range forbiddenCoreImports {
				if importPath == forbidden || strings.HasPrefix(importPath, forbidden) {
					relPath, _ := filepath.Rel(root, path)
					t.Errorf("%s imports forbidden core dependency %q", relPath, importPath)
				}
			}
		}

		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func repositoryRoot(t *testing.T) string {
	t.Helper()

	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("failed to resolve test file path")
	}

	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
}
