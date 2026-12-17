package diago

import (
	"context"
	"fmt"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/ports"
)

func TestIndependentPhonePoolsOnWire(t *testing.T) {
	for _, combined := range []bool{false, true} {
		t.Run(fmt.Sprintf("withUAC=%t", combined), func(t *testing.T) {
			testIndependentPhonePools(t, combined)
		})
	}
}

func testIndependentPhonePools(t *testing.T, combined bool) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	pbx, media := prackWireSocket(t, ctx), prackWireSocket(t, ctx)
	port := strconv.Itoa(pbx.LocalAddr().(*net.UDPAddr).Port)
	sdp := []byte(strings.Replace(wsAudioSDP, "30200", strconv.Itoa(media.LocalAddr().(*net.UDPAddr).Port), 1))
	eng, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
	eng.SetContext(ctx)
	pool := func(role, dn string) map[string]any {
		return map[string]any{"poolRole": role, "startPaused": true, "startDn": dn, "endDn": dn, "register": true, "pbxHost": "127.0.0.1", "pbxPort": port, "codecs": []string{"PCMU"}}
	}
	nodes := []FlowNode{
		{ID: "agents", Type: "phonePool", Data: pool("uas", "200")},
		{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "matchMode": "any_caller"}},
		{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer", "answerTrigger": "immediate"}},
		{ID: "end", Type: "command", Data: map[string]any{"command": "PlayAudio", "builtinAudio": "hello-ko", "playbackMode": "until_bye"}},
	}
	edges := []FlowEdge{{Source: "agents", Target: "incoming"}, {Source: "incoming", Target: "answer"}, {Source: "answer", Target: "end"}}
	if combined {
		caller := pool("uac", "4000")
		caller["cps"], caller["concurrencyCall"], caller["maxCall"] = 1, 1, 1
		nodes = append(nodes, FlowNode{ID: "customers", Type: "phonePool", Data: caller},
			FlowNode{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "8000"}},
			FlowNode{ID: "up", Type: "event", Data: map[string]any{"event": "Connected"}},
			FlowNode{ID: "hangup", Type: "command", Data: map[string]any{"command": "Release"}})
		edges = append(edges, FlowEdge{Source: "customers", Target: "dial"}, FlowEdge{Source: "dial", Target: "up"}, FlowEdge{Source: "up", Target: "hangup"})
	}
	scn, err := repo.CreateScenarioWithFlowData(ctx, "default", "independent", buildTestFlowData(t, nodes, edges))
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan error, 1)
	go func() { started <- eng.StartScenario(scn.ID) }()
	defer func() {
		if eng.IsRunning() {
			_ = eng.StopScenario()
		}
	}()
	register := func(dn string) *net.UDPAddr {
		req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		if req.To().Address.User != dn {
			t.Fatalf("expected REGISTER %s, got %s", dn, req.To().Address.User)
		}
		writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
		return addr
	}
	dest := register("200")
	if combined {
		register("4000")
	}
	if err := <-started; err != nil {
		t.Fatal(err)
	}
	eng.mu.Lock()
	done := eng.runDone
	eng.mu.Unlock()
	control := func(id, action string) {
		t.Helper()
		for {
			if handle := eng.PoolController(id); handle != nil {
				if err := handle(action, 0); err != nil {
					t.Fatal(err)
				}
				return
			}
			select {
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			case <-time.After(time.Millisecond):
			}
		}
	}
	incoming := func(id string, code int) func() {
		t.Helper()
		req := prackWireInvite(pbx, dest, id)
		req.From().Address.User = "9999"
		req.To().Address.User = "8000"
		req.Via().Params.Add("branch", "z9hG4bK-"+id)
		req.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		req.SetBody(sdp)
		writePRACKWire(t, pbx, dest, req)
		res := readPRACKWireResponse(t, pbx, sip.INVITE, code)
		branch := id
		if code < 300 {
			branch += "-ack"
		}
		writePRACKWire(t, pbx, dest, prackWireRequest(req, res, sip.ACK, 0, branch))
		return func() {
			writePRACKWire(t, pbx, dest, prackWireRequest(req, res, sip.BYE, 1, id+"-bye"))
			readPRACKWireResponse(t, pbx, sip.BYE, 200)
		}
	}
	incoming("paused", 486)
	control("agents", "resume")
	end := incoming("first", 200)
	incoming("busy", 486)
	end()
	end = incoming("immediate-redial", 200)
	control("agents", "pause")
	end()
	incoming("paused-again", 486)
	control("agents", "resume")
	if combined {
		control("customers", "resume")
		invite, addr := readCorrelationWireRequest(t, pbx, sip.INVITE)
		if invite.Recipient.User != "8000" || invite.From().Address.User != "4000" {
			t.Fatal(invite)
		}
		res := sip.NewResponseFromRequest(invite, 200, "OK", sdp)
		res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		res.AppendHeader(sip.NewHeader("Contact", fmt.Sprintf("<sip:8000@%s>", pbx.LocalAddr())))
		writePRACKWire(t, pbx, addr, res)
		readCorrelationWireRequest(t, pbx, sip.ACK)
		bye, addr := readCorrelationWireRequest(t, pbx, sip.BYE)
		writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(bye, 200, "OK", nil))
	}
	end = incoming("second", 200)
	control("agents", "drain")
	end()
	for range len(nodes) / 4 {
		req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
	}
	select {
	case <-done:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	for _, event := range events.GetEventsByName(ports.EventPoolLoad) {
		s := event.Data["sample"].(ports.PoolLoadSample)
		if s.PoolID == "agents" && s.Final && s.Succeeded == 3 && s.Active == 0 && s.Started == 3 && s.PeakActive == 1 {
			return
		}
	}
	t.Fatal("expected three independently answered calls without overlap")
}
