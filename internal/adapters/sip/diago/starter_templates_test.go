package diago

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/ports"
)

func TestStarterTemplateRealCalls(t *testing.T) {
	for _, kind := range []string{templates.LocalDTMF, templates.IVRHandoff, templates.TrunkLoad} {
		t.Run(kind, func(t *testing.T) {
			engine, repo, events := newTestEngine(t, 19800)
			if kind == templates.TrunkLoad {
				engine.SetContext(ports.WithLiveRTP(t.Context()))
			}
			port := nextAvailableUDPPort(t)
			portForLocal := 0
			request := templates.Request{Kind: kind, Name: kind, PBXHost: "127.0.0.1", PBXPort: port, Transport: "udp",
				TargetNumber: "600", CallerNumber: "1000", Extension: "4200", Digit: "1", DTMFMode: "sip-info", TotalCalls: 2}
			var peer *starterTemplatePeer
			if kind == templates.LocalDTMF {
				portForLocal = port
			} else {
				peer = startTemplateTestPeer(t, port, kind == templates.IVRHandoff)
			}
			starter, err := templates.Build(request, portForLocal)
			if err != nil {
				t.Fatal(err)
			}
			scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", starter.Name, starter.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			if err := engine.StartScenario(scenario.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			})
			if !waitForEvent(t, events, EventCompleted, 5*time.Second) {
				t.Fatalf("template did not complete: %+v", events.GetEventsByName(EventFailed))
			}
			if traffic := events.GetEventsByName(ports.EventRTPTraffic); len(traffic) != 0 {
				t.Fatalf("unexpected live RTP in a headless or pooled call: %v", traffic)
			}
			seen := make(map[string]bool)
			var pbxID string
			for _, event := range savedSIPTrace(t, events) {
				msg := event.SIPMessage
				seen[event.InstanceID] = true
				if kind == templates.LocalDTMF {
					if msg["routeKind"] != "direct" || msg["pbxId"] != nil {
						t.Fatalf("fixed in-scenario listener routed through a PBX on %s", event.InstanceID)
					}
					continue
				}
				id, _ := msg["pbxId"].(string)
				if msg["routeKind"] != "pbx" || id == "" || strings.Contains(id, request.PBXHost) || pbxID != "" && pbxID != id {
					t.Fatalf("%s route = %v/%q, want one opaque PBX identity across the run", event.InstanceID, msg["routeKind"], id)
				}
				pbxID = id
				if (msg["pool"] == true) != (kind == templates.TrunkLoad) {
					t.Fatalf("%s unexpected pool marker: %v", event.InstanceID, msg["pool"])
				}
			}
			if len(seen) == 0 || kind != templates.TrunkLoad && len(seen) != 2 {
				t.Fatalf("missing endpoint traces: %v", seen)
			}
			if peer != nil {
				select {
				case err := <-peer.errors:
					t.Fatal(err)
				default:
				}
				if kind == templates.TrunkLoad && len(peer.calls) != 2 {
					t.Fatalf("received %d pool calls; expected 2", len(peer.calls))
				}
				if kind == templates.IVRHandoff && len(peer.rejectedEarly) != 1 {
					t.Fatal("premature call to the correct extension was not rejected")
				}
			}
		})
	}
}

type starterTemplatePeer struct {
	calls         chan struct{}
	errors        chan error
	rejectedEarly chan struct{}
}

func startTemplateTestPeer(t *testing.T, port int, ivr bool) *starterTemplatePeer {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	ua := newSIPInfoTestUA(t)
	srv, err := sipgo.NewServer(ua)
	if err != nil {
		t.Fatal(err)
	}
	registered := make(chan sip.Uri, 1)
	menu := make(chan string, 1)
	pbx := diago.NewDiago(ua, diago.WithServer(srv), diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1", BindPort: port, ExternalHost: "127.0.0.1", ExternalPort: port}))
	srv.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		res := sip.NewResponseFromRequest(req, 200, "OK", nil)
		if contact := req.Contact(); contact != nil {
			res.AppendHeader(sip.HeaderClone(contact))
			select {
			case registered <- contact.Address:
			default:
			}
		}
		_ = tx.Respond(res)
	})
	srv.OnInfo(func(req *sip.Request, tx sip.ServerTransaction) {
		select {
		case menu <- string(req.Body()):
		default:
		}
		_ = tx.Respond(sip.NewResponseFromRequest(req, 200, "OK", nil))
	})
	peer := &starterTemplatePeer{calls: make(chan struct{}, 3), errors: make(chan error, 3), rejectedEarly: make(chan struct{}, 1)}
	if err := pbx.ServeBackground(ctx, func(call *diago.DialogServerSession) {
		peer.calls <- struct{}{}
		if call.FromUser() != "1000" {
			peer.errors <- fmt.Errorf("expected configured ANI 1000, got %s", call.FromUser())
			return
		}
		if _, err := call.Answer(diago.AnswerOptions{}); err != nil {
			peer.errors <- err
			return
		}
		if !ivr {
			select {
			case <-call.Context().Done():
			case <-ctx.Done():
			}
			return
		}
		if err := peer.handleStarterIVR(ctx, pbx, call, registered, menu); err != nil {
			peer.errors <- err
		}
	}); err != nil {
		t.Fatal(err)
	}
	return peer
}

func (p *starterTemplatePeer) handleStarterIVR(ctx context.Context, pbx *diago.Diago, caller *diago.DialogServerSession, registered <-chan sip.Uri, menu <-chan string) error {
	var target sip.Uri
	select {
	case target = <-registered:
	case <-ctx.Done():
		return ctx.Err()
	}
	early, err := pbx.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		return err
	}
	_, earlyErr := early.Invite(ctx, diago.InviteClientOptions{})
	_ = early.Close()
	if earlyErr == nil {
		return fmt.Errorf("destination answered an INVITE before the menu digit")
	}
	p.rejectedEarly <- struct{}{}

	select {
	case body := <-menu:
		if !strings.Contains(body, "Signal=1\r\n") {
			return fmt.Errorf("expected menu digit 1, got %q", body)
		}
	case <-ctx.Done():
		return ctx.Err()
	}
	call, err := pbx.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		return err
	}
	defer call.Close()
	if _, err := call.Invite(ctx, diago.InviteClientOptions{}); err != nil {
		return fmt.Errorf("post-digit handoff: %w", err)
	}
	if err := call.Ack(ctx); err != nil {
		return err
	}
	select {
	case <-call.Context().Done():
		return caller.Hangup(ctx)
	case <-ctx.Done():
		return ctx.Err()
	}
}
