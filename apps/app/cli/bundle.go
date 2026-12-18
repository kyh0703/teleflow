package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/cibundle"
	"teleflow/internal/app/execution/sipcheck"
	executionports "teleflow/internal/core/execution/ports"
)

const (
	defaultBundleTimeout = 30 * time.Second
	bundleEnvPrefix      = "TELEFLOW_"
)

type bundleRunOptions struct {
	load         loadOptions
	progress     string
	inputPath    string
	inputRoot    *os.Root
	outputDir    string
	envPrefix    string
	timeout      time.Duration
	jsonOutput   bool
	observeJUnit func(junitSuite)
}

func (c *cli) executeBundle(parent context.Context, cfg commandConfig) int {
	ctx, stop := signal.NotifyContext(parent, os.Interrupt, syscall.SIGTERM)
	defer stop()

	code, err := c.runBundle(ctx, bundleRunOptions{
		inputPath:  cfg.bundlePath,
		load:       cfg.load,
		progress:   cfg.progress,
		outputDir:  filepath.Clean(cfg.outputDir),
		envPrefix:  bundleEnvPrefix,
		timeout:    cfg.timeout,
		jsonOutput: cfg.jsonOutput,
	})
	if err != nil {
		fmt.Fprintln(c.errOut, err)
	}
	return code
}

func (c *cli) runBundle(parent context.Context, opts bundleRunOptions) (int, error) {
	ctx, cancel := context.WithTimeout(parent, opts.timeout)
	defer cancel()

	code, err := c.prepareAndRunBundle(ctx, opts)
	if err != nil && ctx.Err() != nil {
		code, err = bundleContextExitCode(ctx), nil
	}
	if code == exitTimeout && parent.Err() != nil {
		return exitInterrupted, nil
	}
	return code, err
}

func (c *cli) prepareAndRunBundle(ctx context.Context, opts bundleRunOptions) (int, error) {
	if ctx.Err() != nil {
		return bundleContextExitCode(ctx), nil
	}
	bundle, err := decodeBundleFile(opts.inputPath, opts.inputRoot)
	if err != nil {
		return exitFailure, err
	}

	test, err := bundleTestOptions(opts.outputDir, bundle)
	if err != nil {
		return exitFailure, err
	}

	var sensitive []string
	scenario, err := bundle.Resolve(func(name string) (string, bool) {
		value, ok := os.LookupEnv(opts.envPrefix + strings.TrimPrefix(name, bundleEnvPrefix))
		if ok && value != "" {
			sensitive = append(sensitive, value)
			if trimmed := strings.TrimSpace(value); trimmed != "" {
				if trimmed != value {
					sensitive = append(sensitive, trimmed)
				}
				if strings.HasSuffix(name, "_FILE") {
					if base := filepath.Base(trimmed); base != trimmed {
						sensitive = append(sensitive, base)
					}
				}
			}
		}
		return value, ok
	})
	if ctx.Err() != nil {
		return bundleContextExitCode(ctx), nil
	}
	if err != nil {
		reason := strings.ReplaceAll(err.Error(), bundleEnvPrefix+"NODE_", opts.envPrefix+"NODE_")
		return exitFailure, fmt.Errorf("resolve bundle: %s", reason)
	}
	if opts.load != (loadOptions{}) || opts.progress != "" {
		opts.load.poolID, err = prepareLoad(&scenario, opts.load)
		if err != nil {
			return exitUsage, errors.New(newBundleDiagnostics(sensitive).redactText(err.Error()))
		}
	}
	if err := os.Mkdir(opts.outputDir, 0o700); err != nil {
		if opts.inputRoot != nil {
			return exitFailure, errors.New("could not create case output directory")
		}
		return exitFailure, fmt.Errorf("create new output directory: %w", err)
	}

	diagnostics := newBundleDiagnostics(sensitive)
	diagnostics.observeJUnit = opts.observeJUnit
	return runScenarioWithRunner(c.newRunner(memoryScenarioRepository{scenario}), runOptions{
		parent:     ctx,
		scenarioID: scenario.ID,
		load:       opts.load,
		progress:   opts.progress,
		jsonOutput: opts.jsonOutput,
		timeout:    opts.timeout,
		test:       test,
		out:        c.out,
		errOut:     c.errOut,
		bundle:     diagnostics,
	}), nil
}

func bundleContextExitCode(ctx context.Context) int {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return exitTimeout
	}
	return exitInterrupted
}

var errNonregularInput = errors.New("input must be a regular file")

func openRegularInputFile(path string, root *os.Root) (*os.File, error) {
	stat, open := os.Stat, os.Open
	if root != nil {
		stat, open = root.Stat, root.Open
	}
	info, err := stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errNonregularInput
	}
	return open(path)
}

