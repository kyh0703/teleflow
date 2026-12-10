package runlog

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"

	app "teleflow/internal/app/runlog"
)

const (
	maxComparedPairs     = 2000
	maxComparedSteps     = 200
	stepsAfterDifference = 20
)

type callKey struct {
	group   string
	ordinal int
}

type comparedCall struct {
	key    callKey
	call   app.Call
	steps  []string
	blocks []stepBlock
}

type stepBlock struct {
	instance, instanceID string
	steps                []string
	lastCSeq             int64
}

type comparedPair struct {
	key  callKey
	pair app.CallPair
}

type stepName struct {
	instance, direction, method string
	code                        int
}

func (s *Store) CompareCalls(ctx context.Context, baseRunID, otherRunID string, f app.CompareFilter) (app.CallComparison, error) {
	base, err := s.comparedCalls(ctx, baseRunID)
	if err != nil {
		return app.CallComparison{}, err
	}
	other, err := s.comparedCalls(ctx, otherRunID)
	if err != nil {
		return app.CallComparison{}, err
	}
	pairs := make([]comparedPair, 0, max(len(base), len(other)))
	index := make(map[callKey]int, len(base))
	for i := range base {
		c := &base[i]
		index[c.key] = len(pairs)
		pairs = append(pairs, comparedPair{key: c.key, pair: app.CallPair{Base: &c.call, BaseSteps: c.steps, OtherSteps: []string{}}})
	}
	for i := range other {
		c := &other[i]
		if j, ok := index[c.key]; ok {
			pairs[j].pair.Other, pairs[j].pair.OtherSteps = &c.call, c.steps
			continue
		}
		pairs = append(pairs, comparedPair{key: c.key, pair: app.CallPair{Other: &c.call, BaseSteps: []string{}, OtherSteps: c.steps}})
	}
	changed := 0
	for i := range pairs {
		p := &pairs[i].pair
		p.Key = pairs[i].key.group + "#" + strconv.Itoa(pairs[i].key.ordinal)
		p.FirstDifference = firstDifference(p.BaseSteps, p.OtherSteps)
		p.Changed = p.Base == nil || p.Other == nil || p.FirstDifference >= 0 || p.Base.Result != p.Other.Result
		end := maxComparedSteps
		if p.FirstDifference >= end {
			end = p.FirstDifference + 1 + stepsAfterDifference
		}
		p.StepsTruncated = len(p.BaseSteps) > end || len(p.OtherSteps) > end
		p.BaseSteps, p.OtherSteps = p.BaseSteps[:min(len(p.BaseSteps), end)], p.OtherSteps[:min(len(p.OtherSteps), end)]
		if p.Changed {
			changed++
		}
	}
	slices.SortFunc(pairs, func(a, b comparedPair) int {
		if a.pair.Changed != b.pair.Changed {
			if a.pair.Changed {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(a.key.group, b.key.group), cmp.Compare(a.key.ordinal, b.key.ordinal))
	})
	limit := f.Limit
	if limit <= 0 || limit > maxComparedPairs {
		limit = maxComparedPairs
	}
	out := app.CallComparison{BaseRunID: baseRunID, OtherRunID: otherRunID, Total: len(pairs), Changed: changed, Pairs: make([]app.CallPair, 0, min(len(pairs), limit))}
	for _, p := range pairs {
		if f.ChangedOnly && !p.pair.Changed {
			break
		}
		if len(out.Pairs) == limit {
			out.Truncated = true
			break
		}
		out.Pairs = append(out.Pairs, p.pair)
	}
	return out, nil
}

func firstDifference(a, b []string) int {
	n := min(len(a), len(b))
	for i := range n {
		if a[i] != b[i] {
			return i
		}
	}
	if len(a) == len(b) {
		return -1
	}
	return n
}

func (s *Store) comparedCalls(ctx context.Context, runID string) ([]comparedCall, error) {
	var outcome string
	var built bool
	err := s.db.QueryRowContext(ctx, `SELECT coalesce(outcome,''),calls_built FROM runs WHERE id=?`, runID).Scan(&outcome, &built)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("log run %s not found: %w", runID, err)
	}
	if err != nil {
		return nil, err
	}
	if outcome == "running" {
		return nil, fmt.Errorf("log run %s is still running; calls are compared after it finishes", runID)
	}
	if !built {
		if err = s.buildCallsLater(ctx, runID); err != nil {
			return nil, err
		}
	}
	calls, byID, err := s.keyedCalls(ctx, runID)
	if err != nil {
		return nil, err
	}
	return calls, s.callSteps(ctx, runID, calls, byID)
}

