package sipcheck

import (
	"net/netip"
	"testing"

	"teleflow/internal/core/execution/ports"
)

type observedTLSStream struct {
	closed bool
}

func (s *observedTLSStream) IsClosed() bool { return s.closed }

func TestTLSReconnectGateSeparatesInstancesAndPeers(t *testing.T) {
	gates, err := ParseGates("tls-reconnects>=1,tls-reconnects>=2")
	if err != nil {
		t.Fatal(err)
	}
	checker := NewRunChecker(nil, gates, false)
	connections := ports.TLSConnectionsFrom(checker.WithContext(t.Context()))
	first := netip.MustParseAddrPort("127.0.0.1:5061")
	second := netip.MustParseAddrPort("127.0.0.1:5062")
	a, b, c := new(observedTLSStream), new(observedTLSStream), new(observedTLSStream)
	connections.Observe("ua", first, a)
	connections.Observe("ua", first, a)
	a.closed = true
	connections.Observe("ua", second, b)
	connections.Observe("other", first, c)
	result := checker.Finish("completed", "", nil)
	if result.Passed || result.Gates[0].Actual == nil || *result.Gates[0].Actual != 0 {
		t.Fatalf("unrelated streams counted as recovery: %+v", result.Gates)
	}
	replacement := new(observedTLSStream)
	connections.Observe("ua", first, replacement)
	connections.Observe("ua", first, replacement)
	result = checker.Finish("completed", "", nil)
	if !result.Gates[0].Passed || result.Gates[1].Passed || *result.Gates[0].Actual != 1 {
		t.Fatalf("expected one replacement, not two uses: %+v", result.Gates)
	}
}

func TestTLSReconnectGateRequiresTransportEvidence(t *testing.T) {
	gates, err := ParseGates("tls-reconnects>=1")
	if err != nil {
		t.Fatal(err)
	}
	checker := NewRunChecker(nil, gates, true)
	checker.WithContext(t.Context())
	observeSequenceMessage(checker.tracker, "pbx", "invite", "sent", "INVITE", "b", "", 1, 0, 1)
	observeSequenceMessage(checker.tracker, "pbx", "invite", "received", "INVITE", "b", "t", 1, 200, 1000)
	result := checker.Finish("completed", "", nil)
	if result.Passed || len(result.Gates) != 1 || result.Gates[0].Actual != nil || result.Gates[0].Reason == "" {
		t.Fatalf("SIP success alone cannot prove TLS recovery: %+v", result.Gates)
	}
	for _, raw := range []string{"tls-reconnects>=0", "tls-reconnects>=0.5", "tls-reconnects>=-1", "tls-reconnects<=1", "tls-reconnects>=NaN"} {
		if _, err := ParseGates(raw); err == nil {
			t.Errorf("accepted non-positive or invalid recovery threshold %s", raw)
		}
	}
}