func decodeBundleFile(path string, root *os.Root) (cibundle.Bundle, error) {
	file, err := openRegularInputFile(path, root)
	if err != nil {
		switch {
		case root == nil, errors.Is(err, errNonregularInput):
			return cibundle.Bundle{}, fmt.Errorf("open bundle: %w", err)
		case errors.Is(err, os.ErrNotExist):
			return cibundle.Bundle{}, errors.New("bundle file not found")
		default:
			return cibundle.Bundle{}, errors.New("could not open bundle file")
		}
	}
	defer file.Close()

	bundle, err := cibundle.Decode(file)
	if err != nil {
		return cibundle.Bundle{}, fmt.Errorf("decode bundle: %w", err)
	}
	return bundle, nil
}

func bundleTestOptions(dir string, bundle cibundle.Bundle) (testOptions, error) {
	base := filepath.Join(dir, "sip-result")
	test := testOptions{
		expectations: make([]sipcheck.Expectation, 0, len(bundle.Expectations)),
		jsonPath:     base + ".json",
		junitPath:    base + ".xml",
		htmlPath:     base + ".html",
	}
	for i, rule := range bundle.Expectations {
		expectation, err := sipcheck.Parse(rule)
		if err != nil {
			return testOptions{}, fmt.Errorf("parse bundle expectation %d: %w", i+1, err)
		}
		test.expectations = append(test.expectations, expectation)
	}
	var err error
	test.gates, err = sipcheck.ParseGates(bundle.Gate)
	if err != nil {
		return testOptions{}, fmt.Errorf("parse bundle gate: %w", err)
	}
	return test, nil
}

type bundleDiagnostics struct {
	redactor     *strings.Replacer
	observeJUnit func(junitSuite)
}

func newBundleDiagnostics(sensitive []string) *bundleDiagnostics {
	d := &bundleDiagnostics{}
	if len(sensitive) != 0 {
		slices.SortFunc(sensitive, func(a, b string) int { return cmp.Or(cmp.Compare(len(b), len(a)), strings.Compare(a, b)) })
		sensitive = slices.Compact(sensitive)
		pairs := make([]string, 0, len(sensitive)*2)
		for _, value := range sensitive {
			pairs = append(pairs, value, "[redacted]")
		}
		d.redactor = strings.NewReplacer(pairs...)
	}
	return d
}

func (d *bundleDiagnostics) writeJUnit(path string, report runReport) error {
	if d == nil || d.observeJUnit == nil {
		return writeReportFile(path, report.writeJUnit)
	}
	suite, err := report.junit()
	if err != nil {
		return err
	}
	d.observeJUnit(suite)
	return writeReportFile(path, suite.write)
}

func (d *bundleDiagnostics) redactText(text string) string {
	if text != "" && d.redactor != nil {
		return d.redactor.Replace(text)
	}
	return text
}

func (d *bundleDiagnostics) redactFields(fields ...*string) {
	for _, field := range fields {
		*field = d.redactText(*field)
	}
}

func (d *bundleDiagnostics) redactReport(r *runReport, evidence map[string][]sipcheck.Message) {
	if d == nil || d.redactor == nil {
		return
	}
	for i := range r.Metrics.Pools {
		pool := &r.Metrics.Pools[i]
		d.redactFields(&pool.PoolID, &pool.LastFailedCallID, &pool.StopReason)
	}
	for i := range r.CallChecks {
		check := &r.CallChecks[i]
		d.redactFields(&check.Reason)
		for j := range check.Failures {
			failure := &check.Failures[j]
			d.redactFields(&failure.CallID, &failure.Instance, &failure.Step, &failure.Observed, &failure.Reason)
		}
	}
	for i := range r.ProtocolChecks {
		problem := &r.ProtocolChecks[i]
		d.redactFields(&problem.Message, &problem.Problem, &problem.CallID, &problem.Instance, &problem.Example)
	}
	for _, messages := range evidence {
		for i := range messages {
			message := &messages[i]
			d.redactFields(&message.Reason, &message.CallID, &message.Instance)
		}
	}
	if r.callEvidence != nil {
		for i := range r.callEvidence.Calls {
			call := &r.callEvidence.Calls[i]
			d.redactFields(&call.ID, &call.From, &call.To, &call.Reason)
			for j := range call.Steps {
				d.redactFields(&call.Steps[j].Instance)
			}
		}
	}
}

func (d *bundleDiagnostics) publicEvent(name string, data map[string]any, jsonOutput bool) map[string]any {
	var key string
	switch name {
	case executionports.EventPoolLoad:
		if sample, ok := data["sample"].(executionports.PoolLoadSample); ok {
			d.redactFields(&sample.PoolID, &sample.LastFailedCallID, &sample.StopReason)
			data = maps.Clone(data)
			data["sample"] = sample
		}
	case appexecution.EventActionLog:
		key = "message"
	case appexecution.EventFailed:
		key = "error"
	}
	text, _ := data[key].(string)
	publicText := d.redactText(text)
	msg, _ := data["sipMessage"].(map[string]any)
	_, hasRaw := msg["raw"]
	omitRaw := jsonOutput && hasRaw
	if publicText == text && !omitRaw {
		return data
	}

	data = maps.Clone(data)
	if publicText != text {
		data[key] = publicText
	}
	if omitRaw {
		msg = maps.Clone(msg)
		delete(msg, "raw")
		data["sipMessage"] = msg
	}
	return data
}
