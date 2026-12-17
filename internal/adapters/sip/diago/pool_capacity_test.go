package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/ports"
)

func TestPoolLoopbackCapacity(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_POOL_CAPACITY") != "1" {
		t.Skip("set TELEFLOW_TEST_POOL_CAPACITY=1 for the local capacity test")
	}
	for _, tc := range []struct {
		name               string
		calls, cps, holdMS int
		media              bool
	}{
		{"SIP", 1000, 250, 7500, false},
		{"PCMU", 100, 100, 2500, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 25*time.Second)
			defer cancel()
			listen := func() *net.UDPConn {
				s, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { s.Close() })
				return s
			}
			peer, media := listen(), listen()
			port := peer.LocalAddr().(*net.UDPAddr).Port
			mediaPort := media.LocalAddr().(*net.UDPAddr).Port
			sdp := []byte(fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=Local\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=sendrecv\r\n", mediaPort))
			eng, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
			eng.SetContext(ctx)
			pool := map[string]any{"pbxHost": "127.0.0.1", "pbxPort": strconv.Itoa(port), "pbxTransport": "udp", "ani": "4000", "useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "codecs": []string{"PCMU"}, "cps": tc.cps, "maxCall": tc.calls, "concurrencyCall": tc.calls, "continueOnCallFailure": true}
			hold := FlowNode{ID: "hold", Type: "event", Data: map[string]any{"event": "Timeout", "timeout": tc.holdMS}}
			if tc.media {
				hold = FlowNode{ID: "hold", Type: "command", Data: map[string]any{"command": "PlayAudio", "builtinAudio": "count-ko", "playbackMode": "loop", "timeout": tc.holdMS, "measureRtp": true}}
			}
			flow := buildTestFlowData(t, []FlowNode{
				{ID: "pool", Type: "trunkPool", Data: pool},
				{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "5000", "timeout": 3000}},
				{ID: "answer", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 3000}},
				hold,
				{ID: "end", Type: "command", Data: map[string]any{"command": "Release"}},
			}, []FlowEdge{{ID: "a", Source: "pool", Target: "dial"}, {ID: "b", Source: "dial", Target: "answer"}, {ID: "c", Source: "answer", Target: "hold"}, {ID: "d", Source: "hold", Target: "end"}})
			scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", tc.name, flow)
			if err != nil {
				t.Fatal(err)
			}
			type counts struct {
				invites, ack, bye, peak, active int
				first, last, full, firstBye     time.Time
			}
			var stats counts
			var packets int
			sipDone, echoDone := make(chan error, 1), make(chan error, 1)
			go func() {
				var packet [2048]byte
				for {
					n, addr, err := media.ReadFromUDPAddrPort(packet[:])
					if err != nil {
						echoDone <- err
						return
					}
					if !tc.media || !addr.Addr().IsLoopback() || n < 12 || packet[1]&127 != 0 {
						continue
					}
					if _, err = media.WriteToUDPAddrPort(packet[:n], addr); err != nil {
						echoDone <- err
						return
					}
					packets++
				}
			}()
			go func() {
				var packet [8192]byte
				responses := make(map[string][]byte, tc.calls)
				acked, ended := make(map[string]bool), make(map[string]bool)
				for {
					n, addr, err := peer.ReadFromUDPAddrPort(packet[:])
					if err != nil {
						sipDone <- err
						return
					}
					if !addr.Addr().IsLoopback() {
						continue
					}
					message, err := sip.ParseMessage(packet[:n])
					if err != nil {
						sipDone <- err
						return
					}
					req, ok := message.(*sip.Request)
					if !ok || req.CallID() == nil {
						continue
					}
					id := req.CallID().Value()
					var reply []byte
					switch req.Method {
					case sip.INVITE:
						reply = responses[id]
						if reply == nil {
							stats.invites++
							stats.last = time.Now()
							if stats.first.IsZero() {
								stats.first = stats.last
							}
							res := sip.NewResponseFromRequest(req, 200, "OK", sdp)
							res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
							res.AppendHeader(sip.NewHeader("Contact", fmt.Sprintf("<sip:5000@127.0.0.1:%d>", port)))
							reply = []byte(res.String())
							responses[id] = reply
						}
					case sip.ACK:
						if !acked[id] && responses[id] != nil && !ended[id] {
							acked[id] = true
							stats.ack++
							stats.active++
							stats.peak = max(stats.active, stats.peak)
							if stats.active == tc.calls {
								stats.full = time.Now()
							}
						}
						continue
					case sip.BYE:
						if !ended[id] && acked[id] {
							ended[id] = true
							stats.bye++
							stats.active--
							if stats.firstBye.IsZero() {
								stats.firstBye = time.Now()
							}
						}
						reply = []byte(sip.NewResponseFromRequest(req, 200, "OK", nil).String())
					default:
						continue
					}
					if _, err = peer.WriteToUDPAddrPort(reply, addr); err != nil {
						sipDone <- err
						return
					}
				}
			}()
			if err := eng.StartScenario(scenario.ID); err != nil {
				t.Fatal(err)
			}
			defer eng.StopScenario()
			eng.mu.Lock()
			done := eng.runDone
			eng.mu.Unlock()
			if done != nil {
				select {
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				case <-done:
				}
			}
			peer.Close()
			media.Close()
			for _, ch := range []chan error{sipDone, echoDone} {
				if err := <-ch; !errors.Is(err, net.ErrClosed) {
					t.Fatal(err)
				}
			}
			samples := events.GetEventsByName(ports.EventPoolLoad)
			if len(samples) == 0 {
				t.Fatalf("no pool measurements: %v", events.GetEventsByName(EventFailed))
			}
			final := samples[len(samples)-1].Data["sample"].(ports.PoolLoadSample)
			var full time.Duration
			if !stats.full.IsZero() {
				full = stats.firstBye.Sub(stats.full)
			}
			t.Logf("INVITE=%d ACK=%d BYE=%d peak=%d full=%s CPS=%.2f echoed=%d final=%+v", stats.invites, stats.ack, stats.bye, stats.peak, full, float64(stats.invites-1)/stats.last.Sub(stats.first).Seconds(), packets, final)
			if stats.invites != tc.calls || stats.ack != tc.calls || stats.peak != tc.calls || stats.bye != tc.calls || stats.active != 0 || !final.Final || final.Succeeded != tc.calls || final.Answered != tc.calls || final.Ended != tc.calls || final.Connected != 0 {
				t.Error("incomplete concurrent call cycle")
			}
			if tc.media && (packets == 0 || final.RTPSamples != tc.calls || final.OneWay != 0) {
				t.Error("media not observed on every call")
			}
		})
	}
}
