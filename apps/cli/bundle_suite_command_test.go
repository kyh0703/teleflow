package main

import (
	"strings"
	"testing"
	"time"
)

func TestBundleSuiteCommandArguments(t *testing.T) {
	base := []string{"run", "--suite", "pbx.json", "--output-dir", "out"}
	cfg, err := parseCommand(base)
	if err != nil || cfg.outputDir != "out" || cfg.timeout != 30*time.Second {
		t.Errorf("suite should use the given output and default case timeout: got %+v, %v", cfg, err)
	}
	cfg, err = parseCommand([]string{"run", "--suite=pbx.json", "--output-dir", "out", "--timeout", "2s"})
	if err != nil || cfg.timeout != 2*time.Second {
		t.Errorf("explicit case timeout did not parse: %v, %v", cfg.timeout, err)
	}
	for _, tc := range []struct {
		flags []string
		want  string
	}{
		{[]string{"--bundle", "other.json"}, "cannot be combined with --bundle"},
		{[]string{"scenario"}, "cannot be combined with a scenario id"},
		{[]string{"--db", "scenario.db"}, "does not accept database flags"},
		{[]string{"--log-db", "logs.db"}, "does not accept database flags"},
		{[]string{"--junit", "other.xml"}, "does not accept expectation, gate, or report path overrides"},
		{[]string{"--json"}, "always writes JSON reports"},
		{[]string{"--suite", "other.json"}, "accepts only one --suite"},
	} {
		if _, err := parseCommand(append(base, tc.flags...)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%v: wanted %q, got %v", tc.flags, tc.want, err)
		}
	}
	if _, err := parseCommand([]string{"run", "--suite", "suite.json"}); err == nil || !strings.Contains(err.Error(), "--suite requires --output-dir") {
		t.Errorf("missing output dir error: %v", err)
	}
}
