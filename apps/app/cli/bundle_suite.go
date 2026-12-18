package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"teleflow/internal/app/execution/testsuite"
)

const maxBundleSuiteBytes = 1 << 20

var errMalformedBundleSuite = errors.New("invalid suite manifest JSON: expected one object with known, unique fields")

type bundleSuiteEntry struct {
	id      string
	bundle  string
	enabled bool
}

type bundleSuiteReport struct {
	Result string                  `json:"result"`
	Cases  []bundleSuiteCaseReport `json:"cases"`
}

type bundleSuiteCaseReport struct {
	ID        string `json:"id"`
	Result    string `json:"result"`
	ExitCode  *int   `json:"exitCode,omitempty"`
	JSONPath  string `json:"jsonPath,omitempty"`
	HTMLPath  string `json:"htmlPath,omitempty"`
	JUnitPath string `json:"junitPath,omitempty"`
	Reason    string `json:"reason,omitempty"`
}

func (c *cli) executeBundleSuite(parent context.Context, cfg commandConfig) int {
	ctx, stop := signal.NotifyContext(parent, os.Interrupt, syscall.SIGTERM)
	defer stop()

	entries, root, err := loadBundleSuite(cfg.suitePath)
	if err != nil {
		if ctx.Err() != nil {
			return exitInterrupted
		}
		fmt.Fprintln(c.errOut, err)
		return exitFailure
	}
	defer root.Close()

	dir := filepath.Clean(cfg.outputDir)
	if err := os.Mkdir(dir, 0o700); err != nil {
		fmt.Fprintf(c.errOut, "create new output directory: %v\n", err)
		return exitFailure
	}

	report := bundleSuiteReport{Result: "PASS", Cases: make([]bundleSuiteCaseReport, len(entries))}
	junit := junitSuite{Name: "teleflow suite", Tests: len(entries), Cases: make([]junitCase, len(entries))}
	interrupted := false
	for i, entry := range entries {
		result := &report.Cases[i]
		result.ID = entry.id
		switch {
		case !entry.enabled:
			result.Result, result.Reason = "SKIPPED", "case disabled in suite manifest"
		case interrupted || ctx.Err() != nil:
			interrupted = true
			result.Result, result.Reason = "SKIPPED", "suite interrupted before case started"
		default:
			c.runBundleSuiteCase(ctx, root, dir, cfg.timeout, entry, result)
			interrupted = *result.ExitCode == exitInterrupted
		}

		fmt.Fprintf(c.out, "%s %s (%d/%d)\n", result.Result, result.ID, i+1, len(entries))
		test := &junit.Cases[i]
		test.Name = entry.id
		switch result.Result {
		case "SKIPPED":
			junit.Skipped++
			test.Skipped = &junitSkipped{Message: result.Reason}
		case "FAIL":
			junit.Failures++
			message, _, _ := strings.Cut(result.Reason, "\n")
			test.Failure = &junitFailure{Message: message, Details: result.Reason}
		}
	}
	if interrupted || ctx.Err() != nil || junit.Failures != 0 {
		report.Result = "FAIL"
	}
	err = errors.Join(
		writeReportFile(filepath.Join(dir, "suite-result.json"), report.writeJSON),
		writeReportFile(filepath.Join(dir, "suite-result.xml"), junit.write),
	)
	if err != nil {
		fmt.Fprintf(c.errOut, "failed to write suite results: %v\n", err)
	}
	if interrupted || ctx.Err() != nil {
		return exitInterrupted
	}
	if err != nil || report.Result == "FAIL" {
		return exitFailure
	}
	return exitSuccess
}

