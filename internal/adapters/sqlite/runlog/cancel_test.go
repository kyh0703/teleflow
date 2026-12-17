package runlog

import (
	"testing"
	"time"

	app "teleflow/internal/app/runlog"
)

func TestCallSummaryDistinguishesVerifiedCancel(t *testing.T) {
	s := openTemp(t)
	r := app.Run{ID: "replay", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.Start(r)
	var seq int64
	for _, id := range []string{"cancelled", "unconfirmed"} {
		for _, message := range []wire{
			{direction: "sent", method: "INVITE"}, {direction: "sent", method: "CANCEL"},
			{direction: "received", method: "CANCEL", code: 200}, {direction: "received", method: "INVITE", code: 487},
			{direction: "sent", method: "ACK"},
		} {
			seq++
			message.callID = id
			appendWire(s, r.ID, seq, r.StartedAt+seq, message)
		}
	}
	marker, _ := app.FromPayload(r.ID, "scenario:action-log", map[string]any{
		"sequence": seq + 1, "message": "verified", "source": "action", "level": "info",
		"sipMessage": map[string]any{"method": "CANCEL", "responseCode": 200, "callId": "cancelled", "direction": "received"},
	})
	s.Append(marker)
	r.Outcome = "completed"
	s.Finish(r, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	calls := callsByID(t, s, r.ID, app.CallFilter{})
	if got := calls["cancelled"]; got.Result != "passed" || got.FinalCode != 487 || got.Messages != 5 {
		t.Fatalf("verified cancellation counted as failed or duplicate: %+v", got)
	}
	if calls["unconfirmed"].Result != "failed" {
		t.Fatalf("unverified INVITE 487 should not pass: %+v", calls["unconfirmed"])
	}
}
