package sipgo

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"github.com/emiago/sipgo/sip"
	"github.com/icholy/digest"
)

type DialogClientSession struct {
	Dialog
	// dc       *DialogClient
	inviteTx     sip.ClientTransaction
	UA           *DialogUA
	inviteFinals *inviteFinals

	// onClose triggers when user calls Close
	onClose func()
}

func (s *DialogClientSession) LocalContact() *sip.ContactHeader {
	if contact := s.localEndpoint.Load().contactOr(nil); contact != nil {
		return contact.Clone()
	}
	if s.InviteRequest != nil {
		if contact := s.InviteRequest.Contact(); contact != nil {
			return contact.Clone()
		}
	}
	return s.UA.ContactHDR.Clone()
}

func (s *DialogClientSession) LocalClient() *Client {
	return s.localEndpoint.Load().clientOr(s.UA.Client)
}

func (s *DialogClientSession) ReadBye(req *sip.Request, tx sip.ServerTransaction) error {
	s.setState(sip.DialogStateEnded)

	res := sip.NewResponseFromRequest(req, 200, "OK", nil)
	if err := tx.Respond(res); err != nil {
		return err
	}
	defer s.Close() // Delete our dialog always
	if !s.InviteResponse.IsSuccess() {
		defer s.inviteTx.Terminate()
	}

	// select {
	// case <-tx.Done():
	// 	return tx.Err()
	// }
	return nil
}

