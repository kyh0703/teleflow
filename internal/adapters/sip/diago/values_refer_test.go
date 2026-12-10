package diago

import (
	"context"
	"testing"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

type valuesReferDialog struct {
	*fakeTransferDialog
	options diago.InviteClientOptions
}

func (d *valuesReferDialog) Invite(ctx context.Context, options diago.InviteClientOptions) (*diago.DialogMedia, error) {
	d.options = options
	return d.fakeTransferDialog.Invite(ctx, options)
}

func TestHandleAnswerReferUsesTrunkPoolRowCaller(t *testing.T) {
	for _, tc := range []struct {
		name, ani, sourceDN, want string
	}{
		{"row caller", "{{caller}}", "1001", "1001"},
		{"literal caller", "1000", "", "1000"},
		{"anonymous caller", "{{caller}}", "", "Anonymous"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ex, _ := newTestExecutor(t)
			node := &GraphNode{ID: "answer", Type: "command", Command: "Answer", Data: map[string]any{}}
			if tc.sourceDN != "" {
				node.Data["sourceDn"] = tc.sourceDN
			}
			instance := &ManagedInstance{Config: SipInstanceConfig{Kind: "trunk", ANI: tc.ani, PBXHost: "127.0.0.1"}, Port: 5060}
			dialog := &valuesReferDialog{fakeTransferDialog: newFakeTransferDialogWithCallID("referred-call")}
			dialog.dialogSIP.InviteRequest.Recipient = sip.Uri{Scheme: "sip", User: "300", Host: "127.0.0.1"}
			dialog.dialogSIP.InviteRequest.AppendHeader(sip.NewHeader(correlationHeader, "01234567-89ab-4cde-8fab-0123456789ab"))
			if err := ex.handleAnswerRefer(instance, "pool", "primary", node, dialog); err != nil {
				t.Fatal(err)
			}
			var from *sip.FromHeader
			var contact *sip.ContactHeader
			for _, header := range dialog.options.Headers {
				switch value := header.(type) {
				case *sip.FromHeader:
					from = value
				case *sip.ContactHeader:
					contact = value
				}
			}
			if from == nil || from.Address.User != tc.want || contact == nil || contact.Address.User != tc.want {
				t.Fatalf("want referred From and Contact user %q, got %v / %v", tc.want, from, contact)
			}
		})
	}
}
