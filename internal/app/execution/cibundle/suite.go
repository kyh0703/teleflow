package cibundle

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"teleflow/internal/app/execution/testsuite"
	scenarioports "teleflow/internal/core/scenario/ports"
)

type suiteManifest struct {
	Version int         `json:"version"`
	Cases   []suiteCase `json:"cases"`
}

type suiteCase struct {
	ID     string `json:"id"`
	Bundle string `json:"bundle"`
}

func WriteSuite(ctx context.Context, parent string, repo scenarioports.Loader, items []testsuite.Item) (string, error) {
	if len(items) == 0 || len(items) > testsuite.MaxItems {
		return "", fmt.Errorf("a CI suite must contain 1 to %d scenarios", testsuite.MaxItems)
	}
	if parent == "" {
		return "", errors.New("select a parent directory for the CI suite")
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp(parent, "teleflow-suite-*")
	if err != nil {
		return "", fmt.Errorf("create CI suite directory: %w", err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", errors.Join(fmt.Errorf("open CI suite directory: %w", err), os.Remove(dir))
	}
	manifest := suiteManifest{Version: 1, Cases: make([]suiteCase, 0, len(items))}
	if err := manifest.write(ctx, root, repo, items); err != nil {
		for _, entry := range manifest.Cases {
			err = errors.Join(err, root.Remove(entry.Bundle))
		}
		return "", errors.Join(err, root.Close(), os.Remove(dir))
	}
	return dir, root.Close()
}

func (m *suiteManifest) write(ctx context.Context, root *os.Root, repo scenarioports.Loader, items []testsuite.Item) error {
	seen := make(map[string]struct{}, len(items))
	for i, item := range items {
		if err := ctx.Err(); err != nil {
			return err
		}
		id := strings.TrimSpace(item.ScenarioID)
		if id == "" {
			return fmt.Errorf("CI suite case %d: scenario ID is required", i+1)
		}
		if _, duplicate := seen[id]; duplicate {
			return fmt.Errorf("CI suite case %d: duplicate scenario ID", i+1)
		}
		seen[id] = struct{}{}
		scenario, err := repo.LoadScenario(ctx, id)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("CI suite case %d: could not load saved scenario", i+1)
		}
		bundle, err := exportScenario(*scenario, item.Expectations, item.Gate, item.LocalOnly)
		if err != nil {
			return fmt.Errorf("CI suite case %d: %w", i+1, err)
		}
		caseID := fmt.Sprintf("case-%02d", i+1)
		entry := suiteCase{ID: caseID, Bundle: caseID + ".json"}
		if err := writeSuiteFile(root, entry.Bundle, bundle.Write); err != nil {
			return fmt.Errorf("save CI suite case %d: %w", i+1, err)
		}
		m.Cases = append(m.Cases, entry)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return writeSuiteFile(root, "suite.json", func(w io.Writer) error {
		enc := json.NewEncoder(w)
		enc.SetIndent("", "  ")
		return enc.Encode(m)
	})
}

func writeSuiteFile(root *os.Root, name string, write func(io.Writer) error) error {
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	if err := errors.Join(write(file), file.Close()); err != nil {
		return errors.Join(err, root.Remove(name))
	}
	return nil
}
