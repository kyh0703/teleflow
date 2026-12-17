package domain

import (
	"errors"
	"fmt"
	"math"
)

const (
	maxLoadStages  = 64
	maxLoadSeconds = 86400
	maxStageCPS    = 1000
)

type LoadStage struct {
	Seconds    int
	CPS        int
	Concurrent int
}

type LoadPlan struct {
	Stages          []LoadStage
	Repeat          bool
	DurationSeconds int
	MinASR          float64
	MaxPDDMS        int
	MaxLossPercent  *float64
	MaxFailures     int
	MinSamples      int
}

func ParseLoadPlan(value any) (*LoadPlan, error) {
	fields, ok := value.(map[string]any)
	if !ok {
		return nil, errors.New("loadPlan must be an object")
	}
	plan := &LoadPlan{}
	for key, raw := range fields {
		var err error
		switch key {
		case "stages":
			rows, ok := raw.([]any)
			if !ok || len(rows) > maxLoadStages {
				return nil, fmt.Errorf("loadPlan.stages must be an array of at most %d stages", maxLoadStages)
			}
			plan.Stages = make([]LoadStage, len(rows))
			for i, row := range rows {
				stage, err := parseLoadStage(row)
				if err != nil {
					return nil, fmt.Errorf("loadPlan.stages[%d]: %w", i, err)
				}
				plan.Stages[i] = stage
			}
		case "repeat":
			repeat, ok := raw.(bool)
			if !ok {
				return nil, errors.New("loadPlan.repeat must be a boolean")
			}
			plan.Repeat = repeat
		case "durationSeconds":
			plan.DurationSeconds, err = loadInt(raw, maxLoadSeconds)
		case "maxPddMs":
			plan.MaxPDDMS, err = loadInt(raw, 60000)
		case "maxFailures":
			plan.MaxFailures, err = loadInt(raw, MaxStartPoolCalls)
		case "minSamples":
			plan.MinSamples, err = loadInt(raw, MaxStartPoolCalls)
		case "minAsr", "maxLossPercent":
			percent, ok := raw.(float64)
			if !ok || !(percent >= 0 && percent <= 100) {
				return nil, fmt.Errorf("loadPlan.%s must be between 0 and 100", key)
			}
			if key == "maxLossPercent" {
				plan.MaxLossPercent = &percent
			} else {
				if percent == 0 {
					return nil, errors.New("loadPlan.minAsr must be positive")
				}
				plan.MinASR = percent
			}
		default:
			return nil, errors.New("loadPlan contains an unknown field")
		}
		if err != nil {
			return nil, fmt.Errorf("loadPlan.%s %w", key, err)
		}
	}
	if plan.Repeat && len(plan.Stages) == 0 {
		return nil, errors.New("loadPlan.repeat requires at least one stage")
	}
	return plan, nil
}

func loadInt(raw any, limit int) (int, error) {
	n, ok := raw.(float64)
	if !ok || n < 1 || n > float64(limit) || math.Trunc(n) != n {
		return 0, fmt.Errorf("must be an integer between 1 and %d", limit)
	}
	return int(n), nil
}

func parseLoadStage(value any) (LoadStage, error) {
	row, ok := value.(map[string]any)
	if !ok || len(row) != 3 {
		return LoadStage{}, errors.New("expected seconds, cps and concurrent")
	}
	seconds, err := loadInt(row["seconds"], maxLoadSeconds)
	if err != nil {
		return LoadStage{}, fmt.Errorf("seconds %w", err)
	}
	cps, err := loadInt(row["cps"], maxStageCPS)
	if err != nil {
		return LoadStage{}, fmt.Errorf("cps %w", err)
	}
	concurrent, err := loadInt(row["concurrent"], MaxStartPoolConcurrency)
	if err != nil {
		return LoadStage{}, fmt.Errorf("concurrent %w", err)
	}
	return LoadStage{Seconds: seconds, CPS: cps, Concurrent: concurrent}, nil
}

func (p *StartPoolConfig) TotalLimit() int {
	if p.Values != nil && p.Values.EachRowOnce {
		return min(MaxStartPoolCalls, len(p.Values.Rows))
	}
	return MaxStartPoolCalls
}

func (chain *InstanceChain) ValidateTotal(total int) error {
	pool := *chain.Pool
	if total < 1 || total > pool.TotalLimit() {
		return fmt.Errorf("total calls must be between 1 and %d", pool.TotalLimit())
	}
	if total <= pool.MaxCalls || pool.Values == nil || total <= len(pool.Values.Rows) {
		return nil
	}
	pool.MaxCalls = total
	seen := make(map[*GraphNode]bool)
	var visit func(*GraphNode) error
	visit = func(n *GraphNode) error {
		if n == nil || seen[n] {
			return nil
		}
		seen[n] = true
		if err := ValidateSIPHeaderValues(n.SIPHeaders, &pool); err != nil {
			return fmt.Errorf("node %s: %w", n.ID, err)
		}
		if err := visit(n.SuccessNext); err != nil {
			return err
		}
		return visit(n.FailureNext)
	}
	for _, n := range chain.StartNodes {
		if err := visit(n); err != nil {
			return err
		}
	}
	return nil
}
