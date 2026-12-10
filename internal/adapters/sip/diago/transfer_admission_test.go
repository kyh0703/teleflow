package diago

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func TestReplacingInviteRejectsMalformedOrUnmatchedConsult(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, _ := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "100"}, SipInstanceConfig{ID: "target", DN: "300"})
	defer ex.sessions.CloseAll()
	connectTransferWireCall(t, ctx, ex, "caller", "target", "consult")
	consult, _ := ex.sessions.GetDialog("caller", "consult")
	target := consult.(transferTargetDialog).RemoteContact().Address
	old := consult.DialogSIP()
	fromTag, _ := old.InviteRequest.From().Params.Get("tag")
	toTag, _ := old.InviteResponse.To().Params.Get("tag")
	tuple := fmt.Sprintf("%s;from-tag=%s;to-tag=%s", old.InviteRequest.CallID().Value(), fromTag, toTag)
	sender, err := ex.im.GetInstance("caller")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		header string
		status int
	}{
		{tuple + ";FRom-TAG=other", 400},
		{strings.Replace(tuple, "from-tag="+fromTag, "from-tag=wrong"+fromTag, 1), 481},
	} {
		dialog, err := sender.UA.NewDialog(*target.Clone(), diago.NewDialogOptions{})
		if err != nil {
			t.Fatal(err)
		}
		dialog.InviteRequest.AppendHeader(sip.NewHeader("Replaces", tc.header))
		_, err = dialog.Invite(ctx, diago.InviteClientOptions{})
		_ = dialog.Close()
		var response *sipgo.ErrDialogResponse
		if !errors.As(err, &response) || response.Res.StatusCode != tc.status {
			t.Fatalf("replacing INVITE %q, wanted %d: %v", tc.header, tc.status, err)
		}
	}

	refer := sip.NewRequest(sip.REFER, target)
	escaped := url.QueryEscape(tuple)
	refer.AppendHeader(sip.NewHeader("Refer-To", "<"+target.String()+"?Replaces="+escaped+"&Replaces="+escaped+">"))
	res, err := consult.Do(ctx, refer)
	if err != nil || res.StatusCode != sip.StatusBadRequest {
		t.Fatalf("malformed REFER must fail instead of becoming a blind transfer: %v / %v", err, res)
	}
	if consult.Context().Err() != nil {
		t.Fatal("invalid replacement closed the consult dialog")
	}
}

func TestScenarioCleanupTagsRealBYE(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "100"}, SipInstanceConfig{ID: "target", DN: "300"})
	ex.engine.mu.Lock()
	ex.engine.executor = ex
	ex.engine.mu.Unlock()
	connectTransferWireCall(t, ctx, ex, "caller", "target", "call")
	ex.engine.cleanup()

	var sawInvite, sawCleanupBYE bool
	for _, e := range events.GetEventsByName(EventActionLog) {
		msg, _ := e.Data["sipMessage"].(map[string]any)
		if e.Data["source"] != "sip" || msg["messageType"] != "request" {
			continue
		}
		switch msg["method"] {
		case "INVITE":
			sawInvite = true
			if e.Data["scenarioCleanup"] != nil {
				t.Fatalf("normal call traffic marked as cleanup: %v", e.Data)
			}
		case "BYE":
			sawCleanupBYE = true
			if e.Data["scenarioCleanup"] != true {
				t.Fatalf("scenario teardown BYE was published as live call traffic: %v", e.Data)
			}
		}
	}
	if !sawInvite || !sawCleanupBYE {
		t.Fatalf("missing loopback wire INVITE or teardown BYE: %t / %t", sawInvite, sawCleanupBYE)
	}
}
