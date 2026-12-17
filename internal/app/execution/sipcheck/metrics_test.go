package sipcheck

import "testing"

func TestPerformanceGatesUseTransactionsAndUniqueInvites(t *testing.T) {
	gates, err := ParseGates("asr>=75, p95<=100")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker(nil, false)
	for _, row := range []struct {
		callID, branch, direction string
		seq                       uint32
		tagged                    bool
		code                      int
		ms                        int64
	}{
		{"one", "a", "sent", 1, false, 0, 1000},
		{"one", "a", "sent", 1, false, 0, 1020},
		{"one", "a", "received", 1, false, 180, 1030},
		{"one", "a", "received", 1, false, 401, 1050},
		{"one", "b", "sent", 2, false, 0, 1060},
		{"one", "b", "received", 2, false, 200, 1100},
		{"one", "b", "received", 2, false, 200, 1110},
		{"two", "c", "sent", 1, false, 0, 1200},
		{"two", "c", "received", 1, false, 486, 1330},
		{"two", "d", "sent", 2, true, 0, 1350},
		{"two", "d", "received", 2, true, 200, 1370},
		{"unsolicited", "z", "received", 1, false, 200, 1350},
	} {
		kind := "request"
		if row.code != 0 {
			kind = "response"
		}
		tracker.Observe(map[string]any{"source": "sip", "instanceId": "ua", "timestamp": row.ms, "sipMessage": map[string]any{
			"method": "INVITE", "messageType": kind, "direction": row.direction, "callId": row.callID, "branch": row.branch,
			"responseCode": row.code, "cseq": row.seq, "inDialog": row.tagged,
		}})
	}
	result := tracker.Finish("completed", "", gates)
	if result.Passed || result.Metrics.Attempted != 2 || result.Metrics.Answered != 1 || result.Metrics.ResponseSamples != 4 {
		t.Fatalf("unexpected result: %+v", result)
	}
	if result.Metrics.ASR == nil || *result.Metrics.ASR != 50 || result.Metrics.P95 == nil || *result.Metrics.P95 != 130 {
		t.Fatalf("unexpected metrics: %+v", result.Metrics)
	}
	if len(result.Gates) != 2 || result.Gates[0].Passed || result.Gates[1].Passed {
		t.Fatalf("unexpected gate verdict: %+v", result.Gates)
	}
}

func TestPerformanceGatesFailWithoutEligibleSamples(t *testing.T) {
	gates, err := ParseGates("asr>=0,p95<=100")
	if err != nil {
		t.Fatal(err)
	}
	result := NewTracker(nil, false).Finish("completed", "", gates)
	if result.Passed || len(result.Gates) != 2 || result.Gates[0].Actual != nil || result.Gates[1].Actual != nil {
		t.Fatalf("no eligible samples cannot meet a threshold: %+v", result)
	}
}
