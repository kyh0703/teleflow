package diago

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestRemoteAnswerOnWire(t *testing.T) {
	for _, tc := range []struct {
		name, trigger, header, value, event  string
		inDialog, answered, immediate, early bool
		minimum, maximum                     time.Duration
		timeout, gap                         int
	}{
		{name: "out of dialog talk", trigger: "notify-talk", event: "TaLk;id=remote", answered: true},
		{name: "early dialog talk", trigger: "notify-talk", event: "talk", inDialog: true, answered: true},
		{name: "out of dialog talk right after 180", trigger: "notify-talk", event: "talk", answered: true, immediate: true, gap: 300},
		{name: "early dialog talk right after 180", trigger: "notify-talk", event: "talk", inDialog: true, answered: true, immediate: true, gap: 300},
		{name: "talk during early media ringing", trigger: "notify-talk", event: "talk", answered: true, immediate: true, early: true},
		{name: "no notify", trigger: "notify-talk"},
		{name: "hold does not answer", trigger: "notify-talk", event: "hold"},
		{name: "header immediate", trigger: "auto-answer-header", header: "Call-Info", value: "<sip:pbx>;answer-after=0", answered: true},
		{name: "header delayed", trigger: "auto-answer-header", header: "Call-Info", value: "<sip:pbx>;answer-after=1", answered: true, minimum: time.Second},
		{name: "header delay equals timeout", trigger: "auto-answer-header", header: "Call-Info", value: "<sip:pbx>;answer-after=1", answered: true, minimum: time.Second, timeout: 1000},
		{name: "header absent", trigger: "auto-answer-header"},
		{name: "header exceeds timeout", trigger: "auto-answer-header", header: "Call-Info", value: "<sip:pbx>;answer-after=9"},
		{name: "alert info", trigger: "auto-answer-header", header: "Alert-Info", value: "<http://pbx/auto-answer>", answered: true},
		{name: "answer mode", trigger: "auto-answer-header", header: "Answer-Mode", value: "Auto", answered: true},
		{name: "auto without signals answers at once", answered: true, maximum: 900 * time.Millisecond},
		{name: "auto accepts talk while answering without header", event: "talk", answered: true, immediate: true, maximum: 900 * time.Millisecond},
		{name: "auto honors answer-after", header: "Call-Info", value: "<sip:pbx>;answer-after=1", answered: true, minimum: time.Second},
		{name: "auto answers on talk before answer-after", header: "Call-Info", value: "<sip:pbx>;answer-after=3", timeout: 3500, event: "talk", answered: true, immediate: true, maximum: 1500 * time.Millisecond},
		{name: "auto caps answer-after at timeout", header: "Call-Info", value: "<sip:pbx>;answer-after=9", timeout: 1000, answered: true, minimum: time.Second, maximum: 2500 * time.Millisecond},
		{name: "auto ignores malformed answer-after", header: "Call-Info", value: "<sip:pbx>;answer-after=soon", answered: true, maximum: 900 * time.Millisecond},
		{name: "explicit immediate ignores auto-answer header", trigger: "immediate", header: "Call-Info", value: "<sip:pbx>;answer-after=3", answered: true, maximum: 900 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			port := nextAvailableUDPPort(t)
			eng, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
			timeout := 1400
			if tc.timeout > 0 {
				timeout = tc.timeout
			}
			nodes := []FlowNode{
				{ID: "phone", Type: "sipInstance", Data: map[string]any{"dn": "200", "codecs": []string{"PCMU"}, "useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "localPort": fmt.Sprint(port)}},
				{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "timeout": 2500}},
				{ID: "ring", Type: "command", Data: map[string]any{"command": "Ringing"}},
				{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer", "answerTrigger": tc.trigger, "timeout": timeout}},
				{ID: "pause", Type: "event", Data: map[string]any{"event": "Timeout", "timeout": 30}},
				{ID: "release", Type: "command", Data: map[string]any{"command": "Release"}},
				{ID: "failure", Type: "command", Data: map[string]any{"command": "Reject", "responseCode": 486}},
			}
			edges := []FlowEdge{{ID: "1", Source: "phone", Target: "incoming"}, {ID: "2", Source: "incoming", Target: "ring", SourceHandle: "success"}, {ID: "3", Source: "ring", Target: "answer", SourceHandle: "success"}, {ID: "4", Source: "answer", Target: "pause", SourceHandle: "success"}, {ID: "5", Source: "pause", Target: "release", SourceHandle: "success"}, {ID: "6", Source: "answer", Target: "failure", SourceHandle: "failure"}}
			if tc.gap > 0 {
				nodes = append(nodes, FlowNode{ID: "gap", Type: "event", Data: map[string]any{"event": "Timeout", "timeout": tc.gap}})
				edges[2] = FlowEdge{ID: "3", Source: "ring", Target: "gap", SourceHandle: "success"}
				edges = append(edges, FlowEdge{ID: "7", Source: "gap", Target: "answer", SourceHandle: "success"})
			}
			if tc.early {
				nodes[2].Data["filePath"] = testDiagoAudioFixture(t)
			}
			scn, err := repo.CreateScenario(ctx, "default", t.Name())
			if err != nil {
				t.Fatal(err)
			}
			if err = repo.SaveScenario(ctx, scn.ID, buildTestFlowData(t, nodes, edges)); err != nil {
				t.Fatal(err)
			}
			if err = eng.StartScenario(scn.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if eng.IsRunning() {
					_ = eng.StopScenario()
				}
			})
			ua := newSIPInfoTestUA(t)
			peer := diago.NewDiago(ua, diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"}))
			target := sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1", Port: port}
			call, err := peer.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
			if err != nil {
				t.Fatal(err)
			}
			defer call.Close()
			var gotOK atomic.Bool
			result := make(chan error, 1)
			ringing := make(chan *sip.Response, 1)
			started := time.Now()
			opts := diago.InviteClientOptions{OnResponse: func(res *sip.Response) error {
				if res.StatusCode == 180 || res.StatusCode == 183 {
					select {
					case ringing <- res:
					default:
					}
				}
				if res.StatusCode == 200 {
					gotOK.Store(true)
				}
				return nil
			}}
			if tc.header != "" {
				opts.Headers = []sip.Header{sip.NewHeader(tc.header, tc.value)}
			}
			go func() {
				_, err := call.Invite(ctx, opts)
				if err == nil {
					err = call.Ack(ctx)
				}
				result <- err
			}()
			var provisional *sip.Response
			select {
			case provisional = <-ringing:
			case <-ctx.Done():
				t.Fatal("no 180", ctx.Err())
			}
			if tc.event != "" {
				if !tc.immediate {
					waitRemoteAnswerLog(t, events, "Waiting for NOTIFY Event: talk", time.Second)
				}
				if gotOK.Load() {
					t.Fatal("INVITE answered before NOTIFY")
				}
				client, err := sipgo.NewClient(ua)
				if err != nil {
					t.Fatal(err)
				}
				req := sip.NewRequest(sip.NOTIFY, target)
				req.AppendHeader(sip.NewHeader("Event", tc.event))
				if tc.inDialog {
					req.AppendHeader(sip.HeaderClone(call.InviteRequest.From()))
					req.AppendHeader(sip.HeaderClone(provisional.To()))
					req.AppendHeader(sip.HeaderClone(call.InviteRequest.CallID()))
				}
				response, err := client.Do(ctx, req, sipgo.ClientRequestBuild)
				if err != nil {
					t.Fatal(err)
				}
				if strings.HasPrefix(strings.ToLower(tc.event), "talk") && response.StatusCode != 200 {
					t.Fatalf("talk response = %d", response.StatusCode)
				}
			}
			select {
			case err = <-result:
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			elapsed := time.Since(started)
			if gotOK.Load() != tc.answered {
				t.Fatalf("INVITE answered = %t, want %t (err=%v)", gotOK.Load(), tc.answered, err)
			}
			if tc.answered && (err != nil || elapsed < tc.minimum || (tc.maximum > 0 && elapsed > tc.maximum)) {
				t.Fatalf("answer after %v: %v; want between %v and %v", elapsed, err, tc.minimum, tc.maximum)
			}
			if !tc.answered && !waitForNodeState(t, events, "failure", NodeStateCompleted, time.Second) {
				t.Fatal("Answer did not take failure branch")
			}
			if !waitForEvent(t, events, EventCompleted, time.Second) {
				t.Fatal("scenario did not complete")
			}
			if strings.HasPrefix(strings.ToLower(tc.event), "talk") && tc.answered {
				if tc.trigger != "" || tc.header != "" {
					waitRemoteAnswerLog(t, events, "Remote answer: NOTIFY Event: talk received", time.Second)
				}
				want := []string{"received NOTIFY 0", "sent NOTIFY 200", "sent INVITE 200", "received ACK 0"}
				var trace []string
				next := 0
				for _, event := range events.GetEventsByName(EventActionLog) {
					detail, _ := event.Data["sipMessage"].(map[string]any)
					if event.Data["source"] != "sip" || detail == nil {
						continue
					}
					code, _ := detail["responseCode"].(int)
					step := fmt.Sprintf("%v %v %d", detail["direction"], detail["method"], code)
					trace = append(trace, step)
					if next < len(want) && step == want[next] {
						next++
					}
				}
				if next != len(want) {
					t.Fatalf("wire order missing %q after %v; trace %v", want[next], want[:next], trace)
				}
			}
		})
	}
}

func waitRemoteAnswerLog(t *testing.T, events *TestEventEmitter, message string, timeout time.Duration) {
	t.Helper()
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	ticker := time.NewTicker(5 * time.Millisecond)
	defer ticker.Stop()
	for {
		for _, event := range events.GetEventsByName(EventActionLog) {
			if strings.Contains(fmt.Sprint(event.Data["message"]), message) {
				return
			}
		}
		select {
		case <-ticker.C:
		case <-deadline.C:
			t.Fatalf("missing log %q", message)
		}
	}
}
