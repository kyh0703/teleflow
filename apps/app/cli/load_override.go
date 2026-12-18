package main

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

func prepareLoad(scenario *scenariodomain.Scenario, opts loadOptions) (string, error) {
	runnable, err := compiler.FilterRunnableFlowData(scenario.FlowData)
	if err != nil {
		return "", errors.New("invalid scenario flow JSON")
	}
	graph, err := compiler.ParseScenario(runnable)
	if err != nil {
		if opts.holdTime != 0 {
			return "", errors.New("cannot apply --hold-time: scenario failed validation; check call paths and CSV inputs")
		}
		return "", errors.New("scenario failed validation; check the runnable flow and CSV inputs")
	}
	changePool := opts.cps != 0 || opts.maxCall != 0 || opts.concurrency != 0 || opts.duration != 0
	poolID, err := selectLoadPool(graph, opts, changePool)
	if err != nil {
		return "", err
	}
	if !changePool && opts.holdTime == 0 {
		return poolID, nil
	}

	var flow map[string]any
	dec := json.NewDecoder(strings.NewReader(scenario.FlowData))
	dec.UseNumber()
	if err := dec.Decode(&flow); err != nil {
		return "", errors.New("invalid scenario flow JSON")
	}
	if changePool {
		data, err := loadNodeData(flow, poolID)
		if err != nil {
			return "", err
		}
		if opts.cps != 0 {
			data["cps"] = opts.cps
		}
		if opts.maxCall != 0 {
			data["maxCall"] = opts.maxCall
		}
		if opts.concurrency != 0 {
			data["concurrencyCall"] = opts.concurrency
		}
		if opts.duration != 0 {
			plan, _ := data["loadPlan"].(map[string]any)
			if plan == nil {
				plan = make(map[string]any)
				data["loadPlan"] = plan
			}
			plan["durationSeconds"] = int(opts.duration / time.Second)
		}
	}
	if opts.holdTime != 0 {
		holdID, err := loadHoldNode(graph, poolID, flow)
		if err != nil {
			return "", err
		}
		data, err := loadNodeData(flow, holdID)
		if err != nil {
			return "", err
		}
		data["timeout"] = opts.holdTime.Milliseconds()
	}
	payload, err := json.Marshal(flow)
	if err != nil {
		return "", errors.New("could not encode the modified scenario flow")
	}
	scenario.FlowData = string(payload)
	return poolID, nil
}

func selectLoadPool(graph *domain.ExecutionGraph, opts loadOptions, changePool bool) (string, error) {
	var selected *domain.InstanceChain
	var nonPool bool
	for id, chain := range graph.Instances {
		if chain.Pool == nil {
			nonPool = true
			continue
		}
		if chain.Pool.PoolRole == domain.PoolRoleUAS && (changePool || opts.holdTime != 0) {
			continue
		}
		if len(chain.StartNodes) == 0 || opts.poolID != "" && opts.poolID != id {
			continue
		}
		if selected != nil {
			return "", errors.New("multiple runnable pools; choose one with --pool ID")
		}
		selected = chain
	}
	if selected == nil {
		if opts.poolID != "" {
			return "", errors.New("--pool must identify a runnable pool in the scenario")
		}
		if !nonPool || changePool {
			return "", errors.New("--cps, --max-call, --concurrency and --duration require a runnable pool")
		}
		return "", nil
	}
	if strings.TrimSpace(selected.Config.ID) == "" {
		return "", errors.New("runnable pool requires a nonempty ID")
	}
	pool := selected.Pool
	if pool.LoadPlan != nil && len(pool.LoadPlan.Stages) != 0 && (opts.cps != 0 || opts.concurrency != 0) {
		return "", errors.New("--cps and --concurrency cannot override a staged load plan")
	}
	if opts.maxCall != 0 && selected.ValidateTotal(opts.maxCall) != nil {
		return "", errors.New("--max-call exceeds the pool limit or conflicts with CSV or SIP header values")
	}
	if opts.concurrency > pool.MaxConcurrency {
		return "", errors.New("--concurrency exceeds the pool limit; check CSV rows and incoming number matching")
	}
	return selected.Config.ID, nil
}

func loadHoldNode(graph *domain.ExecutionGraph, poolID string, flow map[string]any) (string, error) {
	var connected, hold *domain.GraphNode
	ambiguous := errors.New("--hold-time requires one unambiguous call hold; found multiple paths")
	for id, chain := range graph.Instances {
		if poolID != "" && id != poolID || poolID == "" && chain.Pool != nil {
			continue
		}
		for _, start := range chain.StartNodes {
			for node := start; node != nil; node = node.SuccessNext {
				if !startsTimedHold(node) {
					continue
				}
				if hold != nil {
					return "", ambiguous
				}
				connected, hold = node, node.SuccessNext
			}
		}
	}
	if hold == nil {
		return "", errors.New("--hold-time requires a Timeout or looping PlayAudio directly after Connected or Answer, followed by Release or the end of the chain")
	}
	incoming, success := 0, 0
	edges, _ := loadField(flow, "edges").([]any)
	for _, edge := range edges {
		if loadField(edge, "target") == hold.ID {
			incoming++
		}
		if loadField(edge, "source") == connected.ID {
			data, _ := loadField(edge, "data").(map[string]any)
			if loadField(edge, "sourceHandle") != "failure" && data["branchType"] != "failure" {
				success++
			}
		}
	}
	if incoming != 1 || success != 1 {
		return "", ambiguous
	}
	return hold.ID, nil
}

func startsTimedHold(node *domain.GraphNode) bool {
	if node.Event != string(domain.SIPEventConnected) && node.Command != string(domain.SIPCommandAnswer) {
		return false
	}
	hold := node.SuccessNext
	if hold == nil || hold.CallID != node.CallID {
		return false
	}
	loop := hold.Command == string(domain.SIPCommandPlayAudio) && hold.Data["playbackMode"] == domain.PlaybackLoop
	if !loop && hold.Event != string(domain.SIPEventTimeout) {
		return false
	}
	end := hold.SuccessNext
	return end == nil || end.Command == string(domain.SIPCommandRelease) && end.CallID == hold.CallID
}

func loadNodeData(flow map[string]any, id string) (map[string]any, error) {
	nodes, _ := loadField(flow, "nodes").([]any)
	var data map[string]any
	for _, node := range nodes {
		if loadField(node, "id") != id {
			continue
		}
		if data != nil {
			return nil, errors.New("cannot apply overrides to a scenario with duplicate node IDs")
		}
		data, _ = loadField(node, "data").(map[string]any)
		if data == nil || id == "" {
			return nil, errors.New("scenario override requires an identifiable node with data")
		}
	}
	if data == nil {
		return nil, errors.New("scenario override target not found")
	}
	return data, nil
}

func loadField(object any, name string) any {
	fields, _ := object.(map[string]any)
	var result any
	for key, value := range fields {
		if strings.EqualFold(key, name) {
			if result != nil {
				return nil
			}
			result = value
		}
	}
	return result
}
