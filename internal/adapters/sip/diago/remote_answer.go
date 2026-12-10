package diago

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

type remoteAnswerWaiters struct {
	mu    sync.Mutex
	calls map[*diago.DialogServerSession]*remoteAnswerWaiter
}

type remoteAnswerWaiter struct {
	received chan struct{}
	accepted bool
}

func (inst *ManagedInstance) armRemoteAnswer(session *diago.DialogServerSession) *remoteAnswerWaiter {
	inst.remoteAnswer.mu.Lock()
	defer inst.remoteAnswer.mu.Unlock()
	if waiter := inst.remoteAnswer.calls[session]; waiter != nil {
		return waiter
	}
	if inst.remoteAnswer.calls == nil {
		inst.remoteAnswer.calls = make(map[*diago.DialogServerSession]*remoteAnswerWaiter)
	}
	waiter := &remoteAnswerWaiter{received: make(chan struct{})}
	inst.remoteAnswer.calls[session] = waiter
	context.AfterFunc(session.Context(), func() { inst.disarmRemoteAnswer(session) })
	return waiter
}

func (inst *ManagedInstance) disarmRemoteAnswer(session *diago.DialogServerSession) {
	inst.remoteAnswer.mu.Lock()
	delete(inst.remoteAnswer.calls, session)
	inst.remoteAnswer.mu.Unlock()
}

func (inst *ManagedInstance) handleRemoteAnswerNotify(req *sip.Request, tx sip.ServerTransaction, dialog diago.DialogSession) (bool, error) {
	event := req.GetHeader("Event")
	if event == nil {
		return false, nil
	}
	eventName, _, _ := strings.Cut(event.Value(), ";")
	if !strings.EqualFold(strings.TrimSpace(eventName), "talk") {
		return false, nil
	}
	inst.remoteAnswer.mu.Lock()
	defer inst.remoteAnswer.mu.Unlock()
	var matched *remoteAnswerWaiter
	var single *remoteAnswerWaiter
	count := 0
	for session, waiter := range inst.remoteAnswer.calls {
		if session.Context().Err() != nil {
			continue
		}
		count++
		single = waiter
		if id := req.CallID(); id != nil && id.Value() == dialogSIPCallID(session) {
			matched = waiter
		}
	}
	if matched == nil && dialog == nil && count == 1 {
		matched = single
	}
	if matched == nil {
		return true, tx.Respond(sip.NewResponseFromRequest(req, 481, "Call/Transaction Does Not Exist", nil))
	}
	if err := tx.Respond(sip.NewResponseFromRequest(req, 200, "OK", nil)); err != nil {
		return true, err
	}
	if !matched.accepted {
		matched.accepted = true
		close(matched.received)
	}
	return true, nil
}

func (ex *Executor) trackRingingStarted(instanceID string, session *diago.DialogServerSession) {
	if instance, err := ex.im.GetInstance(instanceID); err == nil {
		instance.armRemoteAnswer(session)
	}
	if _, loaded := ex.ringingStarted.LoadOrStore(session, time.Now()); !loaded {
		context.AfterFunc(session.Context(), func() { ex.ringingStarted.Delete(session) })
	}
}

