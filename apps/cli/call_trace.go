package main

import (
	"errors"
	"fmt"
	"slices"

	"teleflow/internal/app/execution/report"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/rtpquality"
)

const (
	reportCallLimit = 500
	reportStepHalf  = 32
)

type callTrace struct {
	calls     []*capturedCall
	byID      map[string]*capturedCall
	spill     *callSpill
	spillErr  error
	keepSteps bool
}

type callMessage struct {
	id, from, to                     string
	instance, fromTag, toTag, branch string
	at                               int64
	step                             report.CallStep
	initial, hasCSeq, rtpObserved    bool
	selected, verifiedCancel         bool
}

type callTransaction struct {
	branch string
	seq    uint32
}

type callInvite struct {
	instance, direction, fromTag string
	transaction                  callTransaction
	finalCode                    int
	answered                     bool
}

type callDialog struct {
	invite   int
	toTag    string
	evidence report.CallLifecycle
	bye      [2]callTransaction
}

type callDialogKey struct {
	from, to string
	cseq     uint32
}

type capturedCall struct {
	report.CallLadder
	startedAt             int64
	lastAt                int64
	seen                  int
	invites               []callInvite
	dialogs               []callDialog
	selected              callDialogKey
	conflictingSelections bool
}

func newCapturedCall(m callMessage) *capturedCall {
	return &capturedCall{CallLadder: report.CallLadder{ID: m.id, From: m.from, To: m.to}, startedAt: m.at, lastAt: m.at}
}

func (t *callTrace) observe(data map[string]any) {
	if data["dialogSelected"] == true {
		id, _ := data["sipCallId"].(string)
		from, _ := data["sipFromTag"].(string)
		to, _ := data["sipToTag"].(string)
		seq, ok := data["sipInviteCSeq"].(uint32)
		if id != "" && from != "" && to != "" && ok {
			t.capture(callMessage{id: id, fromTag: from, toTag: to, selected: true, step: report.CallStep{CSeq: seq}})
		}
		return
	}
	if sample, ok := data["rtpQuality"].(rtpquality.Sample); ok {
		id, _ := data["sipCallId"].(string)
		instance, _ := data["instanceId"].(string)
		fromTag, _ := data["sipFromTag"].(string)
		toTag, _ := data["sipToTag"].(string)
		direction, _ := data["sipLegDirection"].(string)
		if id != "" && instance != "" && fromTag != "" && toTag != "" && (direction == "sent" || direction == "received") {
			t.capture(callMessage{id: id, instance: instance, fromTag: fromTag, toTag: toTag,
				step: report.CallStep{Direction: direction}, rtpObserved: sample.Received > 0})
		}
		return
	}
	msg, _ := data["sipMessage"].(map[string]any)
	id, _ := msg["callId"].(string)
	method, _ := msg["method"].(string)
	direction, _ := msg["direction"].(string)
	if data["source"] != "sip" {
		if data["source"] == "action" && data["level"] == "info" && id != "" && method == "CANCEL" && direction == "received" && msg["responseCode"] == 200 {
			t.capture(callMessage{id: id, verifiedCancel: true})
		}
		return
	}
	if id == "" || method == "" || direction != "sent" && direction != "received" {
		return
	}
	instance, _ := data["instanceId"].(string)
	at, _ := data["timestamp"].(int64)
	from, _ := msg["from"].(string)
	to, _ := msg["to"].(string)
	label, _ := data["instanceLabel"].(string)
	if label == "" {
		label = instance
	}
	code, _ := msg["responseCode"].(int)
	cseq, hasCSeq := msg["cseq"].(uint32)
	branch, _ := msg["branch"].(string)
	fromTag, _ := msg["fromTag"].(string)
	toTag, _ := msg["toTag"].(string)
	inDialog, _ := msg["inDialog"].(bool)
	kind, _ := msg["messageType"].(string)
	t.capture(callMessage{
		id: id, from: from, to: to, at: at, instance: instance, branch: branch, fromTag: fromTag, toTag: toTag,
		initial: method == "INVITE" && kind == "request" && code == 0 && !inDialog && toTag == "", hasCSeq: hasCSeq,
		step: report.CallStep{Instance: label, Direction: direction, Method: method, Code: code, CSeq: cseq},
	})
}

func (t *callTrace) capture(m callMessage) {
	call := t.byID[m.id]
	if call == nil {
		if m.step.Method != "INVITE" && t.spill == nil {
			return
		}
		if len(t.calls) == reportCallLimit {
			t.spillMessage(m)
			return
		}
		call = newCapturedCall(m)
		if t.byID == nil {
			t.byID = make(map[string]*capturedCall)
		}
		t.byID[m.id] = call
		t.calls = append(t.calls, call)
	}
	call.add(m, t.keepSteps)
}

