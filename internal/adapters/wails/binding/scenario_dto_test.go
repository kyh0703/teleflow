package binding

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"testing"

	scenariodomain "teleflow/internal/core/scenario/domain"
)

func TestScenarioDTOIncludesDigestOfStoredFlowBytes(t *testing.T) {
	flow := " { \"nodes\" : [], \"edges\" : [] } "
	scenario := newScenarioDTO(&scenariodomain.Scenario{FlowData: flow})
	if scenario.FlowData != flow {
		t.Fatalf("flow bytes changed: %q", scenario.FlowData)
	}
	sum := sha256.Sum256([]byte(flow))
	var serialized map[string]any
	if err := json.Unmarshal(mustMarshalScenarioDTO(t, scenario), &serialized); err != nil {
		t.Fatal(err)
	}
	if got := serialized["flow_sha256"]; got != hex.EncodeToString(sum[:]) {
		t.Fatalf("stored flow digest = %v, want %s", got, hex.EncodeToString(sum[:]))
	}
}

func mustMarshalScenarioDTO(t *testing.T, scenario *ScenarioDTO) []byte {
	t.Helper()
	data, err := json.Marshal(scenario)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
