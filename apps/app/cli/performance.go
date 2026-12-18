package main

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"teleflow/internal/app/execution"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

func guardProduction(flow string, opts loadOptions) error {
	blocked := errors.New("load and hold-time overrides are blocked in production workspaces")
	if opts.holdTime != 0 || opts.cps != 0 || opts.maxCall != 0 || opts.concurrency != 0 || opts.duration != 0 {
		return blocked
	}
	runnable, err := compiler.FilterRunnableFlowData(flow)
	if err != nil {
		return err
	}
	graph, err := compiler.ParseScenario(runnable)
	if err != nil {
		return err
	}
	for _, chain := range graph.Instances {
		if chain.Pool != nil {
			return blocked
		}
	}
	return nil
}

type loadOptions struct {
	poolID                    string
	cps, maxCall, concurrency int
	duration, holdTime        time.Duration
	live                      bool
}

type cliRunner struct {
	*execution.Service
	ports.PoolLoadProvider
	ports.PoolControlProvider
}

func (cfg *commandConfig) setPerformanceFlag(flag, value string) error {
	if cfg.name != "run" {
		return fmt.Errorf("%s is only valid for run", flag)
	}
	if strings.TrimSpace(value) == "" {
		return fmt.Errorf("%s requires a value", flag)
	}
	duplicate := func() error { return fmt.Errorf("run accepts only one %s", flag) }
	var text *string
	var count *int
	var limit int
	switch flag {
	case "--scenario":
		text = &cfg.scenarioName
	case "--pool":
		text = &cfg.load.poolID
	case "--progress":
		text = &cfg.progress
	case "--max-call":
		count, limit = &cfg.load.maxCall, domain.MaxStartPoolCalls
	case "--cps":
		count, limit = &cfg.load.cps, 1000
	case "--concurrency":
		count, limit = &cfg.load.concurrency, domain.MaxStartPoolConcurrency
	case "--duration", "--hold-time":
		target, unit := &cfg.load.duration, time.Second
		if flag == "--hold-time" {
			target, unit = &cfg.load.holdTime, time.Millisecond
		}
		if *target != 0 {
			return duplicate()
		}
		d, err := parsePositiveDuration(value, flag)
		if err != nil {
			return err
		}
		if d > 24*time.Hour || d%unit != 0 {
			return fmt.Errorf("%s must be a multiple of %s up to 24h", flag, unit)
		}
		*target = d
		return nil
	default:
		return fmt.Errorf("unknown flag %s", flag)
	}
	if text != nil {
		if *text != "" {
			return duplicate()
		}
		*text = value
		return nil
	}
	if *count != 0 {
		return duplicate()
	}
	n, err := strconv.Atoi(value)
	if err != nil || n < 1 || n > limit {
		return fmt.Errorf("%s must be between 1 and %d", flag, limit)
	}
	*count = n
	return nil
}

func scenarioByName(ctx context.Context, repo scenarioRepository, name string) (string, error) {
	list, err := repo.ListScenarios(ctx, "default")
	if err != nil {
		return "", fmt.Errorf("list scenarios: %w", err)
	}
	var id string
	for _, item := range list {
		if item.Name != name {
			continue
		}
		if id != "" {
			return "", errors.New("multiple scenarios have that name; use the scenario ID from teleflow list")
		}
		id = item.ID
	}
	if id == "" {
		return "", errors.New("scenario name not found; use teleflow list to check the exact name")
	}
	return id, nil
}