func (s *Store) keyedCalls(ctx context.Context, runID string) ([]comparedCall, map[string]int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+callColumns+` FROM calls WHERE run_id=? ORDER BY first_ts,sip_call_id`, runID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var calls []comparedCall
	byID := map[string]int{}
	ordinals := map[string]int{}
	for rows.Next() {
		var c comparedCall
		if err = rows.Scan(callFields(&c.call)...); err != nil {
			return nil, nil, err
		}
		instance := c.call.InstanceLabel
		if instance == "" {
			instance = c.call.InstanceID
		}
		group := instance + "|" + c.call.FromUser + "|" + c.call.ToUser
		ordinals[group]++
		c.key = callKey{group: group, ordinal: ordinals[group]}
		byID[c.call.SIPCallID] = len(calls)
		calls = append(calls, c)
	}
	return calls, byID, rows.Err()
}

func (s *Store) callSteps(ctx context.Context, runID string, calls []comparedCall, byID map[string]int) error {
	rows, err := s.db.QueryContext(ctx, `SELECT m.sip_call_id,coalesce(e.instance_id,''),coalesce(e.instance_label,''),m.direction,coalesce(m.method,''),coalesce(m.code,0),coalesce(m.cseq,0) FROM sip_messages m JOIN events e ON e.run_id=m.run_id AND e.seq=m.seq WHERE m.run_id=? AND m.sip_call_id!='' ORDER BY m.sip_call_id,m.seq`, runID)
	if err != nil {
		return err
	}
	defer rows.Close()
	names := map[stepName]string{}
	var current *comparedCall
	currentID := ""
	for rows.Next() {
		var id, instanceID string
		var name stepName
		var cseq int64
		if err = rows.Scan(&id, &instanceID, &name.instance, &name.direction, &name.method, &name.code, &cseq); err != nil {
			return err
		}
		if id != currentID {
			currentID, current = id, nil
			if i, ok := byID[id]; ok {
				current = &calls[i]
			}
		}
		if current == nil {
			continue
		}
		if name.instance == "" {
			name.instance = instanceID
		}
		block := current.block(name.instance, instanceID)
		step, ok := names[name]
		if !ok {
			step = name.instance + ": " + name.direction + " " + name.method
			if name.code > 0 {
				step = name.instance + ": " + name.direction + " " + strconv.Itoa(name.code)
			}
			names[name] = step
		}
		if n := len(block.steps); n > 0 && block.steps[n-1] == step && block.lastCSeq == cseq {
			continue
		}
		block.steps = append(block.steps, step)
		block.lastCSeq = cseq
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for i := range calls {
		calls[i].joinBlocks()
	}
	return nil
}

func (c *comparedCall) block(instance, instanceID string) *stepBlock {
	for i := range c.blocks {
		if b := &c.blocks[i]; b.instance == instance && b.instanceID == instanceID {
			return b
		}
	}
	c.blocks = append(c.blocks, stepBlock{instance: instance, instanceID: instanceID})
	return &c.blocks[len(c.blocks)-1]
}

func (c *comparedCall) joinBlocks() {
	slices.SortStableFunc(c.blocks, func(a, b stepBlock) int {
		return cmp.Or(cmp.Compare(a.instance, b.instance), cmp.Compare(a.instanceID, b.instanceID))
	})
	total := 0
	for _, b := range c.blocks {
		total += len(b.steps)
	}
	c.steps = make([]string, 0, total)
	for _, b := range c.blocks {
		c.steps = append(c.steps, b.steps...)
	}
	c.blocks = nil
}