func (c *cli) runBundleSuiteCase(ctx context.Context, root *os.Root, dir string, timeout time.Duration, entry bundleSuiteEntry, result *bundleSuiteCaseReport) {
	caseDir := filepath.Join(dir, entry.id)
	code, err := c.runBundle(ctx, bundleRunOptions{
		inputPath: entry.bundle,
		inputRoot: root,
		outputDir: caseDir,
		envPrefix: "TELEFLOW_CASE_" + strings.ToUpper(strings.ReplaceAll(entry.id, "-", "_")) + "_",
		timeout:   timeout,
		observeJUnit: func(suite junitSuite) {
			result.Reason = bundleSuiteFailureDetail(suite)
		},
	})
	result.ExitCode = &code
	if err != nil {
		result.Result, result.Reason = "FAIL", err.Error()
		fmt.Fprintf(c.errOut, "%s: %s\n", entry.id, result.Reason)
		return
	}
	result.JSONPath = bundleSuiteArtifact(caseDir, entry.id, "sip-result.json", code == exitSuccess)
	result.HTMLPath = bundleSuiteArtifact(caseDir, entry.id, "sip-result.html", code == exitSuccess)
	result.JUnitPath = bundleSuiteArtifact(caseDir, entry.id, "sip-result.xml", code == exitSuccess)
	if code == exitSuccess {
		result.Result = "PASS"
		return
	}
	result.Result = "FAIL"
	if result.Reason == "" {
		switch {
		case code == exitTimeout:
			result.Reason = fmt.Sprintf("case timed out after %s", timeout)
		case code == exitInterrupted:
			result.Reason = "suite interrupted"
		case result.JSONPath == "" || result.HTMLPath == "" || result.JUnitPath == "":
			result.Reason = "case could not write all reports"
		default:
			result.Reason = "case failed; see the case reports"
		}
	}
}

func bundleSuiteArtifact(caseDir, id, name string, written bool) string {
	if !written {
		info, err := os.Stat(filepath.Join(caseDir, name))
		if err != nil || !info.Mode().IsRegular() {
			return ""
		}
	}
	return id + "/" + name
}

func bundleSuiteFailureDetail(suite junitSuite) string {
	if suite.Failures == 0 {
		return ""
	}
	var detail strings.Builder
	for _, test := range suite.Cases {
		if test.Failure == nil {
			continue
		}
		if detail.Len() != 0 {
			detail.WriteByte('\n')
		}
		fmt.Fprintf(&detail, "%s: %s", test.Name, test.Failure.Message)
		if test.Failure.Details != "" {
			detail.WriteByte('\n')
			detail.WriteString(strings.TrimPrefix(test.Failure.Details, "\n"))
		}
	}
	return detail.String()
}

func (r bundleSuiteReport) writeJSON(w io.Writer) error {
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(r)
}

func loadBundleSuite(manifest string) ([]bundleSuiteEntry, *os.Root, error) {
	file, err := openRegularInputFile(manifest, nil)
	if err != nil {
		return nil, nil, fmt.Errorf("open suite manifest: %w", err)
	}
	defer file.Close()

	entries, err := decodeBundleSuite(file)
	if err != nil {
		return nil, nil, err
	}
	root, err := os.OpenRoot(filepath.Dir(manifest))
	if err != nil {
		return nil, nil, fmt.Errorf("open suite directory: %w", err)
	}
	for _, entry := range entries {
		if !entry.enabled {
			continue
		}
		_, err := root.Stat(entry.bundle)
		if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, os.ErrPermission) && !errors.Is(err, syscall.ENOTDIR) {
			root.Close()
			return nil, nil, fmt.Errorf("suite case %q bundle cannot be reached safely inside the manifest directory", entry.id)
		}
	}
	return entries, root, nil
}

