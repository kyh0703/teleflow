package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/scenario/templates"
	executionports "teleflow/internal/core/execution/ports"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

const defaultCheckTimeout = 30 * time.Second

type memoryScenarioRepository []scenariodomain.Scenario

func (r memoryScenarioRepository) LoadScenario(ctx context.Context, id string) (*scenariodomain.Scenario, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	for i := range r {
		if r[i].ID == id {
			return &r[i], nil
		}
	}
	return nil, fmt.Errorf("scenario %q not found", id)
}

func (c *cli) executeCheck(ctx context.Context, cfg commandConfig) int {
	if ctx.Err() != nil {
		return exitInterrupted
	}
	dir := filepath.Clean(cfg.outputDir)
	if err := os.Mkdir(dir, 0o700); err != nil {
		fmt.Fprintf(c.errOut, "create new output directory: %v\n", err)
		return exitFailure
	}
	workDir, err := os.MkdirTemp("", "teleflow-check-*")
	if err != nil {
		fmt.Fprintf(c.errOut, "create temporary check directory: %v\n", err)
		return exitFailure
	}
	defer os.RemoveAll(workDir)
	audio, err := templates.PrepareBuiltInTone(workDir)
	if err != nil {
		fmt.Fprintf(c.errOut, "prepare built-in audio: %v\n", err)
		return exitFailure
	}
	scenarios, err := templates.BuildBuiltInScenarios(audio)
	if err != nil {
		fmt.Fprintf(c.errOut, "prepare built-in scenarios: %v\n", err)
		return exitFailure
	}

	checks := templates.BuiltInChecks()
	tests := make([]testOptions, len(checks))
	for i, check := range checks {
		tests[i], err = builtInTestOptions(dir, check)
		if err != nil {
			fmt.Fprintf(c.errOut, "prepare %s: %v\n", check.ScenarioID, err)
			return exitFailure
		}
	}

	ctx = executionports.WithLocalOnly(ctx)
	repo := memoryScenarioRepository(scenarios)
	var passed, failed int
	var outputErr error
	for i, check := range checks {
		if ctx.Err() != nil {
			break
		}
		test := tests[i]
		code := runScenarioWithRunner(c.newRunner(repo), runOptions{
			scenarioID: check.ScenarioID,
			parent:     ctx,
			timeout:    cfg.timeout,
			timeoutSet: true,
			test:       test,
			errOut:     c.errOut,
		})
		verdict := "PASS"
		if code == exitSuccess {
			passed++
		} else {
			verdict = "FAIL"
			failed++
		}
		if _, err := fmt.Fprintf(c.out, "%s %s: %s, %s, %s\n", verdict, check.ScenarioID, filepath.Base(test.htmlPath), filepath.Base(test.jsonPath), filepath.Base(test.junitPath)); err != nil {
			outputErr = err
		}
	}
	if _, err := fmt.Fprintf(c.out, "%d passed, %d failed, %d not run\n", passed, failed, len(checks)-passed-failed); err != nil {
		outputErr = err
	}
	if outputErr != nil {
		fmt.Fprintf(c.errOut, "write check summary: %v\n", outputErr)
	}
	if ctx.Err() != nil {
		return exitInterrupted
	}
	if failed != 0 || outputErr != nil {
		return exitFailure
	}
	return exitSuccess
}

func builtInTestOptions(dir string, check templates.BuiltInCheck) (testOptions, error) {
	base := filepath.Join(dir, check.ScenarioID)
	test := testOptions{
		expectations: make([]sipcheck.Expectation, 0, len(check.Expectations)),
		jsonPath:     base + ".json",
		junitPath:    base + ".xml",
		htmlPath:     base + ".html",
	}
	for _, rule := range check.Expectations {
		expectation, err := sipcheck.Parse(rule)
		if err != nil {
			return testOptions{}, fmt.Errorf("parse expectation %q: %w", rule, err)
		}
		test.expectations = append(test.expectations, expectation)
	}
	return test, nil
}
