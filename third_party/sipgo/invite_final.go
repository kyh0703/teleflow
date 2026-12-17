package sipgo

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/emiago/sipgo/sip"
)

const inviteCleanupTimeout = 3 * time.Second

type inviteFinals struct {
	mu        sync.Mutex
	invite    *sip.Request
	ua        DialogUA
	settled   bool
	winner    string
	ack       *sip.Request
	ackClient *Client
	pending   map[string]*sip.Response
	losers    map[string]*acceptedInviteLeg
	sequence  map[string]uint32
}

type acceptedInviteLeg struct {
	ack *sip.Request
	bye *sip.Request
}

func (s *DialogClientSession) trackInviteFinals(tx sip.ClientTransaction) {
	f := &inviteFinals{invite: s.InviteRequest.Clone(), ua: *s.UA}
	s.inviteFinals = f
	tx.OnRetransmission(f.observe)
}

func (s *DialogClientSession) NoteInviteDialogCSeq(req *sip.Request) {
	f := s.inviteFinals
	if f == nil || req.To() == nil || req.CSeq() == nil {
		return
	}
	tag := req.To().Params.GetOr("tag", "")
	f.mu.Lock()
	if f.sequence == nil {
		f.sequence = make(map[string]uint32)
	}
	f.sequence[tag] = max(f.sequence[tag], req.CSeq().SeqNo)
	f.mu.Unlock()
}

func (f *inviteFinals) acceptedTag(res *sip.Response) string {
	if res == nil || !res.IsSuccess() || res.To() == nil || res.From() == nil || res.CallID() == nil || res.CSeq() == nil {
		return ""
	}
	if res.CallID().Value() != f.invite.CallID().Value() || res.CSeq().MethodName != sip.INVITE || res.CSeq().SeqNo != f.invite.CSeq().SeqNo ||
		res.From().Params.GetOr("tag", "") != f.invite.From().Params.GetOr("tag", "") {
		return ""
	}
	return res.To().Params.GetOr("tag", "")
}

func (f *inviteFinals) settle(winner string) uint32 {
	f.mu.Lock()
	f.settled, f.winner = true, winner
	pending := f.pending
	f.pending = nil
	sequence := max(f.invite.CSeq().SeqNo, f.sequence[winner])
	f.mu.Unlock()
	for _, res := range pending {
		f.observe(res)
	}
	return sequence
}

func (f *inviteFinals) setAck(template *sip.Request, client *Client) {
	f.mu.Lock()
	f.ack, f.ackClient = template, client
	f.mu.Unlock()
}

func (f *inviteFinals) observe(res *sip.Response) {
	tag := f.acceptedTag(res)
	if tag == "" {
		return
	}
	f.mu.Lock()
	if !f.settled {
		if f.pending == nil {
			f.pending = make(map[string]*sip.Response)
		}
		f.pending[tag] = res
		f.mu.Unlock()
		return
	}
	if f.winner == tag {
		ack, client := f.ack, f.ackClient
		f.mu.Unlock()
		if ack != nil {
			if err := client.WriteRequest(ack.Clone(), ClientRequestBuild); err != nil {
				client.log.Warn("Failed to resend INVITE ACK", "error", err)
			}
		}
		return
	}
	f.mu.Unlock()
	bye, err := f.ackUnwanted(res, tag)
	if err != nil {
		f.ua.Client.log.Warn("Failed to ACK unselected INVITE dialog", "error", err)
		return
	}
	if bye != nil {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), inviteCleanupTimeout)
			defer cancel()
			if err := f.sendBye(ctx, bye); err != nil {
				f.ua.Client.log.Warn("Failed to release unselected INVITE dialog", "error", err)
			}
		}()
	}
}

func writeReInviteAck(client *Client, ack *sip.Request, tx sip.ClientTransaction) error {
	if err := ClientRequestBuild(client, ack); err != nil {
		return err
	}
	template := ack.Clone()
	callID, cseq := template.CallID().Value(), template.CSeq().SeqNo
	fromTag, toTag := template.From().Params.GetOr("tag", ""), template.To().Params.GetOr("tag", "")
	tx.OnRetransmission(func(res *sip.Response) {
		if res == nil || !res.IsSuccess() || res.CallID() == nil || res.CSeq() == nil || res.From() == nil || res.To() == nil ||
			res.CallID().Value() != callID || res.CSeq().SeqNo != cseq || res.CSeq().MethodName != sip.INVITE ||
			res.From().Params.GetOr("tag", "") != fromTag || res.To().Params.GetOr("tag", "") != toTag {
			return
		}
		if err := client.WriteRequest(template.Clone(), ClientRequestBuild); err != nil {
			client.log.Warn("Failed to resend re-INVITE ACK", "error", err)
		}
	})
	return client.WriteRequest(ack, ClientRequestBuild)
}

func (f *inviteFinals) reject(ctx context.Context, res *sip.Response) error {
	tag := f.acceptedTag(res)
	if tag == "" {
		return errors.New("cannot release an unmatched INVITE response")
	}
	f.mu.Lock()
	delete(f.pending, tag)
	f.mu.Unlock()
	bye, err := f.ackUnwanted(res, tag)
	f.settle("")
	if err != nil || bye == nil {
		return err
	}
	return f.sendBye(ctx, bye)
}

func (f *inviteFinals) ackUnwanted(res *sip.Response, tag string) (*sip.Request, error) {
	f.mu.Lock()
	leg := f.losers[tag]
	if leg == nil {
		d := DialogClientSession{Dialog: Dialog{InviteRequest: f.invite, InviteResponse: res}, UA: &f.ua}
		d.lastCSeqNo.Store(max(f.invite.CSeq().SeqNo, f.sequence[tag]))
		ack, bye := newAckRequestUAC(f.invite, res, f.invite.Contact(), nil), newByeRequestUAC(f.invite, res, nil)
		if err := d.buildReq(ack, &f.ua.ContactHDR); err != nil {
			f.mu.Unlock()
			return nil, err
		}
		if err := d.buildReq(bye, &f.ua.ContactHDR); err != nil {
			f.mu.Unlock()
			return nil, err
		}
		_ = ClientRequestAddVia(f.ua.Client, ack)
		leg = &acceptedInviteLeg{ack: ack, bye: bye}
		if f.losers == nil {
			f.losers = make(map[string]*acceptedInviteLeg)
		}
		f.losers[tag] = leg
	}
	f.mu.Unlock()
	if err := f.ua.Client.WriteRequest(leg.ack.Clone(), ClientRequestBuild); err != nil {
		return nil, err
	}
	f.mu.Lock()
	bye := leg.bye
	leg.bye = nil
	f.mu.Unlock()
	return bye, nil
}

func (f *inviteFinals) sendBye(ctx context.Context, req *sip.Request) error {
	res, err := f.ua.Client.Do(ctx, req, ClientRequestBuild)
	if err != nil {
		return err
	}
	if !res.IsSuccess() {
		return fmt.Errorf("BYE rejected: %s", res.StartLine())
	}
	return nil
}
