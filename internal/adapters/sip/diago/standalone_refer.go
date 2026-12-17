package diago

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type referCallSubscription struct {
	localTag, transport string
	mu                  sync.Mutex
	remoteTag           string
	cseq                uint32
	early               map[string]int
	final               chan int
}

func (ex *Executor) resolveReferEndpoint(instanceID string, instance *ManagedInstance, number string) (sip.Uri, string, error) {
	var uri sip.Uri
	address, err := ex.im.ResolveOutboundNumber(instanceID, number)
	if err != nil {
		return uri, "", err
	}
	if err := sip.ParseUri(address, &uri); err != nil {
		return uri, "", err
	}
	transport, err := prepareOutboundRecipient(&uri, instance.Config)
	return uri, transport, err
}

func (ex *Executor) executeReferCall(ctx context.Context, instanceID string, node *GraphNode) error {
	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return err
	}
	recipient, transport, err := ex.resolveReferEndpoint(instanceID, instance, node.ReferRecipient)
	if err != nil {
		return fmt.Errorf("resolve REFER recipient: %w", err)
	}
	target, _, err := ex.resolveReferEndpoint(instanceID, instance, node.Number)
	if err != nil {
		return fmt.Errorf("resolve Refer-To: %w", err)
	}
	identity := instance.Config.DN
	if instance.Config.Kind == "trunk" && instance.Config.ANI != "" {
		identity = instance.Config.ANI
	}
	opts, err := buildOutboundInviteOptionsForDN(ctx, instance, identity)
	if err != nil {
		return err
	}
	req := sip.NewRequest(sip.REFER, recipient)
	req.SetTransport(strings.ToUpper(transport))
	for _, header := range commandSIPHeaders(node, opts.Headers...) {
		req.AppendHeader(header)
	}
	req.AppendHeader(sip.NewHeader("Refer-To", "<"+target.String()+">"))
	req.AppendHeader(sip.NewHeader("Referred-By", "<"+req.From().Address.String()+">"))

	client, err := instance.newRequestClient(transport, req.Contact().Address)
	if err != nil {
		return err
	}
	defer client.Close()
	if err := sipgo.ClientRequestBuild(client, req); err != nil {
		return err
	}
	pending := &referCallSubscription{localTag: req.From().Params.GetOr("tag", ""), transport: transport,
		cseq: req.CSeq().SeqNo, final: make(chan int, 1)}
	key := req.CallID().Value()
	instance.referCalls.Store(key, pending)
	defer instance.referCalls.Delete(key)

	timeout := node.Timeout
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	waitCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("ReferCall: ask %s to call %s", node.ReferRecipient, node.Number), "info")
	res, err := client.Do(waitCtx, req, sipgo.ClientRequestBuild)
	if err == nil && res != nil && (res.StatusCode == 401 || res.StatusCode == 407) {
		if username, password, auth := resolveRegisterDigestAuth(instance.Config); auth {
			pending.mu.Lock()
			pending.cseq++
			pending.early = nil
			pending.mu.Unlock()
			res, err = client.DoDigestAuth(waitCtx, req, res, sipgo.DigestAuth{Username: username, Password: password})
		}
	}
	if err != nil {
		return fmt.Errorf("send standalone REFER: %w", err)
	}
	if res == nil {
		return errors.New("standalone REFER transaction ended without a final response")
	}
	if !res.IsSuccess() {
		return fmt.Errorf("standalone REFER rejected with SIP %d", res.StatusCode)
	}
	if sub := res.GetHeader("Refer-Sub"); sub != nil {
		value, _, _ := strings.Cut(sub.Value(), ";")
		if strings.EqualFold(strings.TrimSpace(value), "false") {
			return errors.New("standalone REFER accepted without a subscription; no final NOTIFY to verify")
		}
	}
	if res.To() == nil || res.To().Params.GetOr("tag", "") == "" {
		return errors.New("standalone REFER acceptance is missing the remote dialog tag")
	}
	pending.confirm(res.To().Params.GetOr("tag", ""))
	select {
	case status := <-pending.final:
		if status < 200 {
			return fmt.Errorf("standalone REFER subscription terminated without a final result (SIP %d)", status)
		}
		if status >= 300 {
			return fmt.Errorf("standalone REFER final NOTIFY reported SIP %d", status)
		}
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("ReferCall succeeded: final NOTIFY reported SIP %d", status), "info")
		return nil
	case <-waitCtx.Done():
		return fmt.Errorf("wait for final standalone REFER NOTIFY: %w", waitCtx.Err())
	}
}

func (s *referCallSubscription) confirm(tag string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.remoteTag = tag
	if status, ok := s.early[tag]; ok {
		s.final <- status
	}
	s.early = nil
}

func (inst *ManagedInstance) handleScenarioNotify(req *sip.Request, tx sip.ServerTransaction, dialog diago.DialogSession) (bool, error) {
	if handled, err := inst.handleRemoteAnswerNotify(req, tx, dialog); handled || err != nil {
		return handled, err
	}
	if req.CallID() == nil {
		return false, nil
	}
	pending, ok := inst.referCalls.Load(req.CallID().Value())
	if !ok {
		return false, nil
	}
	return true, pending.(*referCallSubscription).notify(req, tx)
}

func (s *referCallSubscription) notify(req *sip.Request, tx sip.ServerTransaction) error {
	respond := func(code int, reason string) error {
		return tx.Respond(sip.NewResponseFromRequest(req, code, reason, nil))
	}
	if req.To() == nil || req.From() == nil || req.To().Params.GetOr("tag", "") != s.localTag ||
		!strings.EqualFold(req.Transport(), s.transport) {
		return respond(481, "Call/Transaction Does Not Exist")
	}
	fromTag := req.From().Params.GetOr("tag", "")
	if fromTag == "" {
		return respond(481, "Call/Transaction Does Not Exist")
	}
	status, id, terminated, valid := diago.ReferNotifyStatus(req)
	if !valid {
		return respond(400, "Bad Request")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if id != nil && *id != s.cseq || s.remoteTag != "" && fromTag != s.remoteTag {
		return respond(481, "Call/Transaction Does Not Exist")
	}
	if err := respond(200, "OK"); err != nil || !terminated {
		return err
	}
	if s.remoteTag == "" {
		if len(s.early) < 8 {
			if s.early == nil {
				s.early = make(map[string]int)
			}
			if _, exists := s.early[fromTag]; !exists {
				s.early[fromTag] = status
			}
		}
	} else {
		select {
		case s.final <- status:
		default:
		}
	}
	return nil
}
