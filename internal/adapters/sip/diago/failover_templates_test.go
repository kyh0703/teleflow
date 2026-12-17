package diago

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/app/scenario/templates"
)

func TestFailoverTemplatesOnWire(t *testing.T) {
	for _, kind := range []string{"busy-failover", "no-answer-failover"} {
		t.Run(kind, func(t *testing.T) {
			eng, repo, events := newTestEngine(t, 19700)
			port := nextAvailableUDPPort(t)
			outcome := startFailoverPeer(t, port, kind == "no-answer-failover")
			seconds := 1
			flow, err := templates.Build(templates.Request{Kind: kind, Name: kind, PBXHost: "127.0.0.1", PBXPort: port,
				Transport: "udp", TargetNumber: "4001", CallerNumber: "1000", PrimaryExtension: "4001", Extension: "4002", RingSeconds: &seconds}, 0)
			if err != nil {
				t.Fatal(err)
			}
			scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", flow.Name, flow.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			if err := eng.StartScenario(scenario.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if eng.IsRunning() {
					_ = eng.StopScenario()
				}
			})
			select {
			case err := <-outcome:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(5 * time.Second):
				t.Fatalf("PBX flow did not finish: %+v", events.GetEventsByName(EventFailed))
			}
			if !waitForEvent(t, events, EventCompleted, 3*time.Second) {
				t.Fatalf("template did not complete: %+v", events.GetEventsByName(EventFailed))
			}
		})
	}
}

func startFailoverPeer(t *testing.T, port int, noAnswer bool) <-chan error {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	ua := newSIPInfoTestUA(t)
	server, err := sipgo.NewServer(ua)
	if err != nil {
		t.Fatal(err)
	}
	pbx := diago.NewDiago(ua, diago.WithServer(server), diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1", BindPort: port, ExternalHost: "127.0.0.1", ExternalPort: port}))
	var registered sync.Map
	server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		res := sip.NewResponseFromRequest(req, 200, "OK", nil)
		if contact := req.Contact(); contact != nil {
			registered.Store(contact.Address.User, contact.Address)
			res.AppendHeader(sip.HeaderClone(contact))
		}
		_ = tx.Respond(res)
	})
	outcome := make(chan error, 1)
	if err := pbx.ServeBackground(ctx, func(caller *diago.DialogServerSession) {
		outcome <- func() error {
			primary, ok1 := registered.Load("4001")
			backup, ok2 := registered.Load("4002")
			if !ok1 || !ok2 {
				return errors.New("both test phones must register before dialing")
			}
			if err := exercisePrimaryFailover(ctx, pbx, primary.(sip.Uri), noAnswer); err != nil {
				return err
			}
			alternate, err := pbx.NewDialog(backup.(sip.Uri), diago.NewDialogOptions{Transport: "udp"})
			if err != nil {
				return err
			}
			defer alternate.Close()
			if _, err := alternate.Invite(ctx, diago.InviteClientOptions{}); err != nil {
				return fmt.Errorf("backup: %w", err)
			}
			if err := alternate.Ack(ctx); err != nil {
				return err
			}
			if _, err := caller.Answer(diago.AnswerOptions{}); err != nil {
				return err
			}
			select {
			case <-alternate.Context().Done():
				return caller.Hangup(ctx)
			case <-ctx.Done():
				return ctx.Err()
			}
		}()
	}); err != nil {
		t.Fatal(err)
	}
	return outcome
}

func exercisePrimaryFailover(ctx context.Context, pbx *diago.Diago, target sip.Uri, noAnswer bool) error {
	primary, err := pbx.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		return err
	}
	defer primary.Close()
	if !noAnswer {
		var response *sipgo.ErrDialogResponse
		if _, err := primary.Invite(ctx, diago.InviteClientOptions{}); !errors.As(err, &response) || response.Res.StatusCode != 486 {
			return fmt.Errorf("primary must send 486 Busy Here: %v", err)
		}
		return nil
	}
	attempt, cancel := context.WithCancel(ctx)
	defer cancel()
	var ringTimer *time.Timer
	_, err = primary.Invite(attempt, diago.InviteClientOptions{OnResponse: func(res *sip.Response) error {
		if res.StatusCode == 180 && ringTimer == nil {
			ringTimer = time.AfterFunc(1100*time.Millisecond, cancel)
		}
		return nil
	}})
	if ringTimer == nil || !errors.Is(err, context.Canceled) {
		return fmt.Errorf("primary must ring until the PBX cancels: %v", err)
	}
	return nil
}
