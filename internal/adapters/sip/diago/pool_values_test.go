package diago

import (
	"testing"

	"teleflow/internal/core/execution/domain"
)

func TestPoolValuesFillEveryStepOfOneCallOnly(t *testing.T) {
	expect := &GraphNode{ID: "menu", ExpectedDigit: "{{choice}}"}
	dtmf := &GraphNode{ID: "dtmf", Digits: "{{pin}}#", SuccessNext: expect}
	dial := &GraphNode{ID: "dial", Number: "9{{number}}", SuccessNext: dtmf, FailureNext: dtmf,
		SIPHeaders: []domain.SIPHeader{{Name: "X-Route", Value: "case-{{number}}"}}}
	expect.FailureNext = dial

	call := clonePoolChain(dial, "trunkPool", "", "pool-call-1")
	applyPoolValues(call, map[string]string{"number": "600", "pin": "1234", "choice": "2"})

	if call.Number != "9600" || call.SuccessNext.Digits != "1234#" || call.SuccessNext.SuccessNext.ExpectedDigit != "2" {
		t.Fatalf("call steps were not filled: %q %q %q", call.Number, call.SuccessNext.Digits, call.SuccessNext.SuccessNext.ExpectedDigit)
	}
	next := clonePoolChain(dial, "trunkPool", "", "pool-call-2")
	applyPoolValues(next, map[string]string{"number": "700"})
	if call.SIPHeaders[0].Value != "case-600" || next.SIPHeaders[0].Value != "case-700" || dial.SIPHeaders[0].Value != "case-{{number}}" {
		t.Fatal("pool header substitution crossed call or template boundaries")
	}
	if dial.Number != "9{{number}}" || dtmf.Digits != "{{pin}}#" || expect.ExpectedDigit != "{{choice}}" {
		t.Fatal("filling one call changed the chain shared by later calls")
	}
}
