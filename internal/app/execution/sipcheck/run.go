package sipcheck

import (
	"context"
	"slices"
	"strings"

	"teleflow/internal/core/execution/ports"
)

type RunChecker struct {
	tracker *Tracker
	gates   []Gate
	pools   map[string]ports.PoolLoadSample
}

func NewRunChecker(expectations []Expectation, gates []Gate, captureEvidence bool) *RunChecker {
	return &RunChecker{tracker: NewTracker(expectations, captureEvidence), gates: gates}
}

func (c *RunChecker) WithContext(ctx context.Context) context.Context {
	expectations := c.tracker.expectations
	for _, gate := range c.gates {
		if gate.Metric == "tls-reconnects" {
			c.tracker.metrics.tlsConnections = new(ports.TLSConnections)
			ctx = ports.WithTLSConnections(ctx, c.tracker.metrics.tlsConnections)
			break
		}
	}
	if RequiresEarlyMedia(expectations) {
		ctx = ports.WithEarlyMediaChecks(ctx)
	}
	if RequiresLinkMarkers(expectations) {
		ctx = ports.WithLinkMarkers(ctx)
	}
	if RequiresConnectedAudio(expectations) {
		ctx = ports.WithConnectedAudioChecks(ctx)
	}
	if RequiresResumeAudio(expectations) {
		ctx = ports.WithResumeAudioChecks(ctx)
	}
	if RequiresTransferChecks(expectations) {
		ctx = ports.WithTransferChecks(ctx)
	}
	if RequiresRingGroupChecks(expectations) {
		ctx = ports.WithRingGroupChecks(ctx)
	}
	if RequiresPRACKChecks(expectations) {
		ctx = ports.WithPRACKChecks(ctx)
	}
	if RequiresSessionTimerChecks(expectations) {
		ctx = ports.WithSessionTimerChecks(ctx)
	}
	if RequiresRoutingHeaderChecks(expectations) {
		ctx = ports.WithRoutingHeaderChecks(ctx)
	}
	if RequiresNATChecks(expectations) {
		ctx = ports.WithNATChecks(ctx)
	}
	return ctx
}

func (c *RunChecker) Observe(name string, data map[string]any) {
	switch name {
	case ports.EventActionLog, ports.EventRTPQuality, ports.EventEarlyMedia, ports.EventDialogSelected:
		c.tracker.Observe(data)
	case ports.EventPoolLoad:
		sample, ok := data["sample"].(ports.PoolLoadSample)
		if !ok || !sample.Final {
			return
		}
		previous, exists := c.pools[sample.PoolID]
		complete := sample.Planned > 0 || sample.LoadMeasured
		if !complete && (sample.Started == 0 || exists && (previous.Planned > 0 || previous.LoadMeasured)) {
			return
		}
		if c.pools == nil {
			c.pools = make(map[string]ports.PoolLoadSample)
		}
		c.pools[sample.PoolID] = sample
	}
}

func (c *RunChecker) Finish(execution, reason string, observe func(CallFailure)) Result {
	result := c.tracker.FinishWithCallFailures(execution, reason, c.gates, observe)
	if len(c.pools) != 0 {
		result.Metrics.Pools = make([]ports.PoolLoadSample, 0, len(c.pools))
		for _, pool := range c.pools {
			result.Metrics.Pools = append(result.Metrics.Pools, pool)
		}
		slices.SortFunc(result.Metrics.Pools, func(a, b ports.PoolLoadSample) int {
			return strings.Compare(a.PoolID, b.PoolID)
		})
	}
	return result
}
