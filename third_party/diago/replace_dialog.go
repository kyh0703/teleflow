package diago

import (
	"context"
	"strings"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

func (p *DialogCachePool) validateReplaces(req *sip.Request) (int, string) {
	r, present, err := InviteReplaces(req)
	if !present {
		return 0, ""
	}
	if err != nil || hasDialogTag(req.To()) {
		return sip.StatusBadRequest, "Bad Request"
	}

	ctx := context.Background()
	server, err := p.server.DialogLoad(ctx, sip.DialogIDMake(r.CallID, r.ToTag, r.FromTag))
	if err == nil && server.LoadState() == sip.DialogStateConfirmed && r.matches(server.DialogSIP(), false) {
		return r.validateConfirmed()
	}
	client, err := p.client.DialogLoad(ctx, sip.DialogIDMake(r.CallID, r.FromTag, r.ToTag))
	if err == nil && client.LoadState() == sip.DialogStateConfirmed && r.matches(client.DialogSIP(), true) {
		return r.validateConfirmed()
	}
	return sip.StatusCallTransactionDoesNotExists, "Call/Transaction Does Not Exist"
}

func (r Replaces) matches(d *sipgo.Dialog, client bool) bool {
	id := d.InviteRequest.CallID()
	if id == nil || id.Value() != r.CallID || d.InviteResponse == nil {
		return false
	}
	from := d.InviteRequest.From()
	if from == nil {
		return false
	}
	fromTag, toTag := tagParam(from.Params), dialogTag(d.InviteResponse.To())
	if client {
		fromTag, toTag = toTag, fromTag
	}
	return fromTag == r.FromTag && toTag == r.ToTag
}

func (r Replaces) validateConfirmed() (int, string) {
	if r.earlyOnly {
		return sip.StatusBusyHere, "Busy Here"
	}
	return 0, ""
}

func hasDialogTag(header *sip.ToHeader) bool {
	if header == nil {
		return false
	}
	for _, param := range header.Params {
		if strings.EqualFold(param.K, "tag") {
			return true
		}
	}
	return false
}

func dialogTag(header *sip.ToHeader) string {
	if header == nil {
		return ""
	}
	return tagParam(header.Params)
}

func tagParam(params sip.HeaderParams) string {
	for _, param := range params {
		if strings.EqualFold(param.K, "tag") {
			return param.V
		}
	}
	return ""
}
