package diago

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"strconv"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

var errContinueReliableInvite = errors.New("continue waiting for reliable provisional responses")

type reliableInviteKey struct {
	branch, callID, fromTag string
	cseq                    uint32
}

type reliableClientProvisional struct {
	beforeSend func(*sip.Request) func()
	onMedia    func(*DialogMedia, *sip.Response)
	invite     reliableInviteKey
	forks      map[string]*reliableClientFork
	winner     *reliableClientFork
}

type reliableClientFork struct {
	rseq, sent uint32
	contact    sip.Uri
	routes     []*sip.RouteHeader
	sdp        []byte
	acks       []*reliableClientAck
}

type reliableClientAck struct {
	done chan struct{}
	err  error
}

func reliableTransaction(msg sip.Message, method sip.RequestMethod) (reliableInviteKey, bool) {
	via, callID, from, cseq := msg.Via(), msg.CallID(), msg.From(), msg.CSeq()
	if via == nil || callID == nil || from == nil || cseq == nil || cseq.MethodName != method || cseq.SeqNo > maxReliableSequence {
		return reliableInviteKey{}, false
	}
	key := reliableInviteKey{branch: reliableTag(via.Params, "branch"), callID: callID.Value(), fromTag: reliableTag(from.Params, "tag"), cseq: cseq.SeqNo}
	return key, key.branch != "" && key.callID != "" && key.fromTag != ""
}

func (d *DialogClientSession) onReliableResponse(ctx context.Context, med *DialogMedia, next func(*sip.Response) error, res *sip.Response) error {
	reliable := res.IsProvisional() && res.StatusCode > sip.StatusTrying && Has100rel(res, "Require")
	state := d.reliable
	if reliable && state == nil {
		return errors.New("peer requires 100rel but reliable provisional responses are not enabled")
	}
	if state != nil {
		invite, ok := reliableTransaction(d.InviteRequest, sip.INVITE)
		response, responseOK := reliableTransaction(res, sip.INVITE)
		if !ok || !responseOK || invite != response {
			if res.IsProvisional() {
				return nil
			}
			return errors.New("final response does not match initial INVITE transaction")
		}
		if state.invite != invite {
			state.invite, state.forks = invite, nil
		}
		if reliable {
			fork, req, err := state.preparePRACK(d.InviteRequest, res, d.UA.RewriteContact)
			if err != nil {
				return err
			}
			if req == nil {
				return nil
			}
			if next != nil {
				if err := next(res); err != nil {
					return err
				}
			}
			if HasSDP(res) {
				if len(fork.sdp) != 0 && !bytes.Equal(fork.sdp, res.Body()) {
					return errors.New("a new SDP offer in a subsequent reliable provisional response is not supported")
				}
				fork.sdp = res.Body()
				if state.onMedia != nil {
					state.onMedia(med, res)
				}
			}
			return state.sendPRACK(ctx, d.UA.Client, fork, req)
		}
		if res.IsSuccess() && res.To() != nil {
			state.winner = state.forks[reliableTag(res.To().Params, "tag")]
		}
		if res.StatusCode == sip.StatusSessionInProgress && HasSDP(res) && state.onMedia != nil {
			state.onMedia(med, res)
		}
	}
	if next != nil {
		return next(res)
	}
	return nil
}

func (s *reliableClientProvisional) preparePRACK(invite *sip.Request, res *sip.Response, rewrite bool) (*reliableClientFork, *sip.Request, error) {
	rseq, ok := ReliableSequence(res)
	if !ok || res.To() == nil {
		return nil, nil, nil
	}
	tag := reliableTag(res.To().Params, "tag")
	if tag == "" {
		return nil, nil, nil
	}
	if HasSDP(res) && !HasSDP(invite) {
		return nil, nil, errors.New("reliable provisional SDP with a delayed offer is not supported")
	}
	fork := s.forks[tag]
	if fork == nil && rseq > maxReliableSequence || fork != nil && (fork.rseq == ^uint32(0) || rseq != fork.rseq+1) {
		return nil, nil, nil
	}
	if fork == nil {
		contact := res.Contact()
		if contact == nil || contact.Address.Host == "" || contact.Address.Wildcard || len(res.GetHeaders("contact"))+len(res.GetHeaders("m")) != 1 {
			return nil, nil, nil
		}
		routes, ok := reliableRouteSet(res)
		if !ok {
			return nil, nil, nil
		}
		fork = &reliableClientFork{contact: contact.Address, routes: routes}
		if s.forks == nil {
			s.forks = make(map[string]*reliableClientFork)
		}
		s.forks[tag] = fork
	}
	if fork.sent >= maxReliableSequence-s.invite.cseq {
		return nil, nil, errors.New("dialog CSeq exhausted while generating PRACK")
	}
	fork.rseq = rseq
	fork.sent++
	req := reliableDialogRequest(sip.PRACK, invite, res, fork.contact, fork.routes, s.invite.cseq+fork.sent, rewrite)
	req.AppendHeader(sip.NewHeader("RAck", fmt.Sprintf("%d %d INVITE", rseq, s.invite.cseq)))
	return fork, req, nil
}

