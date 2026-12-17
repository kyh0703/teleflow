package testhistory

import (
	"encoding/json"
	"strings"
	"teleflow/internal/app/execution/sipcheck"
	"testing"
)

func TestVerdictPreservesExecutionFailureReason(t *testing.T) {
	verdict := FromResult(sipcheck.Result{Execution: "failed", Error: "remote endpoint unavailable"})
	data, err := json.Marshal(verdict)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"error":"remote endpoint unavailable"`) {
		t.Fatalf("failure reason lost: %s", data)
	}
}
