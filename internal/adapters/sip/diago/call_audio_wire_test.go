package diago

import (
	"context"
	"errors"
	"testing"
	"time"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
)

func TestCallAudioVerdictOnWire(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name, incoming string
		both           bool
	}{{"two-way", "audible", true}, {"one-way", "no-rtp", false}} {
		t.Run(tc.name, func(t *testing.T) {
			var rules []sipcheck.Expectation
			for _, raw := range []string{
				"CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO",
				"CALL RX INVITE -> TX INVITE=200 -> RX ACK -> RX AUDIO",
			} {
				rule, err := sipcheck.Parse(raw)
				if err != nil {
					t.Fatal(err)
				}
				rules = append(rules, rule)
			}
			checker := sipcheck.NewRunChecker(rules, nil, true)
			ctx, cancel := context.WithTimeout(checker.WithContext(t.Context()), 3*time.Second)
			defer cancel()
			ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
				SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}},
				SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMU"}})
			ex.engine.executor = ex
			connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
			measure := func(instance string) error {
				return ex.executeTimeout(ctx, instance, &GraphNode{
					ID: "measure", CallID: "primary", Data: map[string]any{"measureRtp": true},
				}, 140*time.Millisecond)
			}
			captured := make(chan error, 2)
			go func() { captured <- measure("caller") }()
			go func() { captured <- measure("receiver") }()
			sent := sendDuringConnectedMeasurement(t, func() error {
				var mediaErr error
				if tc.both {
					mediaErr = writeConnectedTestRTP(ex.sessions.dialogMedia("caller", "primary"), []byte{1, 2, 3})
				}
				return errors.Join(mediaErr, writeConnectedTestRTP(ex.sessions.dialogMedia("receiver", "primary"), []byte{1, 2, 3}))
			})
			if err := errors.Join(<-captured, <-captured); err != nil {
				t.Fatal(err)
			}
			sent()
			for _, name := range []string{ports.EventActionLog, ports.EventDialogSelected, ports.EventRTPQuality} {
				for _, event := range events.GetEventsByName(name) {
					checker.Observe(name, event.Data)
				}
			}
			result := checker.Finish("completed", "", nil)
			if result.Passed != tc.both || len(result.CallChecks) != 2 {
				t.Fatalf("unexpected wire verdict: %+v", result.CallChecks)
			}
			for i, want := range []struct{ instance, status string }{{"caller", "audible"}, {"receiver", tc.incoming}} {
				check := result.CallChecks[i]
				if check.Calls != 1 || len(check.Audio) != 1 || check.Audio[0].Instance != want.instance || check.Audio[0].Audio.Status != want.status {
					t.Fatalf("expected %s receive status %s: %+v", want.instance, want.status, check)
				}
				t.Logf("%s receive: %s", want.instance, check.Audio[0].Audio.Status)
			}
		})
	}
}
