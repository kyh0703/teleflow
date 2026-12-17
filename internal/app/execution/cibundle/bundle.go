package cibundle

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"unicode/utf8"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

const (
	version        = 1
	maxBundleBytes = 4 << 20
)

var errMalformedBundle = errors.New("invalid CI bundle JSON: expected one versioned scenario with known, unique fields")

type Bundle struct {
	Expectations []string
	Gate         string
	scenario     portableScenario
	inputs       []input
}

type document struct {
	Version      int              `json:"version"`
	Scenario     portableScenario `json:"scenario"`
	Expectations []string         `json:"expectations,omitempty"`
	Gate         string           `json:"gate,omitempty"`
	Inputs       []input          `json:"inputs,omitempty"`
}

type portableScenario struct {
	ID        string       `json:"id"`
	Name      string       `json:"name"`
	Flow      portableFlow `json:"flow"`
	LocalOnly bool         `json:"localOnly,omitempty"`
}

func Export(scenario scenariodomain.Scenario, expectations []string, gate string) (Bundle, error) {
	return exportScenario(scenario, expectations, gate, false)
}

func exportScenario(scenario scenariodomain.Scenario, expectations []string, gate string, localOnly bool) (Bundle, error) {
	if err := validateRules(expectations, gate); err != nil {
		return Bundle{}, err
	}
	if len(scenario.FlowData) > maxBundleBytes {
		return Bundle{}, errors.New("scenario flow exceeds the 4 MiB CI bundle limit")
	}
	filtered, err := compiler.FilterRunnableFlowData(scenario.FlowData)
	if err != nil {
		return Bundle{}, errors.New("scenario flow is not valid graph JSON")
	}
	var source domain.FlowData
	if err := json.Unmarshal([]byte(filtered), &source); err != nil {
		return Bundle{}, errors.New("scenario flow is not valid graph JSON")
	}
	flow := projectTopology(source)
	if err := flow.validateTopology(); err != nil {
		return Bundle{}, err
	}
	var inputs []input
	for i, node := range source.Nodes {
		data, err := projectNodeData(node, i+1)
		if err != nil {
			return Bundle{}, err
		}
		flow.Nodes[i].Data = data
		for _, spec := range inputSpecs {
			allowed, required := spec.mode(flow.Nodes[i])
			if allowed && (required || presentString(node.Data[spec.field])) {
				inputs = append(inputs, spec.binding(i+1))
				if !required {
					flow.Nodes[i].RunnerInputs = append(flow.Nodes[i].RunnerInputs, spec.role)
				}
			}
		}
	}
	graph, err := compiler.ParseScenario(filtered)
	if err != nil {
		return Bundle{}, errors.New("scenario failed compiler validation; check the runnable flow in Teleflow")
	}
	if localOnly && graph.ValidateLocalOnly() != nil {
		return Bundle{}, errors.New("local-only scenario must use in-scenario loopback peers and supported commands")
	}
	return Bundle{
		Expectations: slices.Clone(expectations),
		Gate:         gate,
		scenario:     portableScenario{ID: scenario.ID, Name: scenario.Name, Flow: flow, LocalOnly: localOnly},
		inputs:       inputs,
	}, nil
}

func Decode(r io.Reader) (Bundle, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxBundleBytes+1))
	if err != nil {
		return Bundle{}, errors.New("could not read CI bundle")
	}
	if len(data) > maxBundleBytes {
		return Bundle{}, errors.New("CI bundle exceeds the 4 MiB limit")
	}
	if !utf8.Valid(data) || !uniqueJSONObject(data) {
		return Bundle{}, errMalformedBundle
	}
	var doc document
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&doc); err != nil {
		return Bundle{}, errMalformedBundle
	}
	if doc.Version != version {
		return Bundle{}, errors.New("unsupported CI bundle version; export the scenario with this version of Teleflow")
	}
	if err := validateRules(doc.Expectations, doc.Gate); err != nil {
		return Bundle{}, err
	}
	if err := doc.Scenario.Flow.validateTopology(); err != nil {
		return Bundle{}, err
	}
	for i, node := range doc.Scenario.Flow.Nodes {
		if err := validateNodeData(node, i+1); err != nil {
			return Bundle{}, err
		}
	}
	if err := validateInputs(doc.Scenario.Flow.Nodes, doc.Inputs); err != nil {
		return Bundle{}, err
	}
	return Bundle{Expectations: doc.Expectations, Gate: doc.Gate, scenario: doc.Scenario, inputs: doc.Inputs}, nil
}

