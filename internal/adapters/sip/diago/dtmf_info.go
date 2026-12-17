package diago

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"mime"
	"strconv"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

const (
	sipInfoDTMFRelay    = "application/dtmf-relay"
	sipInfoDTMFSimple   = "application/dtmf"
	sipInfoDTMFQueueCap = 32
)

type sipInfoDialogs struct {
	mu      sync.Mutex
	dialogs map[*sipgo.Dialog]*sipInfoDialog
	closed  bool
}

type sipInfoDialog struct {
	ackReady <-chan struct{}
	digits   chan rune
	done     chan struct{}
	stop     func() bool
	lastCSeq uint32
	hasCSeq  bool
}

func (d *sipInfoDialog) openInbox() chan rune {
	if d.digits == nil {
		d.digits = make(chan rune, sipInfoDTMFQueueCap)
		d.done = make(chan struct{})
	}
	return d.digits
}

func (inst *ManagedInstance) trackSIPInfoDialog(dialog diago.DialogSession) {
	key := dialog.DialogSIP()
	dialogs := &inst.sipInfo
	dialogs.mu.Lock()
	defer dialogs.mu.Unlock()
	if dialogs.closed || dialogs.dialogs[key] != nil {
		return
	}

	state := &sipInfoDialog{}
	if _, inbound := dialog.(*diago.DialogServerSession); inbound {
		state.lastCSeq = key.InviteRequest.CSeq().SeqNo
		state.hasCSeq = true
	}
	if dialogs.dialogs == nil {
		dialogs.dialogs = make(map[*sipgo.Dialog]*sipInfoDialog)
	}
	dialogs.dialogs[key] = state
	remove := func() {
		dialogs.mu.Lock()
		defer dialogs.mu.Unlock()
		dialogs.remove(key)
	}
	state.stop = context.AfterFunc(dialog.Context(), remove)
}

func (inst *ManagedInstance) bindSIPInfoMedia(dialog diago.DialogSession, m *diago.DialogMedia) {
	key := dialog.DialogSIP()
	dialogs := &inst.sipInfo
	m.OnClose(func() error {
		dialogs.mu.Lock()
		defer dialogs.mu.Unlock()
		dialogs.remove(key)
		return nil
	})
}

func (d *sipInfoDialogs) remove(key *sipgo.Dialog) {
	if state := d.dialogs[key]; state != nil {
		delete(d.dialogs, key)
		state.stop()
		if state.done != nil {
			close(state.done)
		}
	}
}

func (d *sipInfoDialogs) close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.closed = true
	for key := range d.dialogs {
		d.remove(key)
	}
	d.dialogs = nil
}

func sendSIPInfoDTMF(ctx context.Context, dialog diago.DialogSession, digit rune) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	switch digit {
	case 'a', 'b', 'c', 'd':
		digit -= 'a' - 'A'
	}
	if !isValidDTMF(digit) {
		return fmt.Errorf("invalid SIP INFO DTMF digit")
	}
	if dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed {
		return fmt.Errorf("SIP INFO DTMF requires a confirmed dialog")
	}
	target, ok := dialog.(interface{ RemoteContact() *sip.ContactHeader })
	if !ok {
		return fmt.Errorf("dialog %T has no SIP remote contact", dialog)
	}
	contact := target.RemoteContact()
	if contact == nil {
		return fmt.Errorf("missing remote contact for SIP INFO DTMF")
	}
	req := sip.NewRequest(sip.INFO, contact.Address)
	req.SetTransport(dialog.DialogSIP().InviteRequest.Transport())
	req.AppendHeader(sip.NewHeader("Content-Type", sipInfoDTMFRelay))
	body := []byte("Signal=0\r\nDuration=160\r\n")
	body[len("Signal=")] = byte(digit)
	req.SetBody(body)

	res, err := dialog.Do(ctx, req)
	if err != nil {
		return fmt.Errorf("send SIP INFO DTMF: %w", err)
	}
	if !res.IsSuccess() {
		return fmt.Errorf("SIP INFO DTMF rejected: SIP %d", res.StatusCode)
	}
	return nil
}

