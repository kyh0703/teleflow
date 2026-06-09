package eventemitter

import (
	"testing"

	"teleflow/internal/adapters/execution/eventpayload"
	"teleflow/internal/core/execution/ports"
)

func TestEventPayloadMapsTypedActionLog(t *testing.T) {
	name, data := eventpayload.Payload(ports.ActionLogEvent{
		NodeID:     "node-1",
		InstanceID: "inst-1",
		Message:    "running",
		Level:      "info",
		Source:     "engine",
		Timestamp:  123,
		Sequence:   7,
		CallID:     "call-1",
	})

	if name != string(ports.EventActionLog) {
		t.Fatalf("event name = %q", name)
	}
	if data["nodeId"] != "node-1" || data["message"] != "running" || data["sequence"] != int64(7) {
		t.Fatalf("unexpected payload: %#v", data)
	}
}
