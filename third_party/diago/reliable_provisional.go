package diago

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"mime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/emiago/sipgo/sip"
)

const maxReliableSequence = 1<<31 - 1

func Has100rel(msg sip.Message, header string) bool {
	for _, h := range msg.GetHeaders(header) {
		for token := range strings.SplitSeq(h.Value(), ",") {
			if strings.EqualFold(strings.TrimSpace(token), "100rel") {
				return true
			}
		}
	}
	return false
}

func ReliableSequence(msg sip.Message) (uint32, bool) {
	headers := msg.GetHeaders("RSeq")
	if len(headers) != 1 {
		return 0, false
	}
	n, ok := reliableNumber(strings.TrimSpace(headers[0].Value()), 32)
	return n, ok && n != 0
}

type ReliableAck struct {
	RSeq   uint32
	CSeq   uint32
	Method sip.RequestMethod
}

func ParseReliableAck(msg sip.Message) (ReliableAck, bool) {
	headers := msg.GetHeaders("RAck")
	if len(headers) != 1 {
		return ReliableAck{}, false
	}
	parts := strings.FieldsFunc(headers[0].Value(), func(r rune) bool { return r == ' ' || r == '\t' })
	if len(parts) != 3 {
		return ReliableAck{}, false
	}
	rseq, rseqOK := reliableNumber(parts[0], 32)
	cseq, cseqOK := reliableNumber(parts[1], 31)
	if !rseqOK || rseq == 0 || !cseqOK || !isSIPToken(parts[2]) {
		return ReliableAck{}, false
	}
	return ReliableAck{RSeq: rseq, CSeq: cseq, Method: sip.RequestMethod(parts[2])}, true
}

func reliableNumber(value string, bits int) (uint32, bool) {
	for i := range len(value) {
		if value[i] < '0' || value[i] > '9' {
			return 0, false
		}
	}
	n, err := strconv.ParseUint(value, 10, bits)
	return uint32(n), err == nil
}

func isSIPToken(value string) bool {
	for i := range len(value) {
		c := value[i]
		if !(c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || strings.ContainsRune("-.!%*_+`'~", rune(c))) {
			return false
		}
	}
	return len(value) != 0
}

func HasSDP(msg sip.Message) bool {
	contentType := msg.GetHeaders("Content-Type")
	if len(contentType) != 1 || len(msg.Body()) == 0 {
		return false
	}
	kind, _, err := mime.ParseMediaType(contentType[0].Value())
	return err == nil && kind == "application/sdp"
}

func reliableTag(params sip.HeaderParams, name string) string {
	var value string
	for _, param := range params {
		if strings.EqualFold(param.K, name) {
			if value != "" || !isSIPToken(param.V) {
				return ""
			}
			value = param.V
		}
	}
	return value
}

type serverReliableProvisional struct {
	mu        sync.Mutex
	rseq      uint32
	pending   *pendingReliableProvisional
	last      *sip.Request
	confirmed bool
}

type pendingReliableProvisional struct {
	ack  ReliableAck
	done chan struct{}
}

func (d *DialogServerSession) RingingReliable(ctx context.Context, headers ...sip.Header) error {
	return d.respondReliable(ctx, sip.StatusRinging, "Ringing", nil, headers[:len(headers):len(headers)]...)
}

func (d *DialogServerSession) ProgressMediaReliable(ctx context.Context, opts ProgressMediaOptions) (*DialogMedia, error) {
	if !HasSDP(d.InviteRequest) {
		return nil, d.failReliableInvite(sip.StatusNotAcceptableHere, "Not Acceptable Here", errors.New("reliable early media requires an SDP offer in the initial INVITE"))
	}
	return d.progressMedia(opts, func(body []byte, headers ...sip.Header) error {
		return d.respondReliable(ctx, sip.StatusSessionInProgress, "Session Progress", body, headers...)
	})
}

