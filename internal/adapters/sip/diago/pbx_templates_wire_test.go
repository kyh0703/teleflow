package diago

import (
	"context"
	"crypto/md5"
	"errors"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
	"github.com/icholy/digest"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/ports"
)

func TestPBXRegisteredTemplateOnWire(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		kind, target string
		denied       bool
	}{
		{"pbx-outgoing", "3100", false},
		{"pbx-incoming", "", false},
		{"pbx-outgoing", "3100", true},
	} {
		name := tc.kind
		if tc.denied {
			name += "/registration-denied"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			pbx := prackWireSocket(t, ctx)
			port := pbx.LocalAddr().(*net.UDPAddr).Port
			duration := 3
			built, err := templates.Build(templates.Request{
				Kind: tc.kind, Name: name, Extension: "200", TargetNumber: tc.target,
				PBXInstanceID: "loopback-pbx", PBXHost: "127.0.0.1", PBXPort: port, Transport: "UDP",
				AuthID: "alice", AuthPassword: "wire-pass", RegisterIntervalSeconds: 720,
				CallDurationSeconds: &duration,
			}, 0)
			if err != nil {
				t.Fatal(err)
			}
			engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
			engine.SetContext(ports.WithLiveRTP(ctx))
			scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", built.Name, built.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			started := make(chan error, 1)
			go func() {
				started <- engine.StartScenario(scenario.ID)
				close(started)
			}()
			defer func() {
				cancel()
				<-started
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			}()
			first, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			if first.To().Address.User != "200" || first.Contact() == nil || first.Contact().Address.User != "200" || first.Contact().Address.Host != addr.IP.String() || first.Contact().Address.Port != addr.Port || headerValue(first.GetHeader("Expires")) != "720" {
				t.Fatal("registration did not advertise the requested extension, listener and expiry")
			}
			challenge := sip.NewResponseFromRequest(first, 401, "Unauthorized", nil)
			challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="challenge", algorithm=MD5`))
			writePRACKWire(t, pbx, addr, challenge)
			reg, _ := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			credentials, err := digest.ParseCredentials(headerValue(reg.GetHeader("Authorization")))
			hash := func(text string) string { return fmt.Sprintf("%x", md5.Sum([]byte(text))) }
			want := hash(hash("alice:pbx:wire-pass") + ":challenge:" + hash("REGISTER:"+reg.Recipient.String()))
			if err != nil || credentials.Username != "alice" || credentials.Response != want || reg.CallID().Value() != first.CallID().Value() || reg.CSeq().SeqNo <= first.CSeq().SeqNo {
				t.Fatal("missing authenticated REGISTER retry for the configured account")
			}
			if tc.denied {
				writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(reg, 403, "Forbidden", nil))
				var denied *diago.RegisterResponseError
				if err := <-started; !errors.As(err, &denied) || denied.RegisterRes.StatusCode != 403 || engine.IsRunning() {
					t.Fatalf("registration denial must prevent scenario startup: %v", err)
				}
				return
			}
			writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(reg, 200, "OK", nil))
			if err := <-started; err != nil {
				t.Fatal(err)
			}
			var invite *sip.Request
			if tc.kind == "pbx-incoming" {
				invite = prackWireInvite(pbx, addr, "inbound-call")
				invite.Recipient = reg.Contact().Address
				invite.RemoveHeader("Supported")
				invite.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				invite.SetBody([]byte(wsAudioSDP))
				writePRACKWire(t, pbx, addr, invite)
				ring := readPRACKWireResponse(t, pbx, sip.INVITE, 180)
				answer := readPRACKWireResponse(t, pbx, sip.INVITE, 200)
				if ring.CallID().Value() != invite.CallID().Value() || answer.CallID().Value() != invite.CallID().Value() || len(answer.Body()) == 0 {
					t.Fatal("missing ringing or SDP answer on incoming call")
				}
				writePRACKWire(t, pbx, addr, prackWireRequest(invite, answer, sip.ACK, invite.CSeq().SeqNo, "incoming-ack"))
			} else {
				invite, addr = readCorrelationWireRequest(t, pbx, sip.INVITE)
				if invite.From().Address.User != "200" || invite.Recipient.User != "3100" || invite.Recipient.Port != port {
					t.Fatal("PBX received the wrong caller or destination")
				}
				answer := sip.NewResponseFromRequest(invite, 200, "OK", nil)
				answer.AppendHeader(&sip.ContactHeader{Address: invite.Recipient})
				answer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				answer.SetBody([]byte(wsAudioSDP))
				writePRACKWire(t, pbx, addr, answer)
				ack, _ := readCorrelationWireRequest(t, pbx, sip.ACK)
				if ack.CallID().Value() != invite.CallID().Value() {
					t.Fatal("ACK on wrong dialog")
				}
			}
			bye, remote := readCorrelationWireRequest(t, pbx, sip.BYE)
			var silentSince, silentFor int64
			for _, event := range events.GetEventsByName(ports.EventRTPTraffic) {
				data := event.Data
				if data["sipCallId"] != invite.CallID().Value() || data["final"] == true {
					continue
				}
				if data["rxActive"] != true || data["rxEnabled"] != true || data["received"] != uint64(0) {
					silentSince = 0
					continue
				}
				at := data["timestamp"].(int64)
				if silentSince == 0 {
					silentSince = at
				}
				silentFor = at - silentSince
				if silentFor >= 1000 {
					break
				}
			}
			if silentFor < 1000 {
				t.Fatal("silent PBX call ended before a live no-RX warning could appear")
			}
			if bye.CallID().Value() != invite.CallID().Value() || bye.CallID().Value() == reg.CallID().Value() {
				t.Fatal("call and registration dialogs were not independent")
			}
			writePRACKWire(t, pbx, remote, sip.NewResponseFromRequest(bye, 200, "OK", nil))
			last, remote := readCorrelationWireRequest(t, pbx, sip.REGISTER)
			if last.CallID().Value() != reg.CallID().Value() || headerValue(last.GetHeader("Expires")) != "0" || last.Contact().Address.String() != reg.Contact().Address.String() {
				t.Fatal("did not unregister the original Contact")
			}
			writePRACKWire(t, pbx, remote, sip.NewResponseFromRequest(last, 200, "OK", nil))
			if !waitForEvent(t, events, EventCompleted, time.Second) {
				t.Fatalf("registered call failed: %v", events.GetEventsByName(EventFailed))
			}
		})
	}
}
