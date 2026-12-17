package compiler

import (
	"encoding/json"
	"fmt"
)

func executableFlow(raw string) (FlowData, error) {
	var flow FlowData
	if err := json.Unmarshal([]byte(raw), &flow); err != nil {
		return flow, fmt.Errorf("failed to unmarshal flowData: %w", err)
	}
	var skipped map[string]string
	for _, node := range flow.Nodes {
		delete(node.Data, "editorNote")
		delete(node.Data, "editorLane")
		delete(node.Data, "editorPinned")
		value, ok := node.Data["disabled"]
		if !ok {
			continue
		}
		delete(node.Data, "disabled")
		if value == false {
			continue
		}
		if value != true || (node.Type != "event" && node.Type != "command") || node.ID == "" {
			return flow, fmt.Errorf("node %s: only command and event steps can be disabled", node.ID)
		}
		if skipped == nil {
			skipped = make(map[string]string)
		}
		skipped[node.ID] = ""
	}
	if len(skipped) == 0 {
		return flow, nil
	}
	nodes := flow.Nodes[:0]
	for _, node := range flow.Nodes {
		if _, disabled := skipped[node.ID]; !disabled {
			nodes = append(nodes, node)
		}
	}
	if len(nodes)+len(skipped) != len(flow.Nodes) {
		return flow, fmt.Errorf("disabled node has a duplicate ID")
	}
	flow.Nodes = nodes
	for _, edge := range flow.Edges {
		if next, ok := skipped[edge.Source]; ok {
			if next != "" || edge.Target == "" || edge.SourceHandle == "failure" || edge.Data["branchType"] == "failure" {
				return flow, fmt.Errorf("node %s: cannot bypass a branch", edge.Source)
			}
			skipped[edge.Source] = edge.Target
		}
	}
	resolved := make(map[string]string, len(skipped))
	var path []string
	for id := range skipped {
		next := id
		path = path[:0]
		for {
			if dest, ok := resolved[next]; ok {
				next = dest
				break
			}
			target, ok := skipped[next]
			if !ok {
				break
			}
			if len(path) >= len(skipped) {
				return flow, fmt.Errorf("node %s: cycle in disabled steps", id)
			}
			path = append(path, next)
			next = target
		}
		for _, step := range path {
			resolved[step] = next
		}
	}
	edges := flow.Edges[:0]
	for _, edge := range flow.Edges {
		if _, ok := skipped[edge.Source]; ok {
			continue
		}
		if target, ok := resolved[edge.Target]; ok {
			if target == "" {
				continue
			}
			edge.Target = target
		}
		edges = append(edges, edge)
	}
	flow.Edges = edges
	return flow, nil
}
