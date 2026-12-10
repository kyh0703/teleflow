package compiler

import (
	"strings"
	"testing"
)

func TestIVRIncomingRejectsMissingDtmfWitness(t *testing.T) {
	_, err := ParseScenario(`{"nodes":[{"id":"callee","type":"trunk","data":{}},{"id":"observe","type":"event","data":{"event":"Incoming","sipInstanceId":"callee","afterDtmfNodeId":"missing","calledNumber":"4200"}}]}`)
	if err == nil || !strings.Contains(err.Error(), "afterDtmfNodeId") {
		t.Fatalf("expected invalid DTMF witness rejection, got %v", err)
	}
}

func TestIncomingRejectsInvalidFailoverWitness(t *testing.T) {
	_, err := ParseScenario(`{"nodes":[{"id":"callee","type":"trunk","data":{}},{"id":"observe","type":"event","data":{"event":"Incoming","sipInstanceId":"callee","afterSignalNodeId":"missing","minSignalDelayMs":5000}}]}`)
	if err == nil || !strings.Contains(err.Error(), "afterSignalNodeId") {
		t.Fatalf("expected invalid failover witness rejection, got %v", err)
	}
}