func (inst *ManagedInstance) receiveSIPInfoDTMF(ctx context.Context, dialog diago.DialogSession, expected string) (rune, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	dialogCtx := dialog.Context()
	dialogs := &inst.sipInfo
	dialogs.mu.Lock()
	state := dialogs.dialogs[dialog.DialogSIP()]
	if state == nil {
		dialogs.mu.Unlock()
		return 0, sipInfoDialogClosed(dialogCtx)
	}
	digits := state.openInbox()
	done := state.done
	dialogs.mu.Unlock()

	for {
		select {
		case <-ctx.Done():
			return 0, ctx.Err()
		case <-dialogCtx.Done():
			return 0, sipInfoDialogClosed(dialogCtx)
		case <-done:
			return 0, sipInfoDialogClosed(dialogCtx)
		case digit := <-digits:
			if err := ctx.Err(); err != nil {
				return 0, err
			}
			if dialogCtx.Err() != nil {
				return 0, sipInfoDialogClosed(dialogCtx)
			}
			select {
			case <-done:
				return 0, sipInfoDialogClosed(dialogCtx)
			default:
			}
			if expected == "" || expected == string(digit) {
				return digit, nil
			}
		}
	}
}

func sipInfoDialogClosed(ctx context.Context) error {
	cause := context.Cause(ctx)
	if cause == nil {
		cause = context.Canceled
	}
	return fmt.Errorf("SIP INFO dialog closed or unavailable: %w", cause)
}

func (inst *ManagedInstance) requestMiddleware(log *slog.Logger) func(sipgo.RequestHandler) sipgo.RequestHandler {
	if log == nil {
		log = sip.DefaultLogger()
	}
	return func(next sipgo.RequestHandler) sipgo.RequestHandler {
		return func(req *sip.Request, tx sip.ServerTransaction) {
			if err := inst.validateSecureSIPRequest(req); err != nil {
				log.Warn("Rejected insecure SIP request", "method", req.Method, "reason", err)
				if req.Method != sip.ACK {
					_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusNotAcceptableHere, "Not Acceptable Here", nil))
				}
				return
			}
			if inst.sessionSends != nil {
				tx = stampedServerTx{ServerTransaction: tx, instance: inst.Config.ID, sends: inst.sessionSends}
			}
			if req.Method == sip.BYE {
				inst.handlePeerBYE(next, req, tx)
				return
			}
			if req.Method != sip.INFO {
				if req.IsInvite() {
					if to := req.To(); to != nil {
						if _, tagged := sipTraceTag(to.Params); !tagged {
							if inst.ringGroupSends != nil {
								tx = ringGroupServerTx{ServerTransaction: tx, instance: inst.Config.ID, sends: inst.ringGroupSends}
							}
							if inst.prackSends != nil {
								tx = stampedServerTx{ServerTransaction: tx, instance: inst.Config.ID, sends: inst.prackSends}
							}
						} else if diago.Has100rel(req, "Require") {
							res := sip.NewResponseFromRequest(req, sip.StatusBadExtension, "Bad Extension", nil)
							res.AppendHeader(sip.NewHeader("Unsupported", "100rel"))
							_ = tx.Respond(res)
							return
						}
					}
				}
				next(req, tx)
				return
			}
			status := inst.handleSIPInfoDTMF(req, tx)
			res := sip.NewResponseFromRequest(req, status, sipResponseReasonPhrase(status), nil)
			if status == sip.StatusUnsupportedMediaType {
				res.AppendHeader(sip.NewHeader("Accept", sipInfoDTMFRelay+", "+sipInfoDTMFSimple))
			}
			if err := tx.Respond(res); err != nil {
				log.Warn("Failed to respond to DTMF INFO", "error", err)
			}
		}
	}
}

func (dialogs *sipInfoDialogs) awaitACK(dialog *sipgo.Dialog, tx sip.ServerTransaction) bool {
	dialogs.mu.Lock()
	state := dialogs.dialogs[dialog]
	if state == nil {
		dialogs.mu.Unlock()
		return false
	}
	if state.ackReady == nil {
		ready := make(chan struct{})
		notify := sync.OnceFunc(func() { close(ready) })
		dialog.OnStateReplay(func(s sip.DialogState) {
			if s == sip.DialogStateConfirmed {
				notify()
			}
		})
		state.ackReady = ready
	}
	ready := state.ackReady
	dialogs.mu.Unlock()

	select {
	case <-ready:
		return true
	case <-dialog.Context().Done():
	case <-tx.Done():
	case <-time.After(64 * sip.T1):
	}
	return false
}

