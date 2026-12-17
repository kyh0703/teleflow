package diago

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/google/uuid"
	"github.com/icholy/digest"
)

type incomingReferWaiter struct {
	ctx                             context.Context
	device, transport, user, secret string
	target, contact                 sip.Uri
	peers                           []netip.Addr
	port                            int
	challenge                       digest.Challenge
	mu                              sync.Mutex
	accepted                        bool
	ready                           chan acceptedRefer
}

type acceptedRefer struct {
	callID    sip.CallIDHeader
	cseq      uint32
	from      sip.FromHeader
	to        sip.ToHeader
	recipient sip.Uri
	proxy     string
}

func (ex *Executor) executeAcceptRefer(ctx context.Context, instanceID string, node *GraphNode) error {
	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return err
	}
	if _, active := ex.sessions.GetDialog(instanceID, callIDOrDefault(node)); active {
		return errors.New("AcceptRefer call ID already has an active dialog")
	}
	username, password, _ := resolveRegisterDigestAuth(instance.Config)
	target, transport, err := ex.resolveReferEndpoint(instanceID, instance, node.Number)
	if err != nil {
		return fmt.Errorf("resolve AcceptRefer destination: %w", err)
	}
	identity := strings.TrimSpace(instance.Config.DN)
	opts, err := buildOutboundInviteOptionsForDN(ctx, instance, identity)
	if err != nil {
		return err
	}
	opts.Username, opts.Password = username, password
	_, localHost := resolveLocalSIPHosts(ctx, instance.Config)
	if err := ctx.Err(); err != nil {
		return err
	}
	contactHost, contactPort := instance.advertisedSIPEndpoint(localHost)
	contact := sipContactURI(identity, contactHost, contactPort, transport)
	nonce, err := uuid.NewRandom()
	if err != nil {
		return err
	}
	waitCtx, cancel := context.WithTimeout(ctx, node.Timeout)
	defer cancel()
	peers, err := net.DefaultResolver.LookupNetIP(waitCtx, "ip", strings.Trim(target.Host, "[]"))
	if err != nil {
		return fmt.Errorf("resolve AcceptRefer PBX peer: %w", err)
	}
	for i := range peers {
		peers[i] = peers[i].Unmap()
	}
	waiter := &incomingReferWaiter{
		ctx: waitCtx, device: identity, transport: transport, user: username, secret: password,
		target: target, contact: contact, peers: peers, port: referPort(target, transport),
		challenge: digest.Challenge{Realm: "TeleFlow REFER", Nonce: nonce.String(), Algorithm: "SHA-256", QOP: []string{"auth"}},
		ready:     make(chan acceptedRefer, 1),
	}
	if !instance.incomingRefer.CompareAndSwap(nil, waiter) {
		return errors.New("another AcceptRefer node is already waiting on this instance")
	}
	defer instance.incomingRefer.CompareAndSwap(waiter, nil)
	ex.emitNodeActionLog(node, instanceID, "AcceptRefer: waiting for authenticated REFER", "info")
	accepted, err := waiter.wait()
	if err != nil {
		return fmt.Errorf("wait for authenticated REFER: %w", err)
	}
	client, err := instance.newRequestClient(transport, contact)
	if err != nil {
		return err
	}
	defer client.Close()
	var dialog *diago.DialogClientSession
	callErr := accepted.notify(waitCtx, client, transport, contact, 1, 100, "active;expires=60")
	if callErr == nil {
		dialog, callErr = ex.dialAcceptedRefer(waitCtx, instanceID, instance, node, target, transport, opts)
	} else {
		callErr = fmt.Errorf("send REFER progress NOTIFY: %w", callErr)
	}
	status := referInviteStatus(callErr)
	finalCtx, finish := context.WithTimeout(ctx, 2*time.Second)
	defer finish()
	notifyErr := accepted.notify(finalCtx, client, transport, contact, 2, status, "terminated;reason=noresource")
	if notifyErr != nil {
		if dialog != nil {
			hangupCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
			defer cancel()
			if hangupErr := dialog.Hangup(hangupCtx); hangupErr != nil {
				notifyErr = errors.Join(notifyErr, hangupErr)
			} else {
				ex.sessions.DeleteDialog(instanceID, callIDOrDefault(node))
				notifyErr = errors.Join(notifyErr, dialog.Close())
			}
		}
		return errors.Join(callErr, fmt.Errorf("send final REFER NOTIFY: %w", notifyErr))
	}
	return callErr
}

