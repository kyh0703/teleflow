package diago

import (
	"bytes"
	"fmt"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"teleflow/internal/app/pcapimport"
	"teleflow/internal/app/scenario/templates"
)

type replayInfoCapture struct {
	mu sync.Mutex
	senders map[netip.AddrPort]bool
}

func (*replayInfoCapture) Enabled() bool { return true }

func (c *replayInfoCapture) ObserveUDP(_ time.Time, from, _ netip.AddrPort, packet []byte) {
	if !bytes.HasPrefix(packet, []byte("INFO ")) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.senders[from] = bytes.Contains(packet, []byte("Signal=1\r\n"))
}

func (c *replayInfoCapture) verify(t *testing.T) {
	t.Helper()
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.senders)!=2 {t.Fatalf("INFO senders: %v", c.senders)}
	for addr, valid := range c.senders {
		if !valid {t.Errorf("missing synthetic digit on INFO from %s", addr)}
	}
}

func TestPCAPLoopbackWire(t *testing.T) {
	ring := pcapimport.Step{Kind: pcapimport.Ring, Code: 180}
	answer := pcapimport.Step{Kind: pcapimport.Answer, Code: 200}
	bye := pcapimport.Step{Kind: pcapimport.Release, Caller: true}
	peerBye := pcapimport.Step{Kind: pcapimport.Release}
	for _, tc := range []struct {
		name  string
		steps []pcapimport.Step
		wire  string
	}{
		{"direct", []pcapimport.Step{answer, bye}, "TX-INVITE RX-INVITE=200 TX-ACK TX-BYE RX-BYE=200"},
		{"ringing and reverse BYE", []pcapimport.Step{ring, answer, peerBye}, "TX-INVITE RX-INVITE=180 RX-INVITE=200 TX-ACK RX-BYE TX-BYE=200"},
		{"busy after ringing", []pcapimport.Step{ring, {Kind: pcapimport.Reject, Code: 486}}, "TX-INVITE RX-INVITE=180 RX-INVITE=486 TX-ACK"},
		{"declined", []pcapimport.Step{{Kind: pcapimport.Reject, Code: 603}}, "TX-INVITE RX-INVITE=603 TX-ACK"},
		{"unauthorized", []pcapimport.Step{{Kind: pcapimport.Reject, Code: 401}}, "TX-INVITE RX-INVITE=401 TX-ACK"},
		{"DTMF", []pcapimport.Step{answer, {Kind: pcapimport.Info, Caller: true}, {Kind: pcapimport.Info}, {Kind: pcapimport.RTPDigit, Caller: true}, {Kind: pcapimport.RTPDigit}, bye},
			"TX-INVITE RX-INVITE=200 TX-ACK TX-INFO RX-INFO=200 RX-INFO TX-INFO=200 TX-BYE RX-BYE=200"},
		{"hold and resume on either leg", []pcapimport.Step{answer, {Kind: pcapimport.Hold}, {Kind: pcapimport.Retrieve}, {Kind: pcapimport.Hold, Caller: true}, {Kind: pcapimport.Retrieve, Caller: true}, peerBye},
			"TX-INVITE RX-INVITE=200 TX-ACK RX-INVITE:sendonly TX-INVITE=200 RX-ACK RX-INVITE:sendrecv TX-INVITE=200 RX-ACK TX-INVITE:sendonly RX-INVITE=200 TX-ACK TX-INVITE:sendrecv RX-INVITE=200 TX-ACK RX-BYE TX-BYE=200"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			scenario, err := templates.BuildPCAPScenario(tc.name, pcapimport.Call{Steps: tc.steps}, false)
			if err != nil {
				t.Fatal(err)
			}
			engine, repo, events := newTestEngine(t, 19900)
			info := &replayInfoCapture{senders:make(map[netip.AddrPort]bool)}
			if tc.name == "DTMF" {
				engine.GetInstanceManager().SetPacketObserver(info)
			}
			row, err := repo.CreateScenarioWithFlowData(t.Context(), "default", scenario.Name, scenario.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			if err := engine.StartScenario(row.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if engine.IsRunning() {
					if err := engine.StopScenario(); err != nil {
						t.Error(err)
					}
				}
			})
			if !waitForEvent(t, events, EventCompleted, 4*time.Second) {
				t.Fatalf("scenario failed: %+v", events.GetEventsByName(EventFailed))
			}
			var wire, rtp []string
			for _, log := range events.GetEventsByName(EventActionLog) {
				data := log.Data
				if data["level"] == "error" {
					t.Errorf("unexpected error in a successful scenario: %s", data["message"])
				}
				if data["message"] == "Received DTMF: 1 (rtp)" {
					rtp = append(rtp, data["instanceId"].(string))
				}
				if data["source"] != "sip" || data["instanceId"] != "caller" {
					continue
				}
				msg := data["sipMessage"].(map[string]any)
				code, _ := msg["responseCode"].(int)
				if code == 100 {
					continue
				}
				prefix := "RX-"
				if msg["direction"] == "sent" {
					prefix = "TX-"
				}
				value := prefix + msg["method"].(string)
				if code != 0 {
					value += fmt.Sprintf("=%d", code)
				} else if msg["method"] == "INVITE" && len(wire) > 0 {
					value += fmt.Sprintf(":%s", msg["audioDirection"])
				} else if msg["method"] == "INFO" && (msg["dtmfInfo"] != true || strings.Contains(msg["raw"].(string), "Signal=1")) {
					t.Error("INFO must be identified without revealing the digit in the log")
				}
				wire = append(wire, value)
			}
			if got := strings.Join(wire, " "); got != tc.wire {
				t.Errorf("caller SIP trace = %s, want %s", got, tc.wire)
			}
			if tc.name == "DTMF" {
				info.verify(t)
			}
			if tc.name == "DTMF" && !slices.Equal(rtp, []string{"receiver", "caller"}) {
				t.Errorf("RTP digits received by %v; expected receiver then caller", rtp)
			}
		})
	}
}