func (inst *ManagedInstance) handleSIPInfoDTMF(req *sip.Request, tx sip.ServerTransaction) int {
	cseq := req.CSeq()
	if cseq == nil || cseq.MethodName != sip.INFO || cseq.SeqNo >= 1<<31 {
		return sip.StatusBadRequest
	}
	dialog := inst.matchRequestDialog(req)
	if dialog == nil {
		return sip.StatusCallTransactionDoesNotExists
	}
	dialogs := &inst.sipInfo
	if dialog.LoadState() == sip.DialogStateEstablished && !dialogs.awaitACK(dialog, tx) {
		return sip.StatusCallTransactionDoesNotExists
	}
	if dialog.LoadState() != sip.DialogStateConfirmed {
		return sip.StatusCallTransactionDoesNotExists
	}
	digit, status := parseSIPInfoDTMF(req)

	dialogs.mu.Lock()
	defer dialogs.mu.Unlock()
	state := dialogs.dialogs[dialog]
	if state == nil || dialog.Context().Err() != nil {
		return sip.StatusCallTransactionDoesNotExists
	}
	if (state.hasCSeq && cseq.SeqNo <= state.lastCSeq) || dialog.ReadRequest(req, tx) != nil {
		return sip.StatusInternalServerError
	}
	state.lastCSeq, state.hasCSeq = cseq.SeqNo, true
	if status != sip.StatusOK {
		return status
	}
	select {
	case state.openInbox() <- digit:
		return sip.StatusOK
	default:
		return sip.StatusServiceUnavailable
	}
}

func (inst *ManagedInstance) matchRequestDialog(req *sip.Request) *sipgo.Dialog {
	callID, from, to := req.CallID(), req.From(), req.To()
	if callID == nil || *callID == "" || from == nil || to == nil {
		return nil
	}
	remoteTag, _ := from.Params.Get("tag")
	localTag, _ := to.Params.Get("tag")
	if remoteTag == "" || localTag == "" {
		return nil
	}
	ctx := context.Background()
	id := sip.DialogIDMake(string(*callID), localTag, remoteTag)
	if server, err := inst.UA.DialogCacheServer().DialogLoad(ctx, id); err == nil {
		inv := server.InviteRequest
		if *inv.CallID() == *callID && hasSIPInfoTag(inv.From().Params, remoteTag) && hasSIPInfoTag(inv.To().Params, localTag) {
			return server.DialogSIP()
		}
	}
	id = sip.DialogIDMake(string(*callID), remoteTag, localTag)
	if client, err := inst.UA.DialogCacheClient().DialogLoad(ctx, id); err == nil {
		if *client.InviteRequest.CallID() == *callID && hasSIPInfoTag(client.InviteRequest.From().Params, localTag) && hasSIPInfoTag(client.InviteResponse.To().Params, remoteTag) {
			return client.DialogSIP()
		}
	}
	return nil
}

func hasSIPInfoTag(params sip.HeaderParams, want string) bool {
	tag, _ := params.Get("tag")
	return tag == want
}

func parseSIPInfoDTMF(req *sip.Request) (rune, int) {
	contentType := req.ContentType()
	if contentType == nil {
		return 0, sip.StatusBadRequest
	}
	mediaType, _, err := mime.ParseMediaType(contentType.Value())
	if err != nil {
		return 0, sip.StatusBadRequest
	}

	var digit rune
	switch mediaType {
	case sipInfoDTMFRelay:
		var hasDuration bool
		for line := range bytes.Lines(req.Body()) {
			line = bytes.TrimSpace(line)
			if len(line) == 0 {
				continue
			}
			key, value, ok := bytes.Cut(line, []byte("="))
			if !ok {
				return 0, sip.StatusBadRequest
			}
			key, value = bytes.TrimSpace(key), bytes.TrimSpace(value)
			switch {
			case bytes.EqualFold(key, []byte("Signal")) && digit == 0:
				digit = parseSIPInfoDigit(value)
				if digit == 0 {
					return 0, sip.StatusBadRequest
				}
			case bytes.EqualFold(key, []byte("Duration")) && !hasDuration:
				duration, err := strconv.ParseUint(string(value), 10, 32)
				if err != nil || duration == 0 {
					return 0, sip.StatusBadRequest
				}
				hasDuration = true
			default:
				return 0, sip.StatusBadRequest
			}
		}
	case sipInfoDTMFSimple:
		digit = parseSIPInfoDigit(bytes.TrimSpace(req.Body()))
	default:
		return 0, sip.StatusUnsupportedMediaType
	}
	if digit == 0 {
		return 0, sip.StatusBadRequest
	}
	return digit, sip.StatusOK
}

func parseSIPInfoDigit(value []byte) rune {
	if len(value) != 1 {
		return 0
	}
	b := value[0]
	switch {
	case b >= '0' && b <= '9', b == '*', b == '#', b >= 'A' && b <= 'D':
		return rune(b)
	case b >= 'a' && b <= 'd':
		return rune(b - ('a' - 'A'))
	default:
		return 0
	}
}
