package main

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type liveCall struct {
	invite atomic.Int32
	legs   atomic.Pointer[[]liveLeg]
}

type liveLeg struct {
	instance       string
	traffic        bool
	sent, received uint64
	lastRX, gapMS  int64
	rxStatus       string
	quality        rtpquality.Sample
}

func (m *liveMonitor) observeCall(name string, data map[string]any) {
	if m.poolID != "" {
		return
	}
	var quality rtpquality.Sample
	switch name {
	case ports.EventActionLog:
		if data["source"] != "sip" || data["scenarioCleanup"] == true {
			return
		}
		msg, _ := data["sipMessage"].(map[string]any)
		if msg["method"] == "INVITE" && msg["messageType"] == "response" && msg["unparsed"] != true {
			if code, ok := msg["responseCode"].(int); ok && code >= 100 && code <= 699 {
				m.call.invite.Store(int32(code))
			}
		}
		return
	case ports.EventRTPQuality, ports.EventRTPTrend:
		key := "rtpQuality"
		if name == ports.EventRTPTrend {
			key = "rtpTrend"
		}
		var ok bool
		if quality, ok = data[key].(rtpquality.Sample); !ok {
			return
		}
	case ports.EventRTPTraffic:
	default:
		return
	}
	id, _ := data["instanceId"].(string)
	for {
		prev := m.call.legs.Load()
		var legs []liveLeg
		if prev != nil {
			legs = slices.Clone(*prev)
		}
		i := slices.IndexFunc(legs, func(l liveLeg) bool { return l.instance == id })
		if i == -1 {
			i = len(legs)
			legs = append(legs, liveLeg{instance: id})
		}
		if name == ports.EventRTPTraffic {
			legs[i].observeTraffic(data)
		} else {
			legs[i].quality = quality
		}
		if m.call.legs.CompareAndSwap(prev, &legs) {
			return
		}
	}
}

func (l *liveLeg) observeTraffic(data map[string]any) {
	at, _ := data["timestamp"].(int64)
	received, _ := data["received"].(uint64)
	l.traffic = true
	l.sent, _ = data["sent"].(uint64)
	l.gapMS, l.rxStatus = 0, ""
	switch {
	case data["rxEnabled"] != true:
		l.lastRX, l.rxStatus = 0, "RX disabled"
	case data["rxActive"] != true:
		l.lastRX, l.rxStatus = 0, "RX not monitored"
	case l.lastRX == 0 || received != l.received:
		l.lastRX = at
	default:
		l.gapMS = at - l.lastRX
	}
	if l.rxStatus == "" && data["warnRtp"] != false && (l.gapMS >= 1000 || data["final"] == true && received == 0 && l.sent > 0) {
		l.rxStatus = "no RX"
	}
	l.received = received
}

func (c *liveCall) summary(state string, elapsed time.Duration, sep string) string {
	invite := "-"
	if code := c.invite.Load(); code != 0 {
		invite = strconv.Itoa(int(code))
	}
	var b strings.Builder
	fmt.Fprintf(&b, "TeleFlow %s   elapsed %s   INVITE %s", state, elapsed, invite)
	legs := c.legs.Load()
	if legs == nil {
		b.WriteString(sep + "RTP packets   TX -   RX -   not measured")
		return b.String()
	}
	for i, l := range *legs {
		fmt.Fprintf(&b, "%sRTP leg %d   packets ", sep, i+1)
		if l.traffic {
			fmt.Fprintf(&b, "TX %d   RX %d", l.sent, l.received)
			if l.rxStatus != "" {
				b.WriteString("   " + l.rxStatus)
				if l.gapMS >= 1000 {
					fmt.Fprintf(&b, " for %s", time.Duration(l.gapMS)*time.Millisecond)
				}
			}
		} else {
			fmt.Fprintf(&b, "TX -   RX %d (measurement window)", l.quality.Received)
		}
		q := l.quality
		fmt.Fprintf(&b, "%sQuality     loss %s", sep, liveMetric(q.ExpectedForLoss > 0, "%.2f%%", 100*float64(q.Lost)/float64(max(1, q.ExpectedForLoss))))
		if q.JitterMS != nil {
			fmt.Fprintf(&b, "   jitter %.2f ms", *q.JitterMS)
		}
	}
	return b.String()
}