func (ex *Executor) dialAcceptedRefer(ctx context.Context, instanceID string, instance *ManagedInstance, node *GraphNode, target sip.Uri, transport string, opts diago.InviteOptions) (*diago.DialogClientSession, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	dialog, err := ex.newOutboundDialog(ctx, instanceID, instance, node, target, transport)
	if err != nil {
		return nil, err
	}
	if !ex.sessions.storeReferredDialog(instanceID, callIDOrDefault(node), dialog) {
		return nil, errors.Join(errors.New("AcceptRefer call ID already has an active dialog"), dialog.Close())
	}
	if err := ex.awaitOutboundInviteConnected(ctx, instanceID, node, dialog, opts); err != nil {
		return nil, err
	}
	return dialog, nil
}

func (ss *SessionStore) storeReferredDialog(instanceID, callID string, dialog diago.DialogSession) bool {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	if ss.dialogs[key] != nil {
		return false
	}
	ss.storeDialogLocked(key, dialog)
	return true
}

func (s *incomingReferWaiter) wait() (acceptedRefer, error) {
	select {
	case refer := <-s.ready:
		return refer, nil
	case <-s.ctx.Done():
		s.mu.Lock()
		defer s.mu.Unlock()
		select {
		case refer := <-s.ready:
			return refer, nil
		default:
			return acceptedRefer{}, s.ctx.Err()
		}
	}
}

func (inst *ManagedInstance) handleStandaloneRefer(req *sip.Request, tx sip.ServerTransaction) (bool, error) {
	waiter := inst.incomingRefer.Load()
	if waiter == nil {
		return false, nil
	}
	return true, waiter.handle(req, tx)
}