func (t *callTrace) spillMessage(m callMessage) {
	if t.spillErr != nil {
		return
	}
	if t.spill == nil {
		t.spill, t.spillErr = openCallSpill()
		if t.spillErr != nil {
			return
		}
	}
	t.spillErr = t.spill.add(m)
}

func (t *callTrace) fail(failure sipcheck.CallFailure) {
	if failure.CallID == "" {
		return
	}
	if call := t.byID[failure.CallID]; call != nil {
		if !call.CheckFailed {
			call.CheckFailed, call.Reason = true, failure.Reason
		}
	} else if t.spill != nil && t.spillErr == nil {
		t.spillErr = t.spill.fail(failure.CallID, failure.Reason)
	}
}

func (c *capturedCall) add(m callMessage, keepSteps bool) {
	if m.verifiedCancel {
		c.Cancelled = true
		return
	}
	if m.selected {
		key := callDialogKey{from: m.fromTag, to: m.toTag, cseq: m.step.CSeq}
		if c.selected != (callDialogKey{}) && c.selected != key {
			c.conflictingSelections = true
		}
		c.selected = key
		return
	}
	if m.step.Method == "" {
		c.observeDialog(m)
		return
	}
	if m.hasCSeq {
		switch m.step.Method {
		case "INVITE":
			c.observeInvite(m)
		case "ACK", "BYE":
			c.observeDialog(m)
		}
	}
	step := m.step
	if keepSteps {
		step.OffsetMS = max(0, m.at-c.startedAt)
		if c.seen < 2*reportStepHalf {
			c.Steps = append(c.Steps, step)
		} else {
			c.Steps[reportStepHalf+c.seen%reportStepHalf] = step
		}
	}
	c.lastAt = max(c.lastAt, m.at)
	c.seen++
}

func retryableInvite(code int) bool {
	return code == 401 || code == 407 || code == 422
}

func (c *capturedCall) observeInvite(m callMessage) {
	if m.instance == "" || m.branch == "" {
		return
	}
	tx := callTransaction{branch: m.branch, seq: m.step.CSeq}
	for i := range c.invites {
		invite := &c.invites[i]
		if invite.instance != m.instance || invite.fromTag != m.fromTag {
			continue
		}
		if m.initial {
			if invite.direction != m.step.Direction {
				continue
			}
			if !invite.answered && retryableInvite(invite.finalCode) && tx.seq > invite.transaction.seq && tx.branch != invite.transaction.branch {
				invite.transaction = tx
				invite.finalCode = 0
			}
			return
		}
		if invite.direction == m.step.Direction || invite.transaction != tx || m.step.Code < 200 || m.step.Code > 699 {
			continue
		}
		if m.step.Code >= 300 {
			if invite.finalCode == 0 || retryableInvite(invite.finalCode) {
				invite.finalCode = m.step.Code
			}
			if c.FinalCode == 0 || retryableInvite(c.FinalCode) {
				c.FinalCode = m.step.Code
			}
			return
		}
		invite.answered = true
		for _, dialog := range c.dialogs {
			if dialog.invite == i && dialog.toTag == m.toTag {
				return
			}
		}
		c.dialogs = append(c.dialogs, callDialog{invite: i, toTag: m.toTag,
			evidence: report.CallLifecycle{FinalCode: m.step.Code, Answered: true}})
		return
	}
	if m.initial {
		c.invites = append(c.invites, callInvite{instance: m.instance, direction: m.step.Direction, fromTag: m.fromTag, transaction: tx})
	}
}

func (c *capturedCall) observeDialog(m callMessage) {
	if m.fromTag == "" || m.toTag == "" {
		return
	}
	for i := range c.dialogs {
		dialog := &c.dialogs[i]
		invite := &c.invites[dialog.invite]
		if m.instance != invite.instance {
			continue
		}
		switch m.step.Method {
		case "":
			if m.step.Direction == invite.direction && m.fromTag == invite.fromTag && m.toTag == dialog.toTag {
				dialog.evidence.RTPMeasured = true
				dialog.evidence.RTPObserved = dialog.evidence.RTPObserved || m.rtpObserved
			}
		case "ACK":
			if m.step.Code == 0 && m.step.Direction == invite.direction && m.step.CSeq == invite.transaction.seq &&
				m.fromTag == invite.fromTag && m.toTag == dialog.toTag {
				dialog.evidence.ACKObserved = true
			}
		case "BYE":
			if dialog.evidence.NormalTermination || m.branch == "" {
				continue
			}
			fromTag, toTag := m.fromTag, m.toTag
			fromCaller := m.step.Direction == invite.direction
			if m.step.Code != 0 {
				fromCaller = !fromCaller
			}
			side := 0
			if !fromCaller {
				fromTag, toTag = toTag, fromTag
				side = 1
			}
			if fromTag != invite.fromTag || toTag != dialog.toTag {
				continue
			}
			tx := callTransaction{branch: m.branch, seq: m.step.CSeq}
			if m.step.Code == 0 && (!fromCaller || tx.seq > invite.transaction.seq) {
				if dialog.bye[side].branch == "" || tx.seq > dialog.bye[side].seq {
					dialog.bye[side] = tx
				}
			} else if m.step.Code >= 200 && m.step.Code < 300 && dialog.bye[side] == tx {
				dialog.evidence.NormalTermination = true
			}
		}
	}
}

