package compiler

import (
	"strings"
	"testing"
)

func TestParseScenarioRejectsUnknownDTMFTransports(t *testing.T) {
	for _, node := range []string{
		`{"id":"send","type":"command","data":{"sipInstanceId":"lab","command":"SendDTMF","digits":"1","dtmfMode":"auto"}}`,
		`{"id":"receive","type":"event","data":{"sipInstanceId":"lab","event":"DtmfReceived","dtmfMode":1}}`,
	} {
		if _, err := ParseScenario(`{"nodes":[{"id":"lab","type":"sipInstance","data":{"dn":"100"}},` + node + `]}`); err == nil || !strings.Contains(err.Error(), "dtmfMode") {
			t.Fatalf("expected unsupported DTMF transport error, got %v", err)
		}
	}
}