func (b Bundle) Write(w io.Writer) error {
	if err := b.validateRules(); err != nil {
		return err
	}
	data, err := json.MarshalIndent(document{
		Version: version, Scenario: b.scenario, Expectations: b.Expectations, Gate: b.Gate, Inputs: b.inputs,
	}, "", "  ")
	if err != nil {
		return errors.New("could not encode CI bundle")
	}
	if len(data)+1 > maxBundleBytes {
		return errors.New("CI bundle exceeds the 4 MiB limit")
	}
	data = append(data, '\n')
	n, err := w.Write(data)
	if err != nil {
		return fmt.Errorf("write CI bundle: %w", err)
	}
	if n != len(data) {
		return io.ErrShortWrite
	}
	return nil
}

func (b Bundle) Resolve(lookup func(string) (string, bool)) (scenariodomain.Scenario, error) {
	if err := b.validateRules(); err != nil {
		return scenariodomain.Scenario{}, err
	}
	flow := b.scenario.Flow.compilerFlow(b.inputs)
	for _, input := range b.inputs {
		value, err := input.resolve(lookup)
		if err != nil {
			return scenariodomain.Scenario{}, err
		}
		flow.Nodes[input.Node-1].Data[inputSpecFor(input.Role).field] = value
	}
	payload, err := json.Marshal(flow)
	if err != nil {
		return scenariodomain.Scenario{}, errors.New("could not prepare resolved CI scenario")
	}
	flowData := string(payload)
	graph, err := compiler.ParseScenario(flowData)
	if err != nil {
		if len(b.inputs) != 0 {
			return scenariodomain.Scenario{}, errors.New("resolved scenario failed compiler validation; check the runnable flow and runner inputs, including CSV columns and rows")
		}
		return scenariodomain.Scenario{}, errors.New("resolved scenario failed compiler validation; check the runnable flow")
	}
	if b.scenario.LocalOnly && graph.ValidateLocalOnly() != nil {
		return scenariodomain.Scenario{}, errors.New("resolved scenario violates local-only loopback restrictions")
	}
	return scenariodomain.Scenario{ID: b.scenario.ID, Name: b.scenario.Name, FlowData: flowData}, nil
}

func (b Bundle) validateRules() error {
	if len(b.scenario.Flow.Nodes) == 0 {
		return errors.New("CI bundle has no runnable scenario")
	}
	return validateRules(b.Expectations, b.Gate)
}

func validateRules(expectations []string, gate string) error {
	for i, rule := range expectations {
		if _, err := sipcheck.Parse(rule); err != nil {
			return fmt.Errorf("invalid SIP expectation %d; check the sipcheck rule syntax", i+1)
		}
	}
	gates, err := sipcheck.ParseGates(gate)
	if err != nil {
		return errors.New("invalid SIP gate; use asr>=PERCENT, p95<=MS, loss<=PERCENT, jitter<=MS, mos>=SCORE, problems<=COUNT, or tls-reconnects>=COUNT")
	}
	if len(expectations) == 0 && len(gates) == 0 {
		return errors.New("CI bundle requires at least one SIP expectation or metric threshold")
	}
	return nil
}

func uniqueJSONObject(data []byte) bool {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	first, err := dec.Token()
	return err == nil && first == json.Delim('{') && consumeJSONContainer(dec, '{', 1) && hasJSONEnd(dec)
}

func hasJSONEnd(dec *json.Decoder) bool {
	_, err := dec.Token()
	return err == io.EOF
}

func consumeJSONContainer(dec *json.Decoder, start json.Delim, depth int) bool {
	if depth > 12 {
		return false
	}
	var fields map[string]struct{}
	if start == '{' {
		fields = make(map[string]struct{})
	}
	for dec.More() {
		if fields != nil {
			key, err := dec.Token()
			name, ok := key.(string)
			if err != nil || !ok || strings.IndexFunc(name, func(r rune) bool { return r > 127 }) >= 0 {
				return false
			}
			name = strings.ToLower(name)
			if _, exists := fields[name]; exists {
				return false
			}
			fields[name] = struct{}{}
		}
		token, err := dec.Token()
		if err != nil {
			return false
		}
		if delim, ok := token.(json.Delim); ok && !consumeJSONContainer(dec, delim, depth+1) {
			return false
		}
	}
	_, err := dec.Token()
	return err == nil
}
