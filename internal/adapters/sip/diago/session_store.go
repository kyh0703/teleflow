package diago

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"

	"teleflow/internal/pkg/eventhandler"
)

func sessionKey(instanceID, callID string) string {
	return instanceID + ":" + callID
}

// SessionStore는 활성 SIP 세션을 thread-safe하게 관리한다
type SessionStore struct {
	mu              sync.RWMutex
	dialogs         map[string]diago.DialogSession  // "{instanceID}:{callID}" -> dialog session
	sipCallMappings map[string]string               // "{instanceID}:{callID}" -> SIP Call-ID
	dispatchers     map[string]eventhandler.Subject // "{sipCallID}" -> dispatcher
}

// NewSessionStore는 새로운 SessionStore를 생성한다
func NewSessionStore() *SessionStore {
	return &SessionStore{
		dialogs:         make(map[string]diago.DialogSession),
		sipCallMappings: make(map[string]string),
		dispatchers:     make(map[string]eventhandler.Subject),
	}
}

func dialogSIPCallID(dialog diago.DialogSession) string {
	if dialog == nil || dialog.DialogSIP() == nil {
		return ""
	}

	dialogSIP := dialog.DialogSIP()
	if dialogSIP.InviteRequest != nil {
		if callID := dialogSIP.InviteRequest.CallID(); callID != nil && callID.Value() != "" {
			return callID.Value()
		}
	}
	if dialogSIP.InviteResponse != nil {
		if callID := dialogSIP.InviteResponse.CallID(); callID != nil && callID.Value() != "" {
			return callID.Value()
		}
	}
	return ""
}

func (ss *SessionStore) ensureDispatcherLocked(sipCallID string) eventhandler.Subject {
	dispatcher, exists := ss.dispatchers[sipCallID]
	if !exists {
		dispatcher = eventhandler.NewDispatcher(sipCallID)
		ss.dispatchers[sipCallID] = dispatcher
	}
	return dispatcher
}

// StoreDialog는 dialog session을 저장한다
func (ss *SessionStore) StoreDialog(instanceID, callID string, dialog diago.DialogSession) {
	ss.mu.Lock()
	defer ss.mu.Unlock()

	key := sessionKey(instanceID, callID)
	ss.dialogs[key] = dialog
	if sipCallID := dialogSIPCallID(dialog); sipCallID != "" {
		ss.sipCallMappings[key] = sipCallID
		ss.ensureDispatcherLocked(sipCallID)
	}
}

// GetDialog는 dialog session을 조회한다
func (ss *SessionStore) GetDialog(instanceID, callID string) (diago.DialogSession, bool) {
	ss.mu.RLock()
	defer ss.mu.RUnlock()
	dialog, exists := ss.dialogs[sessionKey(instanceID, callID)]
	return dialog, exists
}

// DeleteDialog는 dialog session을 제거한다
func (ss *SessionStore) DeleteDialog(instanceID, callID string) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	delete(ss.dialogs, key)
	if sipCallID, exists := ss.sipCallMappings[key]; exists {
		delete(ss.sipCallMappings, key)
		if dispatcher, ok := ss.dispatchers[sipCallID]; ok && dispatcher.ListenerCount() == 0 {
			delete(ss.dispatchers, sipCallID)
		}
	}
}

// HangupAll은 모든 활성 dialog의 Hangup을 호출한다
func (ss *SessionStore) HangupAll(ctx context.Context) {
	hangupCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	for _, dialog := range ss.snapshotDialogs() {
		_ = dialog.Hangup(hangupCtx)
	}
}

// CloseAll은 모든 dialog의 Close를 호출한다
func (ss *SessionStore) CloseAll() {
	for _, dialog := range ss.snapshotDialogs() {
		_ = dialog.Close()
	}
}

func (ss *SessionStore) snapshotDialogs() []diago.DialogSession {
	ss.mu.RLock()
	defer ss.mu.RUnlock()

	dialogs := make([]diago.DialogSession, 0, len(ss.dialogs))
	for _, dialog := range ss.dialogs {
		dialogs = append(dialogs, dialog)
	}
	return dialogs
}

func (ss *SessionStore) GetSIPCallID(instanceID, callID string) (string, bool) {
	ss.mu.RLock()
	defer ss.mu.RUnlock()

	sipCallID, exists := ss.sipCallMappings[sessionKey(instanceID, callID)]
	return sipCallID, exists
}

func (ss *SessionStore) GetLogicalCallIDBySIPCallID(instanceID, sipCallID string) (string, bool) {
	ss.mu.RLock()
	defer ss.mu.RUnlock()

	prefix := instanceID + ":"
	for key, mappedSIPCallID := range ss.sipCallMappings {
		if mappedSIPCallID != sipCallID || !strings.HasPrefix(key, prefix) {
			continue
		}
		return strings.TrimPrefix(key, prefix), true
	}
	return "", false
}

func (ss *SessionStore) emitSIPEventBySIPCallID(sipCallID, instanceID string, eventType eventhandler.SIPEventType, logicalCallID string, statusCode int) {
	if sipCallID == "" {
		return
	}

	ss.mu.Lock()
	dispatcher := ss.ensureDispatcherLocked(sipCallID)
	ss.mu.Unlock()

	dispatcher.Notify(eventhandler.Event{
		Type:          eventType,
		SIPCallID:     sipCallID,
		InstanceID:    instanceID,
		LogicalCallID: logicalCallID,
		StatusCode:    statusCode,
	})
}

// emitSIPEvent는 logical call ID에 매핑된 SIP Call-ID dispatcher로 이벤트를 보낸다.
func (ss *SessionStore) emitSIPEvent(instanceID, eventType, callID string) {
	sipCallID, exists := ss.GetSIPCallID(instanceID, callID)
	if !exists {
		return
	}
	ss.emitSIPEventBySIPCallID(sipCallID, instanceID, eventhandler.SIPEventType(eventType), callID, 0)
}

func (ss *SessionStore) EmitSIPEvent(instanceID string, eventType eventhandler.SIPEventType, callID string) {
	sipCallID, exists := ss.GetSIPCallID(instanceID, callID)
	if !exists {
		return
	}
	ss.emitSIPEventBySIPCallID(sipCallID, instanceID, eventType, callID, 0)
}

func (ss *SessionStore) SubscribeSIPEventHandlerBySIPCallID(sipCallID string, listener eventhandler.Listener) error {
	if sipCallID == "" {
		return fmt.Errorf("SIP Call-ID is required")
	}

	ss.mu.Lock()
	dispatcher := ss.ensureDispatcherLocked(sipCallID)
	dispatcher.Register(listener)
	ss.mu.Unlock()
	return nil
}

func (ss *SessionStore) SubscribeSIPEventHandler(instanceID, callID string, listener eventhandler.Listener) (string, error) {
	sipCallID, exists := ss.GetSIPCallID(instanceID, callID)
	if !exists || sipCallID == "" {
		return "", fmt.Errorf("no SIP Call-ID for instance %s (callID: %s)", instanceID, callID)
	}
	if err := ss.SubscribeSIPEventHandlerBySIPCallID(sipCallID, listener); err != nil {
		return "", err
	}
	return sipCallID, nil
}

func (ss *SessionStore) UnsubscribeSIPEventHandler(sipCallID string, listener eventhandler.Listener) {
	ss.mu.Lock()
	defer ss.mu.Unlock()

	dispatcher, exists := ss.dispatchers[sipCallID]
	if !exists {
		return
	}

	dispatcher.Deregister(listener)
	if dispatcher.ListenerCount() == 0 {
		delete(ss.dispatchers, sipCallID)
	}
}
