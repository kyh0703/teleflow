package diago

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/domain"
)

func (e *Engine) liveDTMFExecutor() *Executor {
	e.mu.Lock()
	defer e.mu.Unlock()
	if !e.running || e.terminal != terminalStateRunning || e.scenarioCleanup.Load() {
		return nil
	}
	return e.executor
}

func (ss *SessionStore) liveDTMFDialog(instanceID, sipCallID string) (string, diago.DialogSession, *diago.DialogMedia, error) {
	ss.mu.RLock()
	defer ss.mu.RUnlock()
	var key logicalSessionKey
	var dialog diago.DialogSession
	for k, id := range ss.sipCallMappings {
		if k.instanceID != instanceID || id != sipCallID {
			continue
		}
		if dialog != nil {
			return "", nil, nil, errors.New("ambiguous SIP Call-ID for live DTMF")
		}
		key, dialog = k, ss.dialogs[k]
	}
	if dialog == nil || dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed || dialogSIPCallID(dialog) != sipCallID || dialog.Context().Err() != nil {
		return "", nil, nil, errors.New("live DTMF requires the selected call to be connected")
	}
	return key.callID, dialog, ss.media[key], nil
}

func (e *Engine) SendLiveDTMF(instanceID, sipCallID, digits, mode string) error {
	if instanceID == "" || sipCallID == "" {
		return errors.New("live DTMF requires an instance and SIP Call-ID")
	}
	if len(digits) == 0 || len(digits) > 32 {
		return errors.New("live DTMF requires 1–32 digits")
	}
	digits = strings.ToUpper(digits)
	for _, digit := range digits {
		if !isValidDTMF(digit) {
			return errors.New("invalid DTMF digits (allowed: 0-9, *, #, A-D)")
		}
	}
	method := domain.DTMFMode(mode)
	if method != domain.DTMFRTP && method != domain.DTMFSIPInfo {
		return errors.New("live DTMF requires rtp or sip-info mode")
	}
	ex := e.liveDTMFExecutor()
	if ex == nil {
		return errors.New("live DTMF requires a running scenario")
	}
	callID, dialog, m, err := ex.sessions.liveDTMFDialog(instanceID, sipCallID)
	if err != nil {
		return err
	}
	if _, busy := ex.liveDTMF.LoadOrStore(dialog, struct{}{}); busy {
		return errors.New("a DTMF send is already in progress on this call")
	}
	defer ex.liveDTMF.Delete(dialog)

	var writer *diago.DTMFWriter
	if method == domain.DTMFRTP {
		if m == nil {
			return errors.New("RTP DTMF requires negotiated media")
		}
		writer, err = m.AudioWriterDTMF()
		if err != nil {
			return fmt.Errorf("RTP DTMF: %w", err)
		}
		resume := ex.pausePhoneMicrophone(instanceID)
		defer resume()
	}
	ctx, cancel := context.WithTimeout(dialog.Context(), 10*time.Second)
	defer cancel()
	sent := 0
	for _, digit := range digits {
		if err = ctx.Err(); err != nil {
			break
		}
		current, currentMedia := ex.sessions.dialogWithMedia(instanceID, callID)
		if current != dialog || currentMedia != m || dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed || e.liveDTMFExecutor() != ex {
			err = errors.New("the selected call is no longer active")
			break
		}
		if method == domain.DTMFRTP {
			err = writer.WriteDTMF(digit)
		} else {
			err = sendSIPInfoDTMF(ctx, dialog, digit)
		}
		if err != nil {
			break
		}
		sent++
	}
	if sent > 0 && e.liveDTMFExecutor() == ex {
		level := "info"
		if err != nil {
			level = "warn"
		}
		e.emitActionLog("", instanceID, fmt.Sprintf("Sent %d DTMF digits (%s)", sent, method), level,
			WithCallID(callID), WithSIPMessage("sent", "", 0, sipCallID, "", ""))
	}
	if err != nil {
		return fmt.Errorf("live DTMF (%s) stopped after %d digits: %w", method, sent, err)
	}
	return nil
}
