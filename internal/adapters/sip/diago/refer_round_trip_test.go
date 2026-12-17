package diago

import (
	"errors"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"sync"
	"testing"
	"time"

	stack "github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

type referRelayPacket struct {
	method     sip.RequestMethod
	status     int
	final      int
	callID     string
	from       netip.AddrPort
	to         string
	authorized bool
	stages     []string
}

func startReferTestRelay(t *testing.T, conn *net.UDPConn, destinations map[string]netip.AddrPort) func() []referRelayPacket {
	t.Helper()
	var mu sync.Mutex
	var packets []referRelayPacket
	done := make(chan error, 1)
	go func() {
		branches := make(map[string]netip.AddrPort)
		callPeers := make(map[string][2]netip.AddrPort)
		parser := sip.NewParser()
		var buf [65535]byte
		for {
			n, peer, err := conn.ReadFromUDPAddrPort(buf[:])
			if err != nil {
				if errors.Is(err, net.ErrClosed) {
					err = nil
				}
				done <- err
				return
			}
			if !peer.Addr().IsLoopback() {
				continue
			}
			msg, err := parser.ParseSIP(buf[:n])
			if err != nil || msg.Via() == nil || msg.CSeq() == nil || msg.CallID() == nil {
				continue
			}
			branch := msg.Via().Params.GetOr("branch", "")
			if branch == "" {
				continue
			}
			key := branch + ":" + msg.CSeq().MethodName.String()
			entry := referRelayPacket{method: msg.CSeq().MethodName, callID: msg.CallID().Value(), from: peer}
			for _, header := range msg.GetHeaders("X-Stage") {
				entry.stages = append(entry.stages, header.Value())
			}
			var destination netip.AddrPort
			switch m := msg.(type) {
			case *sip.Request:
				destination = destinations[m.Recipient.User]
				if m.Method == sip.INVITE && destination.IsValid() {
					callPeers[entry.callID] = [2]netip.AddrPort{peer, destination}
				} else if m.Method == sip.ACK || m.Method == sip.BYE || m.Method == sip.CANCEL {
					leg := callPeers[entry.callID]
					if peer == leg[0] {
						destination = leg[1]
					} else if peer == leg[1] {
						destination = leg[0]
					}
				}
				if !destination.IsValid() {
					continue
				}
				branches[key] = peer
				entry.to = m.Recipient.User
				entry.authorized = m.GetHeader("Authorization") != nil
				if code, _, ok := stack.FinalReferNotify(m); ok {
					entry.final = code
				}
			case *sip.Response:
				destination = branches[key]
				entry.status = m.StatusCode
			}
			if !destination.IsValid() {
				continue
			}
			mu.Lock()
			packets = append(packets, entry)
			mu.Unlock()
			if _, err := conn.WriteToUDPAddrPort(buf[:n], destination); err != nil {
				if errors.Is(err, net.ErrClosed) {
					err = nil
				}
				done <- err
				return
			}
		}
	}()
	t.Cleanup(func() {
		_ = conn.Close()
		if err := <-done; err != nil {
			t.Errorf("local SIP relay: %v", err)
		}
	})
	return func() []referRelayPacket {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(packets)
	}
}

func TestStandaloneReferRoundTripUsesRealSenderReceiverAndCallee(t *testing.T) {
	for _, tc := range []struct {
		name string
		code int
	}{{"callee answers", 200}, {"callee is busy", 486}} {
		t.Run(tc.name, func(t *testing.T) {
			requireUDPNetworking(t)
			loopback := netip.MustParseAddr("127.0.0.1")
			proxySocket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = proxySocket.Close() })
			known := make(map[int]bool)
			ports := make(map[string]netip.AddrPort, 3)
			for _, dn := range []string{"100", "200", "300"} {
				for {
					port := nextAvailableUDPPort(t)
					if !known[port] {
						known[port] = true
						ports[dn] = netip.AddrPortFrom(loopback, uint16(port))
						break
					}
				}
			}
			pbx := proxySocket.LocalAddr().(*net.UDPAddr).Port
			snapshot := startReferTestRelay(t, proxySocket, ports)
			phone := func(id, dn string, authenticated bool) FlowNode {
				data := map[string]any{"dn": dn, "register": false, "pbxHost": "127.0.0.1", "pbxPort": fmt.Sprint(pbx),
					"useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "localPort": fmt.Sprint(ports[dn].Port()), "codecs": []string{"PCMU"}}
				if authenticated {
					data["registerAuth"], data["authId"], data["authPassword"] = true, "lab-controller", "round-trip-test-secret"
				}
				return FlowNode{ID: id, Type: "sipInstance", Data: data}
			}
			step := func(id, kind, action string, data map[string]any) FlowNode {
				if data == nil {
					data = make(map[string]any)
				}
				data[kind] = action
				return FlowNode{ID: id, Type: kind, Data: data}
			}
			edge := func(source, target string) FlowEdge {
				return FlowEdge{ID: source + ">" + target, Source: source, Target: target, SourceHandle: "success"}
			}

			receiver, receiverRepo, receiveEvents := newTestEngine(t, nextAvailableUDPPort(t))
			receiveNodes := []FlowNode{
				phone("referee", "200", true), phone("callee", "300", false),
				step("accept", "command", "AcceptRefer", map[string]any{"number": "300", "callId": "referred", "timeout": 4000,
					"sipHeaders": []any{map[string]any{"name": "X-Stage", "value": "accept"}}}),
				step("incoming", "event", "Incoming", map[string]any{"calledNumber": "300", "timeout": 4000}),
			}
			receiveEdges := []FlowEdge{edge("referee", "accept"), edge("callee", "incoming"), edge("incoming", "answer")}
			if tc.code == 200 {
				receiveNodes = append(receiveNodes,
					step("answer", "command", "Answer", map[string]any{"answerTrigger": "immediate"}),
					step("release", "command", "Release", map[string]any{"callId": "referred"}),
					step("disconnected", "event", "Disconnected", map[string]any{"timeout": 4000}))
				receiveEdges = append(receiveEdges, edge("accept", "release"), edge("answer", "disconnected"))
			} else {
				receiveNodes = append(receiveNodes, step("answer", "command", "Reject", map[string]any{"responseCode": tc.code}))
			}
			receive, err := receiverRepo.CreateScenarioWithFlowData(t.Context(), "default", "REFER receiver and callee", buildTestFlowData(t, receiveNodes, receiveEdges))
			if err != nil {
				t.Fatal(err)
			}
			if err := receiver.StartScenario(receive.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if receiver.IsRunning() {
					_ = receiver.StopScenario()
				}
			})
			waitRemoteAnswerLog(t, receiveEvents, "AcceptRefer: waiting for authenticated REFER", time.Second)
			if !waitForNodeState(t, receiveEvents, "incoming", NodeStateRunning, time.Second) {
				t.Fatal("callee was not ready")
			}

			sender, senderRepo, sendEvents := newTestEngine(t, nextAvailableUDPPort(t))
			send, err := senderRepo.CreateScenarioWithFlowData(t.Context(), "default", "REFER controller", buildTestFlowData(t, []FlowNode{
				phone("controller", "100", true),
				step("refer", "command", "ReferCall", map[string]any{"referRecipient": "200", "number": "300", "timeout": 3000,
					"sipHeaders": []any{map[string]any{"name": "X-Stage", "value": "refer"}}}),
			}, []FlowEdge{edge("controller", "refer")}))
			if err != nil {
				t.Fatal(err)
			}
			if err := sender.StartScenario(send.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if sender.IsRunning() {
					_ = sender.StopScenario()
				}
			})
			outcome, state := EventCompleted, NodeStateCompleted
			if tc.code != 200 {
				outcome, state = EventFailed, NodeStateFailed
			}
			if !waitForEvent(t, sendEvents, outcome, 4*time.Second) || !waitForNodeState(t, receiveEvents, "accept", state, time.Second) {
				t.Fatalf("wrong end-to-end state; sender failures=%+v receiver failures=%+v relay=%+v", sendEvents.GetEventsByName(EventFailed), receiveEvents.GetEventsByName(EventFailed), snapshot())
			}
			packets := snapshot()
			find := func(method sip.RequestMethod, status, final int, target string) (int, referRelayPacket) {
				i := slices.IndexFunc(packets, func(p referRelayPacket) bool {
					return p.method == method && p.status == status && p.final == final && (target == "" || p.to == target)
				})
				if i == -1 {
					t.Fatalf("missing %s status=%d final=%d target=%s: %+v", method, status, final, target, packets)
				}
				return i, packets[i]
			}
			challenge, _ := find(sip.REFER, 401, 0, "")
			accepted, refer := find(sip.REFER, 202, 0, "")
			inviteAt, invite := find(sip.INVITE, 0, 0, "300")
			resultAt, _ := find(sip.INVITE, tc.code, 0, "")
			finalAt, final := find(sip.NOTIFY, 0, tc.code, "100")
			if !(challenge < accepted && accepted < inviteAt && inviteAt < resultAt && resultAt < finalAt) ||
				invite.callID == refer.callID || final.callID != refer.callID {
				t.Fatalf("wrong REFER subscription or call ordering: %+v", packets)
			}
			if !slices.ContainsFunc(packets, func(p referRelayPacket) bool {
				return p.method == sip.REFER && p.authorized && p.to == "200" && p.callID == refer.callID
			}) {
				t.Fatal("controller did not authenticate REFER on the same Call-ID")
			}
			for _, p := range packets {
				var wantStages []string
				if p.status == 0 && p.method == sip.REFER {
					wantStages = []string{"refer"}
				} else if p.status == 0 && p.method == sip.INVITE {
					wantStages = []string{"accept"}
				}
				if !slices.Equal(p.stages, wantStages) {
					t.Errorf("%s status=%d X-Stage = %q, want %q", p.method, p.status, p.stages, wantStages)
				}
				if p.status != 0 {
					continue
				}
				want := ports["200"]
				switch p.method {
				case sip.REFER:
					want = ports["100"]
				case sip.NOTIFY, sip.INVITE:
				default:
					continue
				}
				if p.from != want {
					t.Errorf("%s used a separate UDP socket: got %s, want listening socket %s", p.method, p.from, want)
				}
			}
			if tc.code == 200 {
				if !waitForNodeState(t, receiveEvents, "disconnected", NodeStateCompleted, time.Second) {
					t.Fatalf("new call could not be released using its configured call slot; states=%+v relay=%+v",
						receiveEvents.GetEventsByName(EventNodeState), snapshot())
				}
				if !slices.ContainsFunc(receiveEvents.GetEventsByName(EventActionLog), func(event TestEvent) bool {
					msg, _ := event.Data["sipMessage"].(map[string]any)
					return event.Data["source"] == "sip" && event.Data["instanceId"] == "callee" && msg["method"] == "ACK" && msg["direction"] == "received" && msg["callId"] == invite.callID
				}) {
					t.Fatal("callee did not receive the ACK for the new INVITE")
				}
			}
			t.Logf("REFER 401 -> authenticated REFER -> 202 -> INVITE 300 -> %d -> final NOTIFY %d; controller %s", tc.code, tc.code, state)
		})
	}
}
