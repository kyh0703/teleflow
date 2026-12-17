package diago

import (
	"context"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type requestSendObserver func(*sip.Request) func()

func WithRequestSendObserver(before func(*sip.Request) func()) DiagoOption {
	return func(dg *Diago) { dg.beforeRequestSend = before }
}

func (dg *Diago) observeClientRequests(client *sipgo.Client) *sipgo.Client {
	return dg.beforeRequestSend.wrapClient(client)
}

func (before requestSendObserver) wrapClient(client *sipgo.Client) *sipgo.Client {
	if before == nil {
		return client
	}
	wrapped := *client
	wrapped.TxRequester = observedSIPRequester{client, before}
	return &wrapped
}

type observedSIPRequester struct {
	client *sipgo.Client
	before requestSendObserver
}

func (r observedSIPRequester) Request(ctx context.Context, req *sip.Request) (sip.ClientTransaction, error) {
	defer r.before(req)()
	if request := r.client.TxRequester; request != nil {
		return request.Request(ctx, req)
	}
	if req.IsAck() {
		return nil, r.client.TransportLayer().WriteMsg(req)
	}
	return r.client.TransactionLayer().Request(ctx, req)
}