func reliableRouteSet(res *sip.Response) ([]*sip.RouteHeader, bool) {
	headers := res.GetHeaders("record-route")
	if len(headers) == 0 {
		return nil, true
	}
	routes := make([]*sip.RouteHeader, 0, len(headers))
	for i := len(headers) - 1; i >= 0; i-- {
		h := headers[i]
		route := &sip.RouteHeader{}
		if _, err := sip.ParseAddressValue(h.Value(), &route.Address, nil); err != nil || route.Address.Host == "" {
			return nil, false
		}
		routes = append(routes, route)
	}
	return routes, true
}

func reliableDialogRequest(method sip.RequestMethod, invite *sip.Request, res *sip.Response, contact sip.Uri, routes []*sip.RouteHeader, seq uint32, rewrite bool) *sip.Request {
	req := sip.NewRequest(method, *contact.Clone())
	req.AppendHeader(sip.HeaderClone(invite.From()))
	req.AppendHeader(sip.HeaderClone(res.To()))
	req.AppendHeader(sip.HeaderClone(invite.CallID()))
	req.AppendHeader(&sip.CSeqHeader{SeqNo: seq, MethodName: method})
	req.SetTransport(invite.Transport())
	if len(routes) != 0 {
		first := routes[0].Address
		if !first.UriParams.Has("lr") {
			req.Recipient = *first.Clone()
			routes = routes[1:]
			port := first.Port
			if port == 0 {
				port = sip.DefaultPort(req.Transport())
			}
			req.SetDestination(net.JoinHostPort(first.Host, strconv.Itoa(port)))
			for _, route := range routes {
				req.AppendHeader(sip.HeaderClone(route))
			}
			req.AppendHeader(&sip.RouteHeader{Address: *contact.Clone()})
			return req
		}
		for _, route := range routes {
			req.AppendHeader(sip.HeaderClone(route))
		}
	} else if rewrite {
		req.SetDestination(res.Source())
	}
	return req
}

func (s *reliableClientProvisional) sendPRACK(ctx context.Context, client *sipgo.Client, fork *reliableClientFork, req *sip.Request) error {
	if err := sipgo.ClientRequestBuild(client, req); err != nil {
		return err
	}
	if s.beforeSend != nil {
		defer s.beforeSend(req)()
	}
	tx, err := client.TransactionRequest(ctx, req, func(*sipgo.Client, *sip.Request) error { return nil })
	if err != nil {
		return fmt.Errorf("send PRACK: %w", err)
	}
	ack := &reliableClientAck{done: make(chan struct{})}
	fork.acks = append(fork.acks, ack)
	go ack.wait(ctx, tx, req)
	return nil
}

func (a *reliableClientAck) wait(ctx context.Context, tx sip.ClientTransaction, req *sip.Request) {
	defer close(a.done)
	defer tx.Terminate()
	key, _ := reliableTransaction(req, sip.PRACK)
	tag := reliableTag(req.To().Params, "tag")
	for {
		select {
		case res := <-tx.Responses():
			response, ok := reliableTransaction(res, sip.PRACK)
			if !ok || key != response || res.To() == nil || reliableTag(res.To().Params, "tag") != tag || res.IsProvisional() {
				continue
			}
			if !res.IsSuccess() {
				a.err = fmt.Errorf("PRACK failed: %s", res.StartLine())
			}
			return
		case <-ctx.Done():
			a.err = fmt.Errorf("wait for PRACK: %w", ctx.Err())
			return
		case <-tx.Done():
			a.err = errors.Join(errors.New("PRACK transaction ended before final response"), tx.Err())
			return
		}
	}
}

func (s *reliableClientFork) confirm(ctx context.Context) error {
	for _, ack := range s.acks {
		select {
		case <-ack.done:
			if ack.err != nil {
				return ack.err
			}
		case <-ctx.Done():
			return fmt.Errorf("wait for PRACK: %w", ctx.Err())
		}
	}
	return nil
}

func (d *DialogClientSession) applyReliableInviteSequence(count uint32) {
	if count == 0 {
		return
	}
	ua := *d.UA
	client := *ua.Client
	client.TxRequester = reliableClientRequester{client: ua.Client, offset: count}
	ua.Client = &client
	d.UA = &ua
}

func (d *DialogClientSession) ackAfterReliableInvite(res *sip.Response) error {
	contact := res.Contact()
	if contact == nil {
		return errors.New("no Contact in re-INVITE response")
	}
	routes, ok := reliableRouteSet(d.InviteResponse)
	if !ok {
		return errors.New("invalid dialog route set")
	}
	req := reliableDialogRequest(sip.ACK, d.InviteRequest, res, contact.Address, routes, res.CSeq().SeqNo, d.UA.RewriteContact)
	return d.UA.Client.WriteRequest(req)
}

func (d *DialogClientSession) endReliableInvite(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), sip.T1)
	defer cancel()
	if err := d.Ack(ctx); err != nil {
		return err
	}
	return d.Bye(ctx)
}

type reliableClientRequester struct {
	client *sipgo.Client
	offset uint32
}

func (r reliableClientRequester) Request(ctx context.Context, req *sip.Request) (sip.ClientTransaction, error) {
	if !req.IsAck() {
		if req.CSeq().SeqNo > maxReliableSequence-r.offset {
			return nil, errors.New("dialog CSeq exhausted after PRACK")
		}
		req.CSeq().SeqNo += r.offset
	}
	if next := r.client.TxRequester; next != nil {
		return next.Request(ctx, req)
	}
	if req.IsAck() {
		return nil, r.client.TransportLayer().WriteMsg(req)
	}
	return r.client.TransactionLayer().Request(ctx, req)
}