func (c *capturedCall) selectLifecycle() {
	keyFor := func(dialog callDialog) callDialogKey {
		invite := c.invites[dialog.invite]
		return callDialogKey{from: invite.fromTag, to: dialog.toTag, cseq: invite.transaction.seq}
	}
	selected := c.selected
	if c.conflictingSelections {
		c.markForkSelectionUnknown()
		return
	}
	if selected == (callDialogKey{}) && len(c.dialogs) != 0 {
		selected = keyFor(c.dialogs[0])
		for _, dialog := range c.dialogs[1:] {
			if keyFor(dialog) != selected {
				c.markForkSelectionUnknown()
				return
			}
		}
	}
	score := func(e report.CallLifecycle) int {
		n := 0
		if e.Complete() {
			n += 16
		}
		if e.ACKObserved {
			n += 8
		}
		if e.NormalTermination {
			n += 4
		}
		if e.RTPObserved {
			n += 2
		}
		if e.RTPMeasured {
			n++
		}
		return n
	}
	var mediaByDialog map[callDialogKey]bool
	if len(c.dialogs) > 1 {
		for _, dialog := range c.dialogs {
			if !dialog.evidence.RTPMeasured {
				continue
			}
			if mediaByDialog == nil {
				mediaByDialog = make(map[callDialogKey]bool)
			}
			key := keyFor(dialog)
			mediaByDialog[key] = mediaByDialog[key] || dialog.evidence.RTPObserved
		}
	}
	best := -1
	for _, dialog := range c.dialogs {
		if keyFor(dialog) != selected {
			continue
		}
		evidence := dialog.evidence
		if mediaByDialog != nil {
			if observed, measured := mediaByDialog[keyFor(dialog)]; measured {
				evidence.RTPMeasured, evidence.RTPObserved = true, observed
			}
		}
		if n := score(evidence); n > best {
			c.CallLifecycle, best = evidence, n
		}
	}
	if c.selected != (callDialogKey{}) && best < 0 {
		c.markForkSelectionUnknown()
	}
}

func (c *capturedCall) markForkSelectionUnknown() {
	c.CallLifecycle = report.CallLifecycle{Answered: true}
	c.ForkSelectionUnknown = true
}

func (c *capturedCall) finish() report.CallLadder {
	if c.seen > len(c.Steps) {
		tail := c.Steps[reportStepHalf:]
		offset := c.seen % reportStepHalf
		slices.Reverse(tail[:offset])
		slices.Reverse(tail[offset:])
		slices.Reverse(tail)
		tail[0].OmittedBefore = c.seen - len(c.Steps)
	}
	return c.CallLadder
}

func (t *callTrace) collect(emit func(*capturedCall) error) (*report.CallEvidence, error) {
	var writeErr error
	var buckets [3][]*capturedCall
	count := 0
	evidence := &report.CallEvidence{}
	selectCall := func(call *capturedCall) {
		call.selectLifecycle()
		if emit != nil && writeErr == nil {
			writeErr = emit(call)
		}
		if !t.keepSteps {
			return
		}
		bucket := 0
		switch call.Status() {
		case "incomplete":
			bucket = 1
		case "passed":
			bucket = 2
		}
		if count == reportCallLimit {
			evidence.Limited = true
			last := len(buckets) - 1
			for len(buckets[last]) == 0 {
				last--
			}
			if bucket >= last {
				return
			}
			buckets[last] = slices.Delete(buckets[last], len(buckets[last])-1, len(buckets[last]))
			count--
		}
		buckets[bucket] = append(buckets[bucket], call)
		count++
	}
	for _, call := range t.calls {
		selectCall(call)
	}
	err := t.spillErr
	if t.spill != nil && err == nil {
		err = t.spill.replay(t.keepSteps, selectCall)
	}
	evidence.Calls = make([]report.CallLadder, 0, count)
	for _, bucket := range buckets {
		for _, call := range bucket {
			call.Open = len(evidence.Calls) == 0 && call.Status() != "passed"
			evidence.Calls = append(evidence.Calls, call.finish())
		}
	}
	evidence.CaptureIncomplete = err != nil
	if err != nil {
		err = fmt.Errorf("collect report calls: %w", err)
	}
	if !t.keepSteps {
		return nil, errors.Join(err, writeErr)
	}
	return evidence, errors.Join(err, writeErr)
}

func (t *callTrace) close() error {
	if t.spill == nil {
		return nil
	}
	return t.spill.close()
}