func (ex *Executor) waitForRemoteAnswer(ctx context.Context, instanceID string, node *GraphNode, session *diago.DialogServerSession) (bool, error) {
	timeout := node.Timeout
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	var waitCtx context.Context
	var cancel context.CancelFunc
	if node.AnswerTrigger == "notify-talk" {
		waitCtx, cancel = context.WithTimeout(ctx, timeout)
	} else {
		waitCtx, cancel = context.WithCancel(ctx)
	}
	defer cancel()
	stop := context.AfterFunc(session.Context(), cancel)
	defer stop()
	if err := session.Context().Err(); err != nil {
		return false, fmt.Errorf("Remote answer cancelled: %w", err)
	}
	var signal <-chan struct{}
	var timer *time.Timer
	switch node.AnswerTrigger {
	case "notify-talk":
		instance, err := ex.im.GetInstance(instanceID)
		if err != nil {
			return false, err
		}
		signal = instance.armRemoteAnswer(session).received
	case "auto-answer-header":
		delay, present, err := inviteAutoAnswerDelay(session.InviteRequest)
		if err != nil {
			return false, err
		}
		if !present {
			return false, fmt.Errorf("INVITE has no auto-answer header")
		}
		if delay > timeout {
			return false, fmt.Errorf("Remote answer: auto-answer delay %v exceeds timeout %v", delay, timeout)
		}
		timer = time.NewTimer(delay)
		defer timer.Stop()
	case "auto":
		delay, present, err := inviteAutoAnswerDelay(session.InviteRequest)
		if err != nil {
			ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Auto answer: %v; answering now", err), "warning")
			return false, nil
		}
		if !present || delay == 0 {
			return false, nil
		}
		if delay > timeout {
			ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Auto answer: answer-after %v exceeds timeout %v; answering at timeout", delay, timeout), "warning")
			delay = timeout
		}
		instance, err := ex.im.GetInstance(instanceID)
		if err != nil {
			return false, err
		}
		signal = instance.armRemoteAnswer(session).received
		timer = time.NewTimer(delay)
		defer timer.Stop()
	default:
		return false, fmt.Errorf("invalid answerTrigger %q", node.AnswerTrigger)
	}
	if _, ok := ex.ringingStarted.Load(session); !ok {
		if err := ex.executeRinging(waitCtx, instanceID, &GraphNode{ID: node.ID, CallID: node.CallID}); err != nil {
			return false, err
		}
	}
	switch node.AnswerTrigger {
	case "notify-talk":
		ex.emitNodeActionLog(node, instanceID, "Waiting for NOTIFY Event: talk", "info")
	case "auto":
		ex.emitNodeActionLog(node, instanceID, "Auto answer: waiting for NOTIFY Event: talk or the INVITE auto-answer delay", "info")
	}
	var delay <-chan time.Time
	if timer != nil {
		delay = timer.C
	}
	select {
	case <-signal:
		if err := waitCtx.Err(); err != nil {
			return false, fmt.Errorf("Remote answer wait ended: %w", err)
		}
		ex.emitNodeActionLog(node, instanceID, "Remote answer: NOTIFY Event: talk received", "info")
	case <-delay:
	case <-waitCtx.Done():
		if session.Context().Err() != nil {
			return false, fmt.Errorf("Remote answer cancelled: %w", session.Context().Err())
		}
		return false, fmt.Errorf("Remote answer timed out waiting for %s after %v: %w", node.AnswerTrigger, timeout, waitCtx.Err())
	}
	if err := session.Context().Err(); err != nil {
		return false, fmt.Errorf("Remote answer cancelled: %w", err)
	}
	return true, nil
}

func inviteAutoAnswerDelay(invite *sip.Request) (time.Duration, bool, error) {
	present := false
	for _, header := range invite.GetHeaders("Call-Info") {
		value := header.Value()
		for value != "" {
			entry := value
			if comma := routingSeparator(value, ','); comma >= 0 {
				entry, value = value[:comma], value[comma+1:]
			} else {
				value = ""
			}
			for {
				semicolon := routingSeparator(entry, ';')
				if semicolon < 0 {
					break
				}
				entry = entry[semicolon+1:]
				param := entry
				if next := routingSeparator(entry, ';'); next >= 0 {
					param = entry[:next]
				}
				name, raw, ok := strings.Cut(strings.TrimSpace(param), "=")
				if !strings.EqualFold(strings.TrimSpace(name), "answer-after") {
					continue
				}
				seconds, err := strconv.ParseInt(strings.Trim(strings.TrimSpace(raw), "\""), 10, 64)
				if !ok || err != nil || seconds < 0 || seconds > int64((1<<63-1)/time.Second) {
					return 0, false, fmt.Errorf("invalid INVITE Call-Info answer-after: expected nonnegative integer seconds")
				}
				return time.Duration(seconds) * time.Second, true, nil
			}
		}
	}
	for _, header := range invite.GetHeaders("Alert-Info") {
		value := strings.ToLower(header.Value())
		if strings.Contains(value, "auto-answer") || strings.Contains(value, "info=alert-autoanswer") {
			present = true
		}
	}
	for _, header := range invite.GetHeaders("Answer-Mode") {
		mode, _, _ := strings.Cut(header.Value(), ";")
		if strings.EqualFold(strings.TrimSpace(mode), "Auto") {
			present = true
		}
	}
	return 0, present, nil
}