// Do sends request and waits final response using Dialog rules
// For more control use TransactionRequest
//
// NOTE:
// It does not provide INVITE CANCEL as it could be REINVITE
// Use WaitAnswer when creating initial INVITE to have CANCEL sending.
func (s *DialogClientSession) Do(ctx context.Context, req *sip.Request) (*sip.Response, error) {
	tx, err := s.TransactionRequest(ctx, req)
	if err != nil {
		return nil, err
	}
	defer tx.Terminate()
	for {
		select {
		case res := <-tx.Responses():
			if res.IsProvisional() {
				continue
			}
			return res, nil

		case <-tx.Done():
			return nil, tx.Err()

		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

// TransactionRequest is doing subsequent client DIALOG request based on RFC after initial session (INVITE) setup
// https://www.rfc-editor.org/rfc/rfc3261#section-12.2.1
// This ensures that you have proper request done within dialog. You should avoid setting any Dialog header (cseq, from, to, callid)
func (s *DialogClientSession) TransactionRequest(ctx context.Context, req *sip.Request) (sip.ClientTransaction, error) {
	endpoint := s.requestEndpoint(ctx)
	if err := s.buildReq(req, endpoint.contactOr(&s.UA.ContactHDR)); err != nil {
		return nil, err
	}

	// Passing option to avoid CSEQ apply
	return endpoint.clientOr(s.UA.Client).TransactionRequest(ctx, req, s.requestValidate)
}

func (s *DialogClientSession) WriteRequest(req *sip.Request) error {
	endpoint := s.localEndpoint.Load()
	if err := s.buildReq(req, endpoint.contactOr(&s.UA.ContactHDR)); err != nil {
		return err
	}
	return endpoint.clientOr(s.UA.Client).WriteRequest(req, s.requestValidate)
}

func (s *DialogClientSession) requestValidate(c *Client, req *sip.Request) error {
	if req.Via() == nil {
		ClientRequestAddVia(c, req)
	}
	// Makes sure Content-Length is present
	if req.Body() == nil {
		req.SetBody(nil)
	}
	return nil
}

func (s *DialogClientSession) buildReq(req *sip.Request, contact *sip.ContactHeader) error {
	var routes []*sip.RouteHeader
	if s.InviteResponse != nil {
		var err error
		routes, err = sip.ClientDialogRouteSet(s.InviteResponse)
		if err != nil {
			return err
		}
	}
	// Keep any request inside dialog
	// var mustHaveHeaders []sip.Header = nil
	mustHaveHeaders := make([]sip.Header, 0, 5)
	if h, invH := req.From(), s.InviteRequest.From(); h == nil {
		mustHaveHeaders = append(mustHaveHeaders, sip.HeaderClone(invH))
	}

	if h, invH := req.To(), s.InviteResponse.To(); h == nil && invH != nil {
		mustHaveHeaders = append(mustHaveHeaders, sip.HeaderClone(invH))
	}

	if h, invH := req.CallID(), s.InviteRequest.CallID(); h == nil {
		mustHaveHeaders = append(mustHaveHeaders, sip.HeaderClone(invH))
	}

	if h := req.MaxForwards(); h == nil {
		maxFwd := sip.MaxForwardsHeader(70)
		mustHaveHeaders = append(mustHaveHeaders, &maxFwd)
	}

	cseq := req.CSeq()
	if cseq == nil {
		cseq = &sip.CSeqHeader{
			SeqNo:      s.InviteRequest.CSeq().SeqNo,
			MethodName: req.Method,
		}
		mustHaveHeaders = append(mustHaveHeaders, cseq)
	}
	if len(mustHaveHeaders) > 0 {
		req.PrependHeader(mustHaveHeaders...)
	}

	if req.IsCancel() {
		cseq.SeqNo = s.lastCSeqNo.Load()
	} else if !req.IsAck() {
		cseq.SeqNo = s.lastCSeqNo.Add(1)
	}

	req.SetTransport(s.InviteRequest.Transport())
	if len(routes) != 0 {
		sip.ApplyDialogRoute(req, routes)
	} else if s.InviteResponse != nil && s.UA.RewriteContact && req.Route() == nil &&
		(!req.IsAck() || req.MessageData.Destination() == "") {
		s.UA.applyContactRewrite(req, s.InviteResponse.Source())
	}

	if h := req.Contact(); h == nil {
		req.AppendHeader(contact.Clone())
	}

	return nil
}

// Close must be always called in order to cleanup some internal resources
// Consider that this will not send BYE or CANCEL or change dialog state
func (s *DialogClientSession) Close() error {
	if s.onClose != nil {
		s.onClose()
	}
	// s.ua.dialogs.Delete(s.ID)
	// s.setState(sip.DialogStateEnded)
	// ctx, _ := context.WithTimeout(context.Background(), sip.Timer_B)
	// return s.Bye(ctx)
	return nil
}

// Invite creates transaction and sends invite.
func (d *DialogClientSession) Invite(ctx context.Context, options ...ClientRequestOption) error {
	cli := d.UA.Client
	inviteReq := d.InviteRequest

	var err error
	d.inviteTx, err = func() (sip.ClientTransaction, error) {
		// Try overriding contact header with via or local connection host port
		if cont := inviteReq.Contact(); cont.Address.Port == 0 {
			return cli.newTransaction(ctx, inviteReq, func(conn sip.Connection) error {
				// Using via instead connection to avoid double parsing
				// host, port, err = sip.ParseAddr(conn.LocalAddr().String())
				via := inviteReq.Via()
				if cont.Address.Host == "" {
					cont.Address.Host = via.Host
					cont.Address.Port = via.Port
					return nil
				}

				// In case host is FQDN we will not override
				if via.Host == cont.Address.Host {
					cont.Address.Port = via.Port
				}
				return nil
			}, options...)
		}

		return cli.TransactionRequest(ctx, inviteReq, options...)
	}()

	if err == nil {
		d.lastCSeqNo.Store(inviteReq.CSeq().SeqNo)
		d.trackInviteFinals(d.inviteTx)
	}

	return err
}

type AnswerOptions struct {
	OnResponse func(res *sip.Response) error

	// For digest authentication
	Username string
	Password string
}

var (
	WaitAnswerForceCancelErr = errors.New("Context cancel forced")
)

// Retry stale digest nonces; see issue #329.
const maxAuthAttempts = 2

// WaitAnswer waits for success response or returns ErrDialogResponse in case non 2xx
// Canceling context while waiting 2xx will send Cancel request. It will block until 1xx provisional is not received
// If Canceling succesfull context.Canceled error is returned
// Returns errors:
// - ErrDialogResponse in case non 2xx response
// - any internal in case waiting answer failed for different reasons
func (s *DialogClientSession) WaitAnswer(ctx context.Context, opts AnswerOptions) error {
	tx, inviteRequest := s.inviteTx, s.InviteRequest
	if s.inviteFinals == nil {
		s.trackInviteFinals(tx)
	}
	var r *sip.Response
	var err error
	authAttempts := 0
	for i := 0; ; i++ {
		if i > 10 {
			// Preventing some long loops
			return fmt.Errorf("more than 10 responses received")
		}
		select {
		case r = <-tx.Responses():
			s.InviteResponse = r
			if ctx.Err() != nil {
				return s.inviteCancel(ctx, tx)
			}

			// just pass
		case <-ctx.Done():
			return s.inviteCancel(ctx, tx)
		case <-tx.Done():
			// tx.Err() can be empty
			return errors.Join(fmt.Errorf("transaction terminated"), tx.Err())
		}

		if opts.OnResponse != nil {
			if err := opts.OnResponse(r); err != nil {
				if r.IsSuccess() {
					cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), inviteCleanupTimeout)
					defer cancel()
					return errors.Join(err, s.inviteFinals.reject(cleanup, r))
				}
				return err
			}
		}

		if r.IsSuccess() {
			break
		}

		if r.IsProvisional() {
			continue
		}

		var proxyAuth bool
		var hasChallenge bool
		switch r.StatusCode {
		case sip.StatusProxyAuthRequired:
			if r.GetHeader("Proxy-Authenticate") != nil {
				proxyAuth = true
				hasChallenge = true
			}
		case sip.StatusUnauthorized:
			if r.GetHeader("WWW-Authenticate") != nil {
				hasChallenge = true
			}
		}

		if opts.Password != "" && hasChallenge && authAttempts < maxAuthAttempts {
			authAttempts++
			tx.Terminate()
			digopts := digest.Options{
				Method:   sip.INVITE.String(),
				URI:      inviteRequest.Recipient.Addr(),
				Username: opts.Username,
				Password: opts.Password,
			}
			var digestErr error
			if proxyAuth {
				digestErr = digestProxyAuthApply(inviteRequest, r, digopts)
			} else {
				digestErr = digestAuthApply(inviteRequest, r, digopts)
			}
			if digestErr != nil {
				return digestErr
			}

			inviteRequest.RemoveHeader("Via")
			tx, err = s.TransactionRequest(ctx, inviteRequest)
			if err != nil {
				return err
			}
			s.inviteTx = tx
			s.InviteResponse = nil
			s.trackInviteFinals(tx)
			continue
		}

		return &ErrDialogResponse{Res: r}
	}

	id, err := sip.DialogIDFromResponse(r)
	if err != nil {
		return err
	}
	tag := s.inviteFinals.acceptedTag(r)
	if tag == "" {
		return errors.New("successful response did not match the initial INVITE")
	}
	s.lastCSeqNo.Store(s.inviteFinals.settle(tag))
	s.inviteTx = tx
	s.InviteResponse = r
	s.ID = id
	s.setState(sip.DialogStateEstablished)
	return nil
}

type InviteCancel struct {
	Context context.Context
	Headers []sip.Header
}

func (*InviteCancel) Error() string {
	return "INVITE canceled by SIP CANCEL"
}

func (s *DialogClientSession) inviteCancel(ctx context.Context, tx sip.ClientTransaction) error {
	cause := context.Cause(ctx)
	if cause == WaitAnswerForceCancelErr {
		tx.Terminate()
		return ctx.Err()
	}
	explicit, _ := cause.(*InviteCancel)
	var cleanup context.Context
	if explicit != nil {
		cleanup = explicit.Context
	} else {
		var stop context.CancelFunc
		cleanup, stop = context.WithTimeout(context.WithoutCancel(ctx), inviteCleanupTimeout)
		defer stop()
	}

	rejectAnswer := func(res *sip.Response) error {
		err := ctx.Err()
		if explicit != nil {
			err = fmt.Errorf("INVITE answered during cancellation (SIP %d)", res.StatusCode)
		}
		return errors.Join(err, s.inviteFinals.reject(cleanup, res))
	}
	terminated := func() error {
		if explicit != nil {
			return errors.Join(errors.New("INVITE terminated during cancellation"), tx.Err())
		}
		return errors.Join(ctx.Err(), tx.Err())
	}
	res := s.InviteResponse
	if res == nil {
		select {
		case res = <-tx.Responses():
		case <-tx.Done():
			return terminated()
		case <-cleanup.Done():
			tx.Terminate()
			if explicit != nil {
				return cleanup.Err()
			}
			return ctx.Err()
		}
	}
	if res.IsSuccess() {
		return rejectAnswer(res)
	}
	if !res.IsProvisional() {
		if explicit != nil {
			return fmt.Errorf("INVITE ended before CANCEL: %w", &ErrDialogResponse{Res: res})
		}
		return ctx.Err()
	}

	cancel := newCancelRequest(s.InviteRequest)
	if explicit != nil {
		for _, header := range explicit.Headers {
			cancel.AppendHeader(header)
		}
	}
	cancelTx, cancelErr := s.UA.Client.TransactionRequest(cleanup, cancel, s.requestValidate)
	inviteResponses, inviteDone := tx.Responses(), tx.Done()
	var cancelResponses <-chan *sip.Response
	var cancelDone <-chan struct{}
	if cancelErr == nil {
		defer cancelTx.Terminate()
		cancelResponses, cancelDone = cancelTx.Responses(), cancelTx.Done()
	}
	for inviteResponses != nil || cancelResponses != nil {
		select {
		case res = <-inviteResponses:
			if res.IsSuccess() {
				return rejectAnswer(res)
			}
			if res.IsProvisional() {
				continue
			}
			if explicit == nil {
				return errors.Join(ctx.Err(), cancelErr)
			}
			if err := s.checkCancelResponse(res, sip.INVITE, sip.StatusRequestTerminated); err != nil {
				return err
			}
			inviteResponses, inviteDone = nil, nil
		case res := <-cancelResponses:
			if res.IsProvisional() {
				continue
			}
			if explicit != nil {
				cancelErr = s.checkCancelResponse(res, sip.CANCEL, sip.StatusOK)
			}
			cancelResponses, cancelDone = nil, nil
		case <-cancelDone:
			if explicit != nil {
				cancelErr = errors.Join(errors.New("CANCEL transaction terminated without a response"), cancelTx.Err())
			}
			cancelResponses, cancelDone = nil, nil
		case <-inviteDone:
			return terminated()
		case <-cleanup.Done():
			if inviteResponses != nil {
				tx.Terminate()
			}
			if explicit != nil {
				return errors.Join(cleanup.Err(), cancelErr)
			}
			return errors.Join(ctx.Err(), cancelErr)
		}
	}
	if cancelErr != nil {
		return cancelErr
	}
	return explicit
}

func (s *DialogClientSession) checkCancelResponse(res *sip.Response, method sip.RequestMethod, status int) error {
	req := s.InviteRequest
	if res.CallID() == nil || res.CallID().Value() != req.CallID().Value() ||
		res.CSeq() == nil || res.CSeq().MethodName != method || res.CSeq().SeqNo != req.CSeq().SeqNo ||
		res.From() == nil || res.From().Params.GetOr("tag", "") != req.From().Params.GetOr("tag", "") {
		return fmt.Errorf("unmatched %s response to canceled INVITE", method)
	}
	if res.StatusCode != status {
		return fmt.Errorf("expected %s %d: %w", method, status, &ErrDialogResponse{Res: res})
	}
	return nil
}

// Ack sends ack. Use WriteAck for more customizing
func (s *DialogClientSession) Ack(ctx context.Context) error {
	endpoint := s.requestEndpoint(ctx)
	contact := endpoint.contactOr(s.InviteRequest.Contact())
	ack := newAckRequestUAC(s.InviteRequest, s.InviteResponse, contact, nil)
	return s.writeAck(ack, endpoint)
}

func (s *DialogClientSession) WriteAck(ctx context.Context, ack *sip.Request) error {
	return s.writeAck(ack, s.requestEndpoint(ctx))
}

func (s *DialogClientSession) WriteReInviteAck(ctx context.Context, ack *sip.Request, tx sip.ClientTransaction) error {
	endpoint := s.requestEndpoint(ctx)
	if err := s.buildReq(ack, endpoint.contactOr(&s.UA.ContactHDR)); err != nil {
		return err
	}
	return writeReInviteAck(endpoint.clientOr(s.UA.Client), ack, tx)
}

func (s *DialogClientSession) writeAck(ack *sip.Request, endpoint *dialogEndpoint) error {
	// https://datatracker.ietf.org/doc/html/rfc3261#section-13.2.2.4
	//
	// Once the ACK has been constructed, the procedures of [4] are used to
	// determine the destination address, port and transport.  However, the
	// request is passed to the transport layer directly for transmission,
	// rather than a client transaction.  This is because the UAC core
	// handles retransmissions of the ACK, not the transaction layer.
	if err := s.buildReq(ack, endpoint.contactOr(&s.UA.ContactHDR)); err != nil {
		return err
	}
	client := endpoint.clientOr(s.UA.Client)
	if err := s.requestValidate(client, ack); err != nil {
		return err
	}
	initialAck := ack.CSeq().SeqNo == s.InviteRequest.CSeq().SeqNo
	if initialAck && s.inviteFinals != nil {
		s.inviteFinals.setAck(ack.Clone(), client)
	}

	if err := client.WriteRequest(ack, s.requestValidate); err != nil {
		return err
	}
	if initialAck {
		s.setState(sip.DialogStateConfirmed)
	}
	return nil
}

// Bye sends bye and terminates session. Use WriteBye if you want to customize bye request
func (s *DialogClientSession) Bye(ctx context.Context) error {
	if s.InviteResponse == nil {
		return fmt.Errorf("bye: can not send as no invite response present")
	}
	bye := newByeRequestUAC(s.InviteRequest, s.InviteResponse, nil)
	return s.WriteBye(ctx, bye)
}

func (s *DialogClientSession) WriteBye(ctx context.Context, bye *sip.Request) error {
	defer s.Close()

	state := s.state.Load()
	// In case dialog terminated
	if sip.DialogState(state) == sip.DialogStateEnded {
		return nil
	}

	// 	The caller's UA MAY send a BYE for either
	//    confirmed or early dialog
	if sip.DialogState(state) != sip.DialogStateConfirmed && !s.isEarlyDialog() {
		return fmt.Errorf("Dialog not confirmed or did not receive yet any response")
	}

	if err := s.checkByeSend(ctx); err != nil {
		return err
	}
	tx, err := s.TransactionRequest(ctx, bye)
	if err != nil {
		return s.byeRequestError(bye, err)
	}
	if !s.InviteResponse.IsSuccess() {
		defer s.inviteTx.Terminate()
	}
	defer tx.Terminate() // Terminates current transaction

	return s.waitByeResponse(ctx, bye, tx)
}

func (s *DialogClientSession) isEarlyDialog() bool {
	return s.InviteResponse != nil && s.InviteResponse.IsProvisional() && s.InviteResponse.StatusCode != 100
}

// newAckRequestUAC creates ACK request for 2xx INVITE
// https://tools.ietf.org/html/rfc3261#section-13.2.2.4
// NOTE: it does not copy Via header. This is left to transport or caller to enforce
func newAckRequestUAC(inviteRequest *sip.Request, inviteResponse *sip.Response, contact *sip.ContactHeader, body []byte) *sip.Request {
	Recipient := &inviteRequest.Recipient
	if contact := inviteResponse.Contact(); contact != nil {
		Recipient = &contact.Address
	}
	ackRequest := sip.NewRequest(
		sip.ACK,
		*Recipient.Clone(),
	)
	ackRequest.SipVersion = inviteRequest.SipVersion

	// ACK to 2xx response should not copy over Route header(s) from original INVITE request.
	// Instead the ACK should include Route header(s) derived from reversing the order of
	// Record-Route header(s) in the 2xx response.
	// https://datatracker.ietf.org/doc/html/rfc3261#section-12.1.2
	// https://datatracker.ietf.org/doc/html/rfc3261#section-12.2.1.1

	if h := inviteRequest.From(); h != nil {
		ackRequest.AppendHeader(sip.HeaderClone(h))
	}

	if h := inviteResponse.To(); h != nil {
		ackRequest.AppendHeader(sip.HeaderClone(h))
	}

	if h := inviteRequest.CallID(); h != nil {
		ackRequest.AppendHeader(sip.HeaderClone(h))
	}

	if h := inviteRequest.CSeq(); h != nil {
		ackRequest.AppendHeader(sip.HeaderClone(h))
	}

	cseq := ackRequest.CSeq()
	cseq.MethodName = sip.ACK

	maxForwardsHeader := sip.MaxForwardsHeader(70)
	ackRequest.AppendHeader(&maxForwardsHeader)
	/*
	   	A UAC SHOULD include a Contact header field in any target refresh
	    requests within a dialog, and unless there is a need to change it,
	    the URI SHOULD be the same as used in previous requests within the
	    dialog.  If the "secure" flag is true, that URI MUST be a SIPS URI.
	    As discussed in Section 12.2.2, a Contact header field in a target
	    refresh request updates the remote target URI.  This allows a UA to
	    provide a new contact address, should its address change during the
	    duration of the dialog.
	*/

	if contact != nil {
		ackRequest.AppendHeader(contact.Clone())
	}

	ackRequest.SetBody(body)
	ackRequest.SetTransport(inviteRequest.Transport())
	ackRequest.SetSource(inviteRequest.Source())
	ackRequest.Laddr = inviteRequest.Laddr
	return ackRequest
}

// newByeRequestUAC creates bye request from established dialog
// https://datatracker.ietf.org/doc/html/rfc3261#section-15.1.1
// NOTE: it does not copy Via header neither increases CSEQ. This is left to dialog transaction request
func newByeRequestUAC(inviteRequest *sip.Request, inviteResponse *sip.Response, body []byte) *sip.Request {
	recipient := &inviteRequest.Recipient
	cont := inviteResponse.Contact()
	if cont != nil {
		// BYE is subsequent request
		recipient = &cont.Address
	}

	byeRequest := sip.NewRequest(
		sip.BYE,
		*recipient.Clone(),
	)
	byeRequest.SipVersion = inviteRequest.SipVersion

	// For the UAC side, the Route header field(s) in the BYE request are constructed from reversing the order
	// of Record-Route header field(s) in the dialogue-establishing INVITE response such as a 2xx response.
	// For the UAS side, the dialog route set is the list of Record-Route header fields from the
	// dialogue-establishing INVITE request, taken in the same order.
	// https://datatracker.ietf.org/doc/html/rfc3261#section-12.1.1
	// https://datatracker.ietf.org/doc/html/rfc3261#section-12.1.2

	maxForwardsHeader := sip.MaxForwardsHeader(70)
	byeRequest.AppendHeader(&maxForwardsHeader)
	if h := inviteRequest.From(); h != nil {
		byeRequest.AppendHeader(sip.HeaderClone(h))
	}

	if h := inviteResponse.To(); h != nil {
		byeRequest.AppendHeader(sip.HeaderClone(h))
	}

	if h := inviteRequest.CallID(); h != nil {
		byeRequest.AppendHeader(sip.HeaderClone(h))
	}

	if h := inviteRequest.CSeq(); h != nil {
		byeRequest.AppendHeader(sip.HeaderClone(h))
	}

	cseq := byeRequest.CSeq()
	cseq.MethodName = sip.BYE

	byeRequest.SetBody(body)
	byeRequest.SetTransport(inviteRequest.Transport())
	byeRequest.SetSource(inviteRequest.Source())
	return byeRequest
}

func newCancelRequest(inviteRequest *sip.Request) *sip.Request {
	cancelReq := sip.NewRequest(sip.CANCEL, inviteRequest.Recipient)
	cancelReq.AppendHeader(sip.HeaderClone(inviteRequest.Via())) // Cancel request must match invite TOP via and only have that Via
	cancelReq.AppendHeader(sip.HeaderClone(inviteRequest.From()))
	cancelReq.AppendHeader(sip.HeaderClone(inviteRequest.To()))
	cancelReq.AppendHeader(sip.HeaderClone(inviteRequest.CallID()))
	seq := *inviteRequest.CSeq()
	seq.MethodName = sip.CANCEL
	cancelReq.AppendHeader(&seq)
	maxForwards := sip.MaxForwardsHeader(70)
	cancelReq.AppendHeader(&maxForwards)
	sip.CopyHeaders("Route", inviteRequest, cancelReq)
	cancelReq.SetTransport(inviteRequest.Transport())
	cancelReq.SetDestination(inviteRequest.Destination())
	cancelReq.SetSource(inviteRequest.Source())
	cancelReq.Laddr = inviteRequest.Laddr
	return cancelReq
}

type DialogClientCache struct {
	c       *Client
	dialogs sync.Map // TODO replace with typed version
	ua      DialogUA
}

// NewDialogClientCache provides simple cache layer for managing UAC dialogs.
// It is generally recomended to build your own cache layer
// Contact hdr is default to be provided for correct invite. It is not used if you provided hdr as part of request,
// but contact hdr must be present so this makes sure correct dialog is established.
// In case handling different transports you should have multiple instances per transport
func NewDialogClientCache(client *Client, contactHDR sip.ContactHeader) *DialogClientCache {
	s := &DialogClientCache{
		c:       client,
		dialogs: sync.Map{},
		ua: DialogUA{
			Client:     client,
			ContactHDR: contactHDR,
		},
	}
	return s
}

func (s *DialogClientCache) dialogsLen() int {
	leftItems := 0
	s.dialogs.Range(func(key, value any) bool {
		leftItems++
		return true
	})
	return leftItems
}

func (s *DialogClientCache) loadDialog(id string) *DialogClientSession {
	val, ok := s.dialogs.Load(id)
	if !ok || val == nil {
		return nil
	}

	t := val.(*DialogClientSession)
	return t
}

func (s *DialogClientCache) MatchRequestDialog(req *sip.Request) (*DialogClientSession, error) {
	id, err := sip.DialogIDFromRequestUAC(req)
	if err != nil {
		return nil, errors.Join(err, ErrDialogOutsideDialog)
	}

	dt := s.loadDialog(id)
	if dt == nil {
		return nil, ErrDialogDoesNotExists
	}
	return dt, nil
}

// Invite sends INVITE request and creates early dialog session.
// This is actually not yet dialog (ID is empty)
// You need to call WaitAnswer after for establishing dialog
// For passing custom Invite request use WriteInvite
func (c *DialogClientCache) Invite(ctx context.Context, recipient sip.Uri, body []byte, headers ...sip.Header) (*DialogClientSession, error) {
	dt, err := c.ua.Invite(ctx, recipient, body, headers...)
	if err != nil {
		return nil, err
	}

	dt.onClose = func() {
		c.dialogs.Delete(dt.ID)
	}

	dt.OnState(func(s sip.DialogState) {
		if s == sip.DialogStateEstablished {
			// Change of state is called after populating ID
			if dt.ID == "" {
				panic("id of dialog is empty")
			}
			c.dialogs.Store(dt.ID, dt)
		}
	})
	return dt, err
}

func (c *DialogClientCache) WriteInvite(ctx context.Context, inviteRequest *sip.Request) (*DialogClientSession, error) {
	dt, err := c.ua.WriteInvite(ctx, inviteRequest)
	if err != nil {
		return nil, err
	}

	dt.onClose = func() {
		c.dialogs.Delete(dt.ID)
	}

	dt.OnState(func(s sip.DialogState) {
		if s == sip.DialogStateEstablished {
			// Change of state is called after populating ID
			if dt.ID == "" {
				panic("id of dialog is empty")
			}
			c.dialogs.Store(dt.ID, dt)
		}
	})
	return dt, err
}

func (c *DialogClientCache) ReadBye(req *sip.Request, tx sip.ServerTransaction) error {
	dt, err := c.MatchRequestDialog(req)
	if err != nil {
		return err
	}
	return dt.ReadBye(req, tx)
}