func (s *incomingReferWaiter) handle(req *sip.Request, tx sip.ServerTransaction) error {
	respond := func(code int, headers ...sip.Header) error {
		res := sip.NewResponseFromRequest(req, code, sipResponseReasonPhrase(code), nil)
		for _, header := range headers {
			res.AppendHeader(header)
		}
		return tx.Respond(res)
	}
	peer, err := netip.ParseAddrPort(req.Source())
	if err != nil || !slices.Contains(s.peers, peer.Addr().Unmap()) ||
		!strings.EqualFold(req.Transport(), s.transport) || s.transport == "udp" && int(peer.Port()) != s.port {
		return respond(403)
	}
	if req.Recipient.User != s.device || req.Recipient.Password != "" || len(req.Recipient.Headers) != 0 {
		return respond(403)
	}
	from, to, contact := req.From(), req.To(), req.Contact()
	if from == nil || to == nil || contact == nil || req.CallID() == nil || req.CSeq() == nil || from.Params.GetOr("tag", "") == "" ||
		from.Address.Password != "" || to.Address.Password != "" || !validReferPeerUser(contact.Address.User) || contact.Address.User != from.Address.User {
		return respond(400)
	}
	target, err := diago.ReferToURI(req)
	if err != nil {
		return respond(400)
	}
	if !s.permitsTarget(target) || req.GetHeader("Replaces") != nil {
		return respond(403)
	}
	if h := req.GetHeader("Refer-Sub"); h != nil {
		value, _, _ := strings.Cut(h.Value(), ";")
		if !strings.EqualFold(strings.TrimSpace(value), "true") {
			return respond(403)
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx.Err() != nil || s.accepted {
		return respond(481)
	}
	if !s.authorized(req) {
		return respond(401, sip.NewHeader("WWW-Authenticate", s.challenge.String()))
	}
	res := sip.NewResponseFromRequest(req, 202, "Accepted", nil)
	res.To().Params.Add("tag", sip.GenerateTagN(16))
	res.AppendHeader(&sip.ContactHeader{Address: s.contact})
	if err := tx.Respond(res); err != nil {
		return err
	}
	s.accepted = true
	recipient := *s.target.Clone()
	recipient.User = contact.Address.User
	s.ready <- acceptedRefer{
		callID: *req.CallID(), cseq: req.CSeq().SeqNo,
		from:      sip.FromHeader{Address: *res.To().Address.Clone(), Params: res.To().Params.Clone()},
		to:        sip.ToHeader{Address: *from.Address.Clone(), Params: from.Params.Clone()},
		recipient: recipient, proxy: net.JoinHostPort(peer.Addr().Unmap().String(), fmt.Sprint(s.port)),
	}
	return nil
}

func (s *incomingReferWaiter) permitsTarget(target sip.Uri) bool {
	if target.User != s.target.User || target.Password != "" || len(target.Headers) != 0 ||
		!strings.EqualFold(strings.Trim(target.Host, "[]"), strings.Trim(s.target.Host, "[]")) || referPort(target, s.transport) != s.port {
		return false
	}
	for _, p := range target.UriParams {
		name := strings.ToLower(p.K)
		if name != "transport" && !(name == "user" && strings.EqualFold(p.V, "phone")) {
			return false
		}
	}
	_, err := prepareOutboundRecipient(&target, SipInstanceConfig{PBXTransport: s.transport})
	return err == nil
}

func (s *incomingReferWaiter) authorized(req *sip.Request) bool {
	headers := req.GetHeaders("Authorization")
	if len(headers) != 1 {
		return false
	}
	cred, err := digest.ParseCredentials(headers[0].Value())
	if err != nil || cred.Username != s.user || cred.Realm != s.challenge.Realm || cred.Nonce != s.challenge.Nonce ||
		!strings.EqualFold(cred.Algorithm, s.challenge.Algorithm) || cred.QOP != "auth" || cred.Cnonce == "" || cred.Nc < 1 ||
		(cred.URI != req.Recipient.String() && cred.URI != req.Recipient.Addr()) {
		return false
	}
	expected, err := digest.Digest(&s.challenge, digest.Options{Method: "REFER", URI: cred.URI,
		Username: s.user, Password: s.secret, Cnonce: cred.Cnonce, Count: cred.Nc})
	return err == nil && subtle.ConstantTimeCompare([]byte(expected.Response), []byte(strings.ToLower(cred.Response))) == 1
}

func referPort(uri sip.Uri, transport string) int {
	if uri.Port != 0 {
		return uri.Port
	}
	return sip.DefaultPort(transport)
}

func validReferPeerUser(value string) bool {
	return value != "" && !strings.ContainsFunc(value, func(r rune) bool {
		return !(r >= '0' && r <= '9' || r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' || strings.ContainsRune("+*#._-", r))
	})
}

func (r acceptedRefer) notify(ctx context.Context, client *sipgo.Client, transport string, contact sip.Uri, seq uint32, status int, state string) error {
	req := sip.NewRequest(sip.NOTIFY, r.recipient)
	req.SetTransport(strings.ToUpper(transport))
	req.SetDestination(r.proxy)
	req.AppendHeader(sip.HeaderClone(&r.from))
	req.AppendHeader(sip.HeaderClone(&r.to))
	req.AppendHeader(sip.HeaderClone(&r.callID))
	req.AppendHeader(&sip.CSeqHeader{SeqNo: seq, MethodName: sip.NOTIFY})
	req.AppendHeader(&sip.ContactHeader{Address: contact})
	req.AppendHeader(sip.NewHeader("Event", fmt.Sprintf("refer;id=%d", r.cseq)))
	req.AppendHeader(sip.NewHeader("Subscription-State", state))
	req.AppendHeader(sip.NewHeader("Content-Type", "message/sipfrag;version=2.0"))
	req.SetBody([]byte(fmt.Sprintf("SIP/2.0 %d %s\r\n", status, sipResponseReasonPhrase(status))))
	res, err := client.Do(ctx, req, sipgo.ClientRequestBuild)
	if err != nil {
		return err
	}
	if res == nil {
		return errors.New("NOTIFY transaction ended without a final response")
	}
	if !res.IsSuccess() {
		return fmt.Errorf("NOTIFY rejected with SIP %d", res.StatusCode)
	}
	return nil
}

func referInviteStatus(err error) int {
	if err == nil {
		return 200
	}
	if res, ok := errors.AsType[sipgo.ErrDialogResponse](err); ok && res.Res.StatusCode >= 300 {
		return res.Res.StatusCode
	}
	if res, ok := errors.AsType[*sipgo.ErrDialogResponse](err); ok && res.Res.StatusCode >= 300 {
		return res.Res.StatusCode
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return 408
	}
	return 503
}
