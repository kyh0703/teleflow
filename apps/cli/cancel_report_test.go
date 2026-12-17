package main

import (
	"fmt"
	"testing"
)

func TestCallArtifactVerifiedCancel(t *testing.T) {
	for _, size := range []int{0, reportCallLimit} {
		trace := &callTrace{keepSteps: true}
		defer trace.close()
		for i := range size {
			trace.observe(callSIPFixture(fmt.Sprint(i), "sent", "INVITE", "initial", "caller", "", 1, 0))
		}
		for _, id := range []string{"verified", "other"} {
			trace.observe(callSIPFixture(id, "sent", "INVITE", "initial", "caller", "", 1, 0))
			trace.observe(callSIPFixture(id, "sent", "CANCEL", "initial", "caller", "", 1, 0))
			trace.observe(callSIPFixture(id, "received", "CANCEL", "initial", "caller", "server", 1, 200))
			trace.observe(callSIPFixture(id, "received", "INVITE", "initial", "caller", "server", 1, 487))
			trace.observe(callSIPFixture(id, "sent", "ACK", "initial", "caller", "server", 1, 0))
		}
		trace.observe(map[string]any{"source": "action", "level": "info", "sipMessage": map[string]any{
			"method": "CANCEL", "callId": "verified", "direction": "received", "responseCode": 200,
		}})
		outcomes := make(map[string]string)
		_, err := trace.collect(func(c *capturedCall) error {
			if c.ID == "verified" && (c.Answered || c.FinalCode != 487 || c.seen != 5) {
				t.Errorf("cancel was answered or double counted: %+v", c)
			}
			outcomes[c.ID] = c.Status()
			return nil
		})
		if err != nil || outcomes["verified"] != "passed" || outcomes["other"] != "failed" {
			t.Fatalf("cancel proof lost across %d earlier calls: %q / %q; %v", size, outcomes["verified"], outcomes["other"], err)
		}
	}
}