func decodeBundleSuite(r io.Reader) ([]bundleSuiteEntry, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxBundleSuiteBytes+1))
	if err != nil {
		return nil, errors.New("could not read suite manifest")
	}
	if len(data) > maxBundleSuiteBytes {
		return nil, errors.New("suite manifest exceeds the 1 MiB limit")
	}
	if !utf8.Valid(data) {
		return nil, errMalformedBundleSuite
	}

	dec := json.NewDecoder(bytes.NewReader(data))
	var version int
	var entries []bundleSuiteEntry
	if err := decodeBundleSuiteObject(dec, func(key string) error {
		switch key {
		case "version":
			return dec.Decode(&version)
		case "cases":
			if !consumeBundleSuiteDelimiter(dec, '[') {
				return errMalformedBundleSuite
			}
			for dec.More() {
				entry := bundleSuiteEntry{enabled: true}
				if err := decodeBundleSuiteObject(dec, func(key string) error {
					switch key {
					case "id":
						return dec.Decode(&entry.id)
					case "bundle":
						return dec.Decode(&entry.bundle)
					case "enabled":
						token, err := dec.Token()
						enabled, ok := token.(bool)
						if err != nil || !ok {
							return errMalformedBundleSuite
						}
						entry.enabled = enabled
						return nil
					default:
						return errMalformedBundleSuite
					}
				}); err != nil {
					return err
				}
				entries = append(entries, entry)
			}
			if consumeBundleSuiteDelimiter(dec, ']') {
				return nil
			}
		}
		return errMalformedBundleSuite
	}); err != nil {
		return nil, errMalformedBundleSuite
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errMalformedBundleSuite
	}
	if version != 1 {
		return nil, errors.New("suite manifest version must be 1")
	}
	if len(entries) == 0 || len(entries) > testsuite.MaxItems {
		return nil, fmt.Errorf("suite manifest requires 1 to %d cases", testsuite.MaxItems)
	}
	runnable := false
	ids := make(map[string]struct{}, len(entries))
	for i := range entries {
		entry := &entries[i]
		if !validBundleSuiteID(entry.id) {
			return nil, fmt.Errorf("suite case %d: id must start with a lowercase ASCII letter and contain only lowercase ASCII letters, digits, or hyphens", i+1)
		}
		if _, ok := ids[entry.id]; ok {
			return nil, fmt.Errorf("duplicate suite case id %q", entry.id)
		}
		ids[entry.id] = struct{}{}
		input, err := localizeBundleSuitePath(entry.bundle)
		if err != nil {
			return nil, fmt.Errorf("suite case %q: %w", entry.id, err)
		}
		entry.bundle = input
		runnable = runnable || entry.enabled
	}
	if !runnable {
		return nil, errors.New("suite manifest requires at least one enabled case")
	}
	return entries, nil
}

func decodeBundleSuiteObject(dec *json.Decoder, readField func(string) error) error {
	if !consumeBundleSuiteDelimiter(dec, '{') {
		return errMalformedBundleSuite
	}
	seen := make(map[string]struct{}, 2)
	for dec.More() {
		token, err := dec.Token()
		key, ok := token.(string)
		if !ok || err != nil {
			return errMalformedBundleSuite
		}
		if _, ok := seen[key]; ok {
			return errMalformedBundleSuite
		}
		if err := readField(key); err != nil {
			return err
		}
		seen[key] = struct{}{}
	}
	if !consumeBundleSuiteDelimiter(dec, '}') {
		return errMalformedBundleSuite
	}
	return nil
}

func consumeBundleSuiteDelimiter(dec *json.Decoder, want json.Delim) bool {
	token, err := dec.Token()
	return err == nil && token == want
}

func validBundleSuiteID(id string) bool {
	if len(id) == 0 || id[0] < 'a' || id[0] > 'z' {
		return false
	}
	for i := 1; i < len(id); i++ {
		ch := id[i]
		if !(ch >= 'a' && ch <= 'z' || ch >= '0' && ch <= '9' || ch == '-') {
			return false
		}
	}
	return true
}

func localizeBundleSuitePath(input string) (string, error) {
	invalidPath := errors.New("bundle must be a relative path inside the manifest directory, without traversal")
	if strings.ContainsAny(input, "\\:\x00") {
		return "", invalidPath
	}
	for part := range strings.SplitSeq(input, "/") {
		if part == ".." {
			return "", invalidPath
		}
	}
	clean := path.Clean(input)
	if clean == "." {
		return "", invalidPath
	}
	localized, err := filepath.Localize(clean)
	if err != nil {
		return "", invalidPath
	}
	return localized, nil
}
