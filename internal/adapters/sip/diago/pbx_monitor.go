package diago

import (
	"context"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func registrarOptions(ctx context.Context, client *sipgo.Client, origin *sip.Request) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	req := sip.NewRequest(sip.OPTIONS, origin.Recipient)
	req.SetTransport(origin.Transport())
	res, err := client.Do(ctx, req)
	if err != nil {
		return 0, err
	}
	return res.StatusCode, nil
}

func optionsFailed(code int) bool {
	return code == 0 || code == sip.StatusRequestTimeout || code >= 500 && code != sip.StatusNotImplemented
}

func (t *managedRegisterTransaction) startMonitor(ctx context.Context, config *SipInstanceConfig, role string, emit func(map[string]any), wan *wanAdvertisement) func() {
	ctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	interval := time.Duration(config.MonitorIntervalSeconds) * time.Second
	client, origin := t.client, t.origin
	port := origin.Recipient.Port
	if port == 0 {
		port = sip.DefaultPort(origin.Transport())
	}
	go func() {
		defer close(done)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		failures := 0
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
			if wan != nil {
				if _, _, current := wan.load(); current != nil {
					client = current
				}
			}
			start := time.Now()
			attempt, stop := context.WithTimeout(ctx, min(interval, registrarProbeTimeout))
			code, err := registrarOptions(attempt, client, origin)
			stop()
			if ctx.Err() != nil {
				return
			}
			now := time.Now()
			status := "ok"
			if err != nil || optionsFailed(code) {
				failures++
				status = "warning"
				if failures >= config.MonitorFailureLimit {
					status = "failed"
				}
			} else if failures != 0 {
				failures = 0
				status = "recovered"
			}
			if emit != nil {
				emit(map[string]any{
					"instanceId": t.instanceID, "role": role, "host": origin.Recipient.Host, "port": port,
					"timestamp": now.UnixMilli(), "rttMs": now.Sub(start).Milliseconds(), "code": code,
					"failures": failures, "limit": config.MonitorFailureLimit, "interval": config.MonitorIntervalSeconds,
					"status": status,
				})
			}
		}
	}()
	return func() {
		cancel()
		<-done
	}
}