func (d *DialogServerSession) respondReliable(ctx context.Context, code int, reason string, body []byte, headers ...sip.Header) error {
	if !Has100rel(d.InviteRequest, "Supported") && !Has100rel(d.InviteRequest, "Require") {
		return errors.New("peer did not negotiate reliable provisional responses")
	}
	state := &d.reliable
	state.mu.Lock()
	if state.pending != nil || d.LoadState() >= sip.DialogStateEstablished {
		state.mu.Unlock()
		return errors.New("cannot send reliable provisional response outside a pending initial INVITE")
	}
	seq := d.InviteRequest.CSeq().SeqNo
	if state.rseq == 0 {
		state.rseq = rand.Uint32N(maxReliableSequence) + 1
	} else if state.rseq == ^uint32(0) {
		state.mu.Unlock()
		return errors.New("reliable provisional sequence exhausted")
	} else {
		state.rseq++
	}
	pending := &pendingReliableProvisional{ack: ReliableAck{RSeq: state.rseq, CSeq: seq, Method: sip.INVITE}, done: make(chan struct{})}
	state.pending = pending
	state.mu.Unlock()
	defer func() {
		state.mu.Lock()
		if state.pending == pending {
			state.pending = nil
		}
		state.mu.Unlock()
	}()

	headers = append(headers, sip.NewHeader("Require", "100rel"), sip.NewHeader("RSeq", strconv.FormatUint(uint64(pending.ack.RSeq), 10)))
	send := func() error { return d.Respond(code, reason, body, headers...) }
	if err := send(); err != nil {
		return fmt.Errorf("send reliable provisional: %w", err)
	}
	timeout := time.NewTimer(64 * sip.T1)
	defer timeout.Stop()
	interval := sip.T1
	retry := time.NewTimer(interval)
	defer retry.Stop()
	for {
		select {
		case <-pending.done:
			return nil
		case <-d.Context().Done():
			return fmt.Errorf("INVITE ended while waiting for PRACK: %w", context.Cause(d.Context()))
		case <-ctx.Done():
			return d.abortReliableInvite(pending, fmt.Errorf("wait for PRACK: %w", ctx.Err()))
		case <-timeout.C:
			return d.abortReliableInvite(pending, errors.New("reliable provisional response was not acknowledged by PRACK"))
		case <-retry.C:
			select {
			case <-pending.done:
				return nil
			default:
			}
			if err := send(); err != nil {
				return fmt.Errorf("retransmit reliable provisional: %w", err)
			}
			interval *= 2
			retry.Reset(interval)
		}
	}
}

func (d *DialogServerSession) abortReliableInvite(pending *pendingReliableProvisional, cause error) error {
	d.reliable.mu.Lock()
	select {
	case <-pending.done:
		d.reliable.mu.Unlock()
		return nil
	default:
		d.reliable.pending = nil
		d.reliable.mu.Unlock()
	}
	return d.failReliableInvite(sip.StatusInternalServerError, "Server Internal Error", cause)
}

func (d *DialogServerSession) failReliableInvite(code int, reason string, cause error) error {
	return errors.Join(cause, d.Respond(code, reason, nil))
}

func readReliablePRACK(req *sip.Request, tx sip.ServerTransaction, d *DialogServerSession, rack ReliableAck) error {
	state := &d.reliable
	state.mu.Lock()
	defer state.mu.Unlock()
	pending := state.pending
	if pending == nil || pending.ack != rack || d.Context().Err() != nil ||
		req.CSeq().SeqNo <= rack.CSeq || (state.last != nil && req.CSeq().SeqNo <= state.last.CSeq().SeqNo) {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusCallTransactionDoesNotExists, "Call/Transaction Does Not Exist", nil))
	}
	if HasSDP(req) {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptableHere, "Not Acceptable Here", nil))
	}
	if err := tx.Respond(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil)); err != nil {
		return err
	}
	state.last = req
	state.pending = nil
	close(pending.done)
	return nil
}

func (d *DialogServerSession) isReliableInitialACKReplay(req *sip.Request) bool {
	d.reliable.mu.Lock()
	defer d.reliable.mu.Unlock()
	return d.reliable.confirmed && req.CSeq().SeqNo == d.InviteRequest.CSeq().SeqNo
}

func (d *DialogServerSession) readInviteACK(req *sip.Request, tx sip.ServerTransaction) error {
	d.reliable.mu.Lock()
	defer d.reliable.mu.Unlock()
	if d.reliable.confirmed && req.CSeq().SeqNo == d.InviteRequest.CSeq().SeqNo {
		return nil
	}
	last := d.reliable.last
	if err := d.DialogServerSession.ReadAck(req, tx); err != nil {
		return err
	}
	if last != nil {
		d.reliable.confirmed = true
		d.reliable.last = nil
		return d.Dialog.ReadRequest(last, tx)
	}
	return nil
}

func handleReliablePRACK(cache DialogCachePool, req *sip.Request, tx sip.ServerTransaction) error {
	rack, ok := ParseReliableAck(req)
	cseq := req.CSeq()
	if !ok || cseq == nil || cseq.MethodName != sip.PRACK || cseq.SeqNo > maxReliableSequence || req.From() == nil || req.To() == nil || req.CallID() == nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Bad Request", nil))
	}
	sd, _, err := cache.MatchDialog(req)
	if err != nil || sd == nil {
		return tx.Respond(sip.NewResponseFromRequest(req, sip.StatusCallTransactionDoesNotExists, "Call/Transaction Does Not Exist", nil))
	}
	return readReliablePRACK(req, tx, sd, rack)
}
