package diago

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/google/uuid"

	"teleflow/internal/adapters/audio"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/pkg/eventhandler"
)

type logicalSessionKey struct {
	instanceID string
	callID     string
}

func sessionKey(instanceID, callID string) logicalSessionKey {
	return logicalSessionKey{instanceID: instanceID, callID: callID}
}

const answerResponseDelay = 250 * time.Millisecond

const (
	incomingMatchModeAnyCaller    = "any_caller"
	incomingMatchModeCallerNumber = "caller_number"
)

func isSupportedRejectCode(code int) bool {
	return code >= 400 && code <= 699
}

func sipResponseReasonPhrase(code int) string {
	switch code {
	case sip.StatusOK:
		return "OK"
	case sip.StatusTrying:
		return "Trying"
	case sip.StatusRinging:
		return "Ringing"
	case sip.StatusCallIsForwarded:
		return "Call Is Being Forwarded"
	case sip.StatusQueued:
		return "Queued"
	case sip.StatusSessionInProgress:
		return "Session Progress"
	case sip.StatusMovedPermanently:
		return "Moved Permanently"
	case sip.StatusMovedTemporarily:
		return "Moved Temporarily"
	case sip.StatusUseProxy:
		return "Use Proxy"
	case sip.StatusBadRequest:
		return "Bad Request"
	case sip.StatusUnauthorized:
		return "Unauthorized"
	case sip.StatusPaymentRequired:
		return "Payment Required"
	case sip.StatusForbidden:
		return "Forbidden"
	case sip.StatusNotFound:
		return "Not Found"
	case sip.StatusMethodNotAllowed:
		return "Method Not Allowed"
	case sip.StatusNotAcceptable:
		return "Not Acceptable"
	case sip.StatusProxyAuthRequired:
		return "Proxy Authentication Required"
	case sip.StatusRequestTimeout:
		return "Request Timeout"
	case sip.StatusConflict:
		return "Conflict"
	case sip.StatusGone:
		return "Gone"
	case sip.StatusRequestEntityTooLarge:
		return "Request Entity Too Large"
	case sip.StatusRequestURITooLong:
		return "Request-URI Too Long"
	case sip.StatusUnsupportedMediaType:
		return "Unsupported Media Type"
	case sip.StatusRequestedRangeNotSatisfiable:
		return "Requested Range Not Satisfiable"
	case sip.StatusBadExtension:
		return "Bad Extension"
	case sip.StatusExtensionRequired:
		return "Extension Required"
	case sip.StatusIntervalToBrief:
		return "Interval Too Brief"
	case sip.StatusTemporarilyUnavailable:
		return "Temporarily unavailable"
	case sip.StatusCallTransactionDoesNotExists:
		return "Call/Transaction Does Not Exist"
	case sip.StatusLoopDetected:
		return "Loop Detected"
	case sip.StatusTooManyHops:
		return "Too Many Hops"
	case sip.StatusAddressIncomplete:
		return "Address Incomplete"
	case sip.StatusAmbiguous:
		return "Ambiguous"
	case sip.StatusBusyHere:
		return "Busy Here"
	case sip.StatusRequestTerminated:
		return "Request Terminated"
	case sip.StatusNotAcceptableHere:
		return "Not Acceptable Here"
	case sip.StatusRequestPending:
		return "Request Pending"
	case sip.StatusInternalServerError:
		return "Internal Server Error"
	case sip.StatusNotImplemented:
		return "Not Implemented"
	case sip.StatusBadGateway:
		return "Bad Gateway"
	case sip.StatusServiceUnavailable:
		return "Service Unavailable"
	case sip.StatusGatewayTimeout:
		return "Gateway Timeout"
	case sip.StatusVersionNotSupported:
		return "Version Not Supported"
	case sip.StatusMessageTooLarge:
		return "Message Too Large"
	case sip.StatusGlobalBusyEverywhere:
		return "Busy Everywhere"
	case sip.StatusGlobalDecline:
		return "Decline"
	case sip.StatusGlobalDoesNotExistAnywhere:
		return "Does Not Exist Anywhere"
	case sip.StatusGlobalNotAcceptable:
		return "Not Acceptable"
	default:
		return "SIP Response"
	}
}

func WithInboundResponseSIPMessage(session *diago.DialogServerSession, responseCode int, reasonPhrase string, note ...string) ActionLogOption {
	return func(data *ActionLogEvent) {
		if reasonPhrase == "" {
			reasonPhrase = sipResponseReasonPhrase(responseCode)
		}

		msg := &SIPMessageDetail{
			Direction:    "sent",
			MessageType:  "response",
			Method:       string(sip.INVITE),
			ResponseCode: responseCode,
			ReasonPhrase: reasonPhrase,
		}

		if session != nil && session.InviteRequest != nil {
			invite := session.InviteRequest
			if callID := invite.CallID(); callID != nil && callID.Value() != "" {
				msg.CallID = callID.Value()
			}
			if from := invite.From(); from != nil {
				msg.From = from.Address.User
			}
			msg.To = invite.Recipient.User
		}

		if len(note) > 0 && note[0] != "" {
			msg.Note = note[0]
		}

		data.SIPMessage = msg
	}
}

func WithInboundInviteSIPMessage(session *diago.DialogServerSession) ActionLogOption {
	return func(data *ActionLogEvent) {
		if session == nil || session.InviteRequest == nil {
			return
		}
		withSIPMessageDetail("received", session.InviteRequest, false)(data)
	}
}

type inboundAnswerExecutor interface {
	answerWithRemoteOffer(opts diago.AnswerOptions) (*diago.DialogMedia, error)
	answerWithoutRemoteOffer(opts diago.AnswerOptions) (*diago.DialogMedia, error)
}

type dialogServerSessionAnswerExecutor struct {
	session *diago.DialogServerSession
}

func (e dialogServerSessionAnswerExecutor) answerWithRemoteOffer(opts diago.AnswerOptions) (*diago.DialogMedia, error) {
	return e.session.Answer(opts)
}

func (e dialogServerSessionAnswerExecutor) answerWithoutRemoteOffer(opts diago.AnswerOptions) (*diago.DialogMedia, error) {
	m, err := e.session.AnswerLateWithOptions(opts)
	if m != nil && e.session.DialogSIP().LoadState() == sip.DialogStateConfirmed {
		sess := m.MediaSession()
		if sess == nil || len(sess.CommonCodecs()) == 0 || sess.Raddr.IP == nil {
			return m, err
		}
		return m, nil
	}
	return m, err
}

func executeInboundAnswer(executor inboundAnswerExecutor, hasRemoteOffer bool, opts diago.AnswerOptions) (*diago.DialogMedia, error) {
	if hasRemoteOffer {
		return executor.answerWithRemoteOffer(opts)
	}
	return executor.answerWithoutRemoteOffer(opts)
}

// SessionStore는 활성 SIP 세션을 thread-safe하게 관리한다
type SessionStore struct {
	mu              sync.RWMutex
	dialogs         map[logicalSessionKey]diago.DialogSession
	media           map[logicalSessionKey]*diago.DialogMedia
	sipCallMappings map[logicalSessionKey]string
	dispatchers     map[string]eventhandler.Subject // "{sipCallID}" -> dispatcher
	transfers       map[logicalSessionKey]chan struct{}
	mediaEvents     map[mediaEventKey]chan struct{}
	outbound        map[logicalSessionKey]*outboundInviteResult
	rtpRecovery     map[logicalSessionKey]struct{}
}

type mediaEventKey struct {
	session logicalSessionKey
	event   eventhandler.SIPEventType
}

type outboundInviteResult struct {
	done    chan struct{}
	ringing chan struct{}
	cancel  context.CancelCauseFunc
	sipID   string
	err     error
}

func (result *outboundInviteResult) wait(ctx context.Context, timeout time.Duration) error {
	waitCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	select {
	case <-result.done:
	case <-waitCtx.Done():
		select {
		case <-result.done:
		default:
			return waitCtx.Err()
		}
	}
	return result.err
}

func isRemoteMediaEvent(event eventhandler.SIPEventType) bool {
	return event == eventhandler.SIPEventHeld || event == eventhandler.SIPEventRetrieved
}

// NewSessionStore는 새로운 SessionStore를 생성한다
func NewSessionStore() *SessionStore {
	return &SessionStore{
		dialogs:         make(map[logicalSessionKey]diago.DialogSession),
		media:           make(map[logicalSessionKey]*diago.DialogMedia),
		sipCallMappings: make(map[logicalSessionKey]string),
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
	if ss.dialogs[key] != dialog {
		delete(ss.transfers, key)
		delete(ss.outbound, key)
	}
	ss.storeDialogLocked(key, dialog)
}

func (ss *SessionStore) storeOutboundInvite(instanceID, callID string, dialog diago.DialogSession, cancel context.CancelCauseFunc) *outboundInviteResult {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	delete(ss.transfers, key)
	ss.storeDialogLocked(key, dialog)
	if ss.outbound == nil {
		ss.outbound = make(map[logicalSessionKey]*outboundInviteResult)
	}
	result := &outboundInviteResult{
		done: make(chan struct{}), ringing: make(chan struct{}),
		cancel: cancel, sipID: ss.sipCallMappings[key],
	}
	ss.outbound[key] = result
	return result
}

func (ss *SessionStore) outboundInvite(instanceID, callID string) *outboundInviteResult {
	ss.mu.RLock()
	defer ss.mu.RUnlock()
	return ss.outbound[sessionKey(instanceID, callID)]
}

func (ss *SessionStore) clearOutboundInvite(instanceID, callID string) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	delete(ss.outbound, sessionKey(instanceID, callID))
}

func (ss *SessionStore) storeDialogLocked(key logicalSessionKey, dialog diago.DialogSession) {
	if ss.dialogs[key] != dialog {
		delete(ss.media, key)
		delete(ss.rtpRecovery, key)
		ss.deleteMediaEventsLocked(key)
	}
	ss.dialogs[key] = dialog
	if sipCallID := dialogSIPCallID(dialog); sipCallID != "" {
		ss.sipCallMappings[key] = sipCallID
		ss.ensureDispatcherLocked(sipCallID)
	}
}

func (ss *SessionStore) storeTransferredDialog(instanceID, callID string, dialog diago.DialogSession, m *diago.DialogMedia) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	delete(ss.outbound, key)
	ss.storeDialogLocked(key, dialog)
	ss.media[key] = m
	select {
	case ss.transferSignalLocked(key) <- struct{}{}:
	default:
	}
}

func (ss *SessionStore) transferSignalLocked(key logicalSessionKey) chan struct{} {
	if ss.transfers == nil {
		ss.transfers = make(map[logicalSessionKey]chan struct{})
	}
	ready := ss.transfers[key]
	if ready == nil {
		ready = make(chan struct{}, 1)
		ss.transfers[key] = ready
	}
	return ready
}

func (ss *SessionStore) transferSignal(instanceID, callID string) (<-chan struct{}, error) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	if ss.dialogs[key] == nil {
		return nil, fmt.Errorf("no active dialog for Transferred event (callID: %s)", callID)
	}
	return ss.transferSignalLocked(key), nil
}

func (ss *SessionStore) mediaEventSignalLocked(key mediaEventKey) chan struct{} {
	if ss.mediaEvents == nil {
		ss.mediaEvents = make(map[mediaEventKey]chan struct{})
	}
	ready := ss.mediaEvents[key]
	if ready == nil {
		ready = make(chan struct{}, 1)
		ss.mediaEvents[key] = ready
	}
	return ready
}

func (ss *SessionStore) mediaEventSignal(instanceID, callID string, event eventhandler.SIPEventType) (string, <-chan struct{}, error) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	sipCallID := ss.sipCallMappings[key]
	if sipCallID == "" {
		return "", nil, fmt.Errorf("no SIP Call-ID for instance %s (callID: %s)", instanceID, callID)
	}
	return sipCallID, ss.mediaEventSignalLocked(mediaEventKey{key, event}), nil
}

func (ss *SessionStore) deleteMediaEventsLocked(key logicalSessionKey) {
	delete(ss.mediaEvents, mediaEventKey{key, eventhandler.SIPEventHeld})
	delete(ss.mediaEvents, mediaEventKey{key, eventhandler.SIPEventRetrieved})
}

// GetDialog는 dialog session을 조회한다
func (ss *SessionStore) GetDialog(instanceID, callID string) (diago.DialogSession, bool) {
	ss.mu.RLock()
	defer ss.mu.RUnlock()
	dialog, exists := ss.dialogs[sessionKey(instanceID, callID)]
	return dialog, exists
}

func (ss *SessionStore) setDialogMedia(instanceID, callID string, dialog diago.DialogSession, m *diago.DialogMedia) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	if ss.dialogs[key] == dialog {
		ss.media[key] = m
	}
}

func (ss *SessionStore) dialogMedia(instanceID, callID string) *diago.DialogMedia {
	ss.mu.RLock()
	defer ss.mu.RUnlock()
	return ss.media[sessionKey(instanceID, callID)]
}

func (ss *SessionStore) dialogWithMedia(instanceID, callID string) (diago.DialogSession, *diago.DialogMedia) {
	ss.mu.RLock()
	defer ss.mu.RUnlock()
	key := sessionKey(instanceID, callID)
	return ss.dialogs[key], ss.media[key]
}

// DeleteDialog는 dialog session을 제거한다
func (ss *SessionStore) DeleteDialog(instanceID, callID string) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	delete(ss.outbound, key)
	ss.deleteDialogLocked(key)
}

func (ss *SessionStore) deleteDialogIfCurrent(instanceID, callID string, dialog diago.DialogSession) {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	key := sessionKey(instanceID, callID)
	if ss.dialogs[key] == dialog {
		delete(ss.outbound, key)
		ss.deleteDialogLocked(key)
	}
}

func (ss *SessionStore) deleteDialogLocked(key logicalSessionKey) {
	delete(ss.dialogs, key)
	delete(ss.media, key)
	delete(ss.rtpRecovery, key)
	delete(ss.transfers, key)
	ss.deleteMediaEventsLocked(key)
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

func commandSIPHeaders(node *GraphNode, headers ...sip.Header) []sip.Header {
	headers = slices.Grow(headers, len(node.SIPHeaders))
	for _, header := range node.SIPHeaders {
		headers = append(headers, sip.NewHeader(header.Name, header.Value))
	}
	return headers
}

func callIDOrDefault(node *GraphNode) string {
	if node.CallID == "" {
		return defaultCallID
	}
	return node.CallID
}

func (ex *Executor) emitNodeActionLog(node *GraphNode, instanceID, message, level string, opts ...ActionLogOption) {
	if node == nil {
		ex.engine.emitActionLog("", instanceID, message, level, opts...)
		return
	}

	callID := callIDOrDefault(node)
	mergedOpts := append([]ActionLogOption{}, opts...)
	mergedOpts = append(mergedOpts, WithCallID(callID))
	sipCallID, _ := ex.sessions.GetSIPCallID(instanceID, callID)
	if level == "error" || level == "warning" || level == "warn" {
		if sipCallID == "" {
			if invite := ex.sessions.outboundInvite(instanceID, callID); invite != nil {
				sipCallID = invite.sipID
			}
		}
		mergedOpts = append(mergedOpts, func(event *ActionLogEvent) {
			event.sipCallID = sipCallID
			if dn := getStringField(node.Data, "sourceDn", ""); dn != "" {
				event.InstanceLabel = dn
			}
		})
	}
	if sipCallID != "" {
		mergedOpts = append(mergedOpts, WithSIPMessageCallID(sipCallID))
	}
	ex.engine.emitActionLog(node.ID, instanceID, message, level, mergedOpts...)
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

	for key, mappedSIPCallID := range ss.sipCallMappings {
		if mappedSIPCallID != sipCallID || key.instanceID != instanceID {
			continue
		}
		return key.callID, true
	}
	return "", false
}

func (ss *SessionStore) emitSIPEventBySIPCallID(sipCallID, instanceID string, eventType eventhandler.SIPEventType, logicalCallID string, statusCode int) {
	if sipCallID == "" {
		return
	}

	ss.mu.Lock()
	dispatcher := ss.ensureDispatcherLocked(sipCallID)
	if isRemoteMediaEvent(eventType) {
		key := sessionKey(instanceID, logicalCallID)
		if ss.sipCallMappings[key] == sipCallID {
			select {
			case ss.mediaEventSignalLocked(mediaEventKey{key, eventType}) <- struct{}{}:
			default:
			}
		}
	}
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

// Executor는 시나리오 그래프의 노드를 실행한다
type Executor struct {
	engine         *Engine          // 이벤트 발행용 부모 참조
	im             *InstanceManager // UA 조회용
	signalStarted  sync.Map
	ringingStarted sync.Map
	liveRTPStop    <-chan struct{}
	liveRTPWG      sync.WaitGroup
	liveDTMF       sync.Map
	sessions       *SessionStore // 활성 세션 저장소
}

type answerReferDialog interface {
	diago.DialogSession
	Invite(ctx context.Context, opts diago.InviteClientOptions) (*diago.DialogMedia, error)
	Ack(ctx context.Context) error
}

type referClientTransferDialog interface {
	diago.DialogSession
	ReferOptions(ctx context.Context, referTo sip.Uri, opts diago.ReferClientOptions) error
}

type referServerTransferDialog interface {
	diago.DialogSession
	ReferOptions(ctx context.Context, referTo sip.Uri, opts diago.ReferServerOptions) error
}

// NewExecutor는 새로운 Executor를 생성한다
func NewExecutor(engine *Engine, im *InstanceManager) *Executor {
	return &Executor{
		engine:   engine,
		im:       im,
		sessions: NewSessionStore(),
	}
}

// ExecuteChain은 시작 노드부터 체인을 순차적으로 실행한다
func (ex *Executor) ExecuteChain(ctx context.Context, instanceID string, startNode *GraphNode) error {
	currentNode := startNode

	for currentNode != nil {
		// Context 취소 확인
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		// 현재 노드 실행
		err := ex.executeNode(ctx, instanceID, currentNode)
		if err != nil {
			// 실패 시 failure 분기 확인
			if currentNode.FailureNext != nil {
				currentNode = currentNode.FailureNext
				continue
			}
			// failure 분기 없으면 에러 반환 (전체 중단)
			return err
		}

		// 성공 시 다음 노드로
		currentNode = currentNode.SuccessNext
	}

	return nil
}

// executeNode는 단일 노드를 실행한다
func (ex *Executor) executeNode(ctx context.Context, instanceID string, node *GraphNode) error {
	// 노드 상태를 "running"으로 변경
	ex.engine.emitNodeState(node.ID, NodeStatePending, NodeStateRunning)

	var err error
	switch node.Type {
	case "command":
		err = ex.executeCommand(ctx, instanceID, node)
	case "event":
		err = ex.executeEvent(ctx, instanceID, node)
	default:
		err = nil // unknown type은 무시 (향후 확장)
	}

	if err != nil {
		ex.emitNodeActionLog(node, instanceID, err.Error(), "error")
		// 실패 이벤트 발행
		ex.engine.emitNodeState(node.ID, NodeStateRunning, NodeStateFailed)
		return err
	}

	// 성공 이벤트 발행
	ex.engine.emitNodeState(node.ID, NodeStateRunning, NodeStateCompleted)
	return nil
}

// executeCommand는 Command 노드를 실행한다
func (ex *Executor) executeCommand(ctx context.Context, instanceID string, node *GraphNode) error {
	switch node.Command {
	case string(SIPCommandMakeCall):
		return ex.executeMakeCall(ctx, instanceID, node)
	case string(SIPCommandAnswer):
		return ex.executeAnswer(ctx, instanceID, node)
	case string(SIPCommandRinging):
		return ex.executeRinging(ctx, instanceID, node)
	case string(SIPCommandReject), legacySIPCommandRespond:
		return ex.executeReject(ctx, instanceID, node)
	case string(SIPCommandRelease):
		return ex.executeRelease(ctx, instanceID, node)
	case string(SIPCommandCancel):
		return ex.executeCancel(ctx, instanceID, node)
	case string(SIPCommandPlayAudio):
		return ex.executePlayAudio(ctx, instanceID, node)
	case string(SIPCommandSendDTMF):
		return ex.executeSendDTMF(ctx, instanceID, node)
	case string(SIPCommandHold):
		return ex.executeHold(ctx, instanceID, node)
	case string(SIPCommandRetrieve):
		return ex.executeRetrieve(ctx, instanceID, node)
	case string(SIPCommandBlindTransfer):
		return ex.executeBlindTransfer(ctx, instanceID, node)
	case string(SIPCommandMuteTransfer):
		return ex.executeMuteTransfer(ctx, instanceID, node)
	case string(SIPCommandReferCall):
		return ex.executeReferCall(ctx, instanceID, node)
	case string(SIPCommandAcceptRefer):
		return ex.executeAcceptRefer(ctx, instanceID, node)
	case string(SIPCommandUpdateWANIP):
		return ex.executeUpdateWANIP(ctx, instanceID, node)
	default:
		return fmt.Errorf("unknown command: %s", node.Command)
	}
}

//go:embed audio/*.wav
var builtinAudio embed.FS

type playbackSource struct {
	io.Closer
	reader         io.Reader
	name, mimeType string
}

func playbackMimeType(filePath string) string {
	switch strings.ToLower(filepath.Ext(filePath)) {
	case ".mp3":
		return "audio/mpeg"
	case ".pcm":
		return "audio/pcm"
	default:
		return "audio/wav"
	}
}

func openNodeAudio(ctx context.Context, node *GraphNode) (*playbackSource, error) {
	return openPlaybackSource(ctx, node, false)
}

func openPlaybackSource(ctx context.Context, node *GraphNode, repeat bool) (*playbackSource, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if node.BuiltinAudio != "" {
		name := node.BuiltinAudio + ".wav"
		file, err := builtinAudio.Open("audio/" + name)
		if err != nil {
			return nil, fmt.Errorf("failed to open built-in audio: %w", err)
		}
		return &playbackSource{Closer: file, reader: file, name: name, mimeType: "audio/wav"}, nil
	}
	if strings.TrimSpace(node.FilePath) == "" {
		return nil, errors.New("PlayAudio requires filePath or builtinAudio")
	}
	file, err := os.Open(node.FilePath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("audio file not found: %s", node.FilePath)
		}
		return nil, fmt.Errorf("failed to open audio file: %w", err)
	}
	src := &playbackSource{Closer: file, reader: file, name: filepath.Base(node.FilePath), mimeType: playbackMimeType(node.FilePath)}
	if src.mimeType == "audio/mpeg" && !repeat {
		src.reader, err = audio.NewMP3PCM(playbackReader{ctx: ctx, source: file})
		if err != nil {
			_ = file.Close()
			return nil, err
		}
		src.mimeType = "audio/pcm"
	}
	return src, nil
}

type playbackReader struct {
	ctx    context.Context
	source io.Reader
}

func (r playbackReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.source.Read(p)
}

func (src *playbackSource) play(ctx context.Context, m *diago.DialogMedia) (int64, error) {
	if m == nil {
		return 0, errors.New("audio playback requires established media")
	}
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	pb, err := m.PlaybackCreate()
	if err != nil {
		return 0, fmt.Errorf("PlaybackCreate failed: %w", err)
	}

	bytesPlayed, err := pb.Play(playbackReader{ctx: ctx, source: src.reader}, src.mimeType)
	if err != nil {
		return 0, fmt.Errorf("Play failed: %w", err)
	}

	return bytesPlayed, nil
}

func rtpNATForProfile(config SipInstanceConfig) int {
	if config.NATSymmetricRTP {
		return media.RTPNATSymmetricGuarded
	}
	return 0
}

// executeMakeCall은 MakeCall 커맨드를 실행한다
func (ex *Executor) executeMakeCall(ctx context.Context, instanceID string, node *GraphNode) error {
	targetLabel := node.Number
	if strings.TrimSpace(targetLabel) == "" {
		targetLabel = node.TargetURI
	}
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("MakeCall to %s", targetLabel), "info")

	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return fmt.Errorf("failed to get instance: %w", err)
	}
	var recipient sip.Uri
	var inviteOpts diago.InviteOptions
	transport := normalizeTransport(instance.Config.PBXTransport)
	resolvedTargetURI := node.Number
	if instance.registrar == nil {
		if strings.TrimSpace(node.Number) != "" {
			if instance.registrars != nil {
				resolvedTargetURI, err = instance.registrars.number(strings.TrimSpace(node.Number), true)
			} else {
				resolvedTargetURI, err = ex.im.ResolveOutboundNumber(instanceID, node.Number)
			}
			if err != nil {
				return fmt.Errorf("failed to resolve number %q: %w", node.Number, err)
			}
		} else {
			if node.TargetURI == "" {
				return fmt.Errorf("MakeCall requires a number")
			}
			resolvedTargetURI, err = ex.im.ResolveTarget(node.TargetURI)
			if err != nil {
				return fmt.Errorf("failed to resolve target %q: %w", node.TargetURI, err)
			}
		}
		if err := sip.ParseUri(resolvedTargetURI, &recipient); err != nil {
			return fmt.Errorf("invalid target %q: %w", resolvedTargetURI, err)
		}
		transport, err = prepareOutboundRecipient(&recipient, instance.Config)
		if err != nil {
			return err
		}
		resolvedTargetURI = recipient.String()
	}
	if strings.TrimSpace(node.Number) != "" || transport == "tls" || domain.IsWebSocketTransport(transport) {
		sourceDN := instance.Config.DN
		if instance.Config.Kind == "trunk" && instance.Config.ANI != "" {
			sourceDN = instance.Config.ANI
		}
		if instance.registrar == nil {
			sourceDN = getStringField(node.Data, "sourceDn", sourceDN)
		}
		if instance.registrars != nil && strings.TrimSpace(node.Number) != "" {
			inviteOpts, err = buildInviteOptionsForHost(ctx, instance, sourceDN, recipient.Host)
		} else {
			inviteOpts, err = buildOutboundInviteOptionsForDN(ctx, instance, sourceDN)
		}
		if err != nil {
			return fmt.Errorf("failed to build outbound invite options: %w", err)
		}
	}

	// 타임아웃 설정 (기본 30초)
	timeout := 30 * time.Second
	if node.Timeout > 0 {
		timeout = node.Timeout
	}
	dialog, err := ex.newOutboundDialog(ctx, instanceID, instance, node, recipient, transport)
	if err != nil {
		return err
	}
	timeoutCtx, cancel := context.WithTimeout(ctx, timeout)
	written := make(chan struct{})
	sipID := dialog.InviteRequest.CallID().Value()
	if id, ok := ctx.Value(poolCallKey{}).(*string); ok {
		*id = sipID
	}
	ex.im.inviteWrites.Store(sipID, written)
	defer ex.im.completeInviteTrace(sipID)
	inviteCtx, cancelInvite := context.WithCancelCause(timeoutCtx)
	result := ex.sessions.storeOutboundInvite(instanceID, callIDOrDefault(node), dialog, cancelInvite)
	onResponse, ringing := inviteOpts.OnResponse, result.ringing
	inviteOpts.OnResponse = func(res *sip.Response) error {
		if res.StatusCode == sip.StatusRinging && ringing != nil {
			close(ringing)
			ringing = nil
		}
		if onResponse != nil {
			return onResponse(res)
		}
		return nil
	}
	go func() {
		defer cancel()
		result.err = ex.awaitOutboundInviteConnected(inviteCtx, instanceID, node, dialog, inviteOpts)
		close(result.done)
	}()
	select {
	case <-written:
	case <-result.done:
		select {
		case <-written:
		default:
			return fmt.Errorf("Invite failed: %w", result.err)
		}
	case <-timeoutCtx.Done():
		select {
		case <-written:
		default:
			return timeoutCtx.Err()
		}
	}

	successMessage := "MakeCall succeeded (INVITE sent)"
	if instance.registrar != nil {
		successMessage = fmt.Sprintf("INVITE sent to registered handset %s", node.Number)
	} else if strings.TrimSpace(node.Number) != "" {
		successMessage = fmt.Sprintf("MakeCall succeeded (INVITE sent: number %s -> %s)", node.Number, resolvedTargetURI)
	} else if node.TargetURI != resolvedTargetURI {
		successMessage = fmt.Sprintf("MakeCall succeeded (INVITE sent: %s)", resolvedTargetURI)
	}
	ex.emitNodeActionLog(node, instanceID, successMessage, "info")
	return nil
}

func (ex *Executor) newOutboundDialog(ctx context.Context, instanceID string, instance *ManagedInstance, node *GraphNode, recipient sip.Uri, transport string) (*diago.DialogClientSession, error) {
	timerOpts, timerEnabled, err := instance.callTimer(ctx, node.Data, "uac")
	if err != nil {
		return nil, err
	}
	var to *sip.ToHeader
	var registeredID sip.CallIDHeader
	if instance.registrar != nil {
		registeredID = sip.CallIDHeader(uuid.NewString())
		recipient, to, err = instance.registrar.outbound(node.Number, registeredID.Value())
		if err != nil {
			return nil, err
		}
	}
	dialog, err := instance.UA.NewDialog(recipient, diago.NewDialogOptions{Transport: transport})
	if err != nil {
		return nil, fmt.Errorf("failed to create outbound dialog: %w", err)
	}
	if to != nil {
		dialog.InviteRequest.AppendHeader(&registeredID)
		dialog.InviteRequest.AppendHeader(to)
	}
	if timerEnabled {
		dialog.EnableSessionTimer(instance.serveCtx, timerOpts)
	}
	sipID := dialog.InviteRequest.CallID()
	if sipID == nil {
		generated := sip.CallIDHeader(uuid.NewString())
		sipID = &generated
		dialog.InviteRequest.AppendHeader(sipID)
	}
	if ports.LinkMarkers(ctx) {
		dialog.InviteRequest.AppendHeader(sip.NewHeader(correlationHeader, sipID.Value()))
	}
	instance.trackSIPInfoDialog(dialog)
	dialog.OnReInviteAck(ex.remoteReInviteAckHandler(instanceID, node, dialog))
	return dialog, nil
}

func (ex *Executor) executeCancel(ctx context.Context, instanceID string, node *GraphNode) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	callID := callIDOrDefault(node)
	result := ex.sessions.outboundInvite(instanceID, callID)
	if result == nil {
		return fmt.Errorf("Cancel: no outgoing INVITE for call %s", callID)
	}
	timeout := node.Timeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	wait, stop := context.WithTimeout(ctx, timeout)
	defer stop()
	request := &sipgo.InviteCancel{Context: wait, Headers: commandSIPHeaders(node)}
	result.cancel(request)
	select {
	case <-result.done:
	case <-wait.Done():
		return fmt.Errorf("wait for SIP CANCEL: %w", wait.Err())
	}
	if err := wait.Err(); err != nil {
		return err
	}
	if result.err == nil {
		return fmt.Errorf("Cancel: INVITE for call %s was already answered", callID)
	}
	if !errors.Is(result.err, request) {
		return fmt.Errorf("Cancel failed: %w", result.err)
	}
	ex.engine.emitActionLog(node.ID, instanceID, "Cancel succeeded (CANCEL 200, INVITE 487, ACK)", "info",
		WithCallID(callID), WithSIPMessage("received", "CANCEL", sip.StatusOK, result.sipID, "", ""))
	return nil
}

func (ex *Executor) failOutboundInviteSetup(instanceID string, node *GraphNode, dialog answerReferDialog, err error) {
	ss := ex.sessions
	key := sessionKey(instanceID, callIDOrDefault(node))
	_, canceled := errors.AsType[*sipgo.InviteCancel](err)
	ss.mu.Lock()
	if ss.dialogs[key] == dialog {
		ss.deleteDialogLocked(key)
		if canceled {
			delete(ss.outbound, key)
		}
	}
	ss.mu.Unlock()
	_ = dialog.Close()
	if canceled {
		return
	}
	next := node.SuccessNext
	if next != nil && next.Event == string(domain.SIPEventAlerted) {
		next = next.SuccessNext
	}
	if next != nil && next.Event == string(domain.SIPEventDisconnected) && callIDOrDefault(next) == callIDOrDefault(node) && matchesInviteRejection(err, next.ResponseCode) {
		return
	}
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("MakeCall setup failed: %v", err), "error")
}

func matchesInviteRejection(err error, code int) bool {
	rejection, ok := errors.AsType[*sipgo.ErrDialogResponse](err)
	return ok && rejection.Res.StatusCode == code
}

func (ex *Executor) awaitOutboundInviteConnected(ctx context.Context, instanceID string, node *GraphNode, dialog answerReferDialog, inviteOpts diago.InviteOptions) error {
	opts := diago.InviteClientOptions{
		Headers:    commandSIPHeaders(node, inviteOpts.Headers...),
		Username:   inviteOpts.Username,
		Password:   inviteOpts.Password,
		OnResponse: inviteOpts.OnResponse,
	}
	if ports.PhoneLines(ctx) == nil && ports.SoakFromContext(ctx) == nil && ctx.Value(dispatchKey{}) == nil {
		opts.OnRefer = ex.answerReferHandler(instanceID, callIDOrDefault(node), node)
	}
	if ports.PRACKChecks(ctx) {
		opts.PRACK = true
		opts.BeforePRACK = func(req *sip.Request) func() {
			return ex.im.prackSends.begin(instanceID, req)
		}
	}
	instance, lookupErr := ex.im.GetInstance(instanceID)
	if lookupErr == nil {
		opts.RTPNAT = rtpNATForProfile(instance.Config)
		if instance.Config.SRTP {
			opts.OnResponse = requireSecureInviteAnswer(opts.OnResponse)
		}
	}
	var m *diago.DialogMedia
	var err error
	webRTC := lookupErr == nil && instance.Config.WSWebRTC
	if webRTC {
		config, configErr := handsetWebRTCConfig()
		err = configErr
		if err == nil {
			client := dialog.(*diago.DialogClientSession)
			_, err = client.InviteWebrtc(ctx, diago.InviteWebrtcOptions{Headers: opts.Headers, OnResponse: opts.OnResponse, WebrtcConfig: config})
		}
	} else if ports.EarlyMediaChecks(ctx) {
		m, err = ex.inviteObservingEarlyMedia(ctx, instanceID, dialog, opts)
	} else {
		m, err = dialog.Invite(ctx, opts)
	}
	if err == nil {
		ex.engine.emitDialogSelected(instanceID, dialog.DialogSIP())
		if !webRTC {
			ex.sessions.setDialogMedia(instanceID, callIDOrDefault(node), dialog, m)
			if lookupErr == nil && m != nil {
				instance.bindSIPInfoMedia(dialog, m)
			}
			err = dialog.Ack(ctx)
		}
	}
	if err != nil {
		ex.failOutboundInviteSetup(instanceID, node, dialog, err)
		return err
	}
	ex.watchNegotiatedAudio(instanceID, node, dialog)
	ex.sessions.EmitSIPEvent(instanceID, eventhandler.SIPEventConnected, callIDOrDefault(node))
	return nil
}

func (ex *Executor) watchRTPTraffic(instanceID string, dialog diago.DialogSession, node *GraphNode) {
	if ex.liveRTPStop == nil {
		return
	}
	source, ok := dialog.(interface {
		RTPActivity() (sent, received uint64, active, enabled, ok bool)
	})
	if !ok {
		return
	}
	callID := dialogSIPCallID(dialog)
	if callID == "" {
		return
	}

	e := ex.engine
	e.mu.Lock()
	pool := e.instanceLogs[instanceID].route.pool
	if e.executor != ex || (pool && node.Data["recordAudio"] != true) {
		e.mu.Unlock()
		return
	}
	instanceLabel := e.instanceLogs[instanceID].label
	if pool {
		instanceLabel = getStringField(node.Data, "sourceDn", instanceLabel)
	}
	phone := e.phones[instanceID] != nil
	ex.liveRTPWG.Add(1)
	e.mu.Unlock()

	warnRTP := node.Data["warnRtp"] != false
	var recording *callRecording
	var recordingState string
	m := ex.sessions.dialogMedia(instanceID, callIDOrDefault(node))
	var diagnostics func() map[string]any
	var mediaClosed chan struct{}
	if m != nil {
		diagnostics = m.WatchRTPDiagnostics()
		if phone {
			mediaClosed = make(chan struct{})
			m.OnClose(func() error {
				close(mediaClosed)
				return nil
			})
		}
	}
	var lastSent, lastReceived uint64
	var active, enabled, monitored bool
	sample := func(final bool) bool {
		sent, received, reading, canReceive, ok := source.RTPActivity()
		if !ok {
			if !final {
				return false
			}
			sent, received = lastSent, lastReceived
		}
		if !final {
			enabled, active = canReceive, reading
		}
		active = active || received > lastReceived
		lastSent, lastReceived = sent, received
		data := map[string]any{
			"instanceId": instanceID, "sipCallId": callID, "timestamp": time.Now().UnixMilli(),
			"sent": sent, "received": received, "rxActive": active, "rxEnabled": enabled, "warnRtp": warnRTP, "final": final,
		}
		if diagnostics != nil {
			if media := diagnostics(); media != nil {
				monitored = monitored || active
				media["monitored"] = monitored
				data["media"] = media
				data["instanceLabel"] = instanceLabel
			}
		}
		if recording != nil && final {
			path, err := recording.finish()
			switch {
			case err != nil:
				recordingState = "failed"
			case path == "":
				recordingState = "empty"
			default:
				recordingState = "ready"
				data["recordingPath"] = path
				data["recordingStartedAt"] = recording.pcm.started.UnixMilli()
				data["instanceLabel"] = instanceLabel
			}
		}
		if recordingState != "" {
			data["recording"] = recordingState
		}
		e.emitter.Emit(ports.EventRTPTraffic, data)
		return true
	}
	if node.Data["recordAudio"] == true {
		recordingState = "failed"
		if m != nil {
			if rec, err := startCallRecording(m); err == nil {
				recording, recordingState = rec, "active"
			}
		}
	}
	if !sample(false) {
		if recording != nil {
			_, _ = recording.finish()
		}
		ex.liveRTPWG.Done()
		return
	}
	done := dialog.Context().Done()
	go func() {
		defer ex.liveRTPWG.Done()
		defer sample(true)
		ticker := time.NewTicker(500 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ex.liveRTPStop:
				return
			case <-mediaClosed:
				return
			case <-done:
				return
			case <-ticker.C:
				sample(false)
			}
		}
	}()
}

func (ex *Executor) watchNegotiatedAudio(instanceID string, node *GraphNode, dialog diago.DialogSession) {
	ex.watchRTPTraffic(instanceID, dialog, node)
	source, ok := dialog.(interface {
		WatchNegotiatedAudio(func(*sip.Response, media.Codec)) (media.Codec, bool)
	})
	if !ok || ex.engine.emitter == nil {
		return
	}
	nodeID, callID := node.ID, callIDOrDefault(node)
	logAudio := func(answer *sip.Response, codec media.Codec) {
		id := answer.CallID()
		if id == nil || id.Value() == "" {
			return
		}
		name := strings.ToUpper(codec.Name)
		tx, rx := int(codec.PayloadType), int(codec.PayloadTypeRecv())
		message := fmt.Sprintf("Audio codec: %s/%d · TX PT %d · RX PT %d", name, codec.SampleRate, tx, rx)
		ex.engine.emitActionLog(nodeID, instanceID, message, "info", WithCallID(callID), func(data *ActionLogEvent) {
			data.negotiatedAudio = map[string]any{
				"callId": id.Value(), "codec": name, "clockRate": int(codec.SampleRate),
				"txPayload": tx, "rxPayload": rx,
			}
			if cseq := answer.CSeq(); cseq != nil && cseq.MethodName == sip.INVITE {
				data.negotiatedAudio["cseq"] = cseq.SeqNo
			}
			if via := answer.Via(); via != nil {
				data.negotiatedAudio["branch"] = via.Params.GetOr("branch", "")
			}
			if to := answer.To(); to != nil {
				data.negotiatedAudio["toTag"] = to.Params.GetOr("tag", "")
			}
		})
	}
	if codec, ok := source.WatchNegotiatedAudio(logAudio); ok {
		logAudio(dialog.DialogSIP().InviteResponse, codec)
	}
}

func (ex *Executor) executeAnswer(ctx context.Context, instanceID string, node *GraphNode) error {
	// 액션 로그 발행
	ex.emitNodeActionLog(node, instanceID, "Answer incoming call", "info")

	// Incoming server session 조회
	callID := callIDOrDefault(node)
	dialog, exists := ex.sessions.GetDialog(instanceID, callID)
	if !exists {
		return fmt.Errorf("no incoming dialog to answer for instance %s (callID: %s)", instanceID, callID)
	}

	serverSession, ok := dialog.(*diago.DialogServerSession)
	if !ok {
		return fmt.Errorf("dialog for callID %s is %T, not DialogServerSession", callID, dialog)
	}
	remote := node.AnswerTrigger != "" && node.AnswerTrigger != "immediate"
	waited := false
	if remote {
		answerCtx, cancel := context.WithCancel(ctx)
		stop := context.AfterFunc(serverSession.Context(), cancel)
		defer cancel()
		defer stop()
		ctx = answerCtx
		var err error
		if waited, err = ex.waitForRemoteAnswer(ctx, instanceID, node, serverSession); err != nil {
			ex.emitNodeActionLog(node, instanceID, err.Error(), "error")
			return err
		}
	}
	if instance, err := ex.im.GetInstance(instanceID); err == nil {
		defer instance.disarmRemoteAnswer(serverSession)
	}

	serverSession.OnReInviteAck(ex.remoteReInviteAckHandler(instanceID, node, serverSession))
	instance, lookupErr := ex.im.GetInstance(instanceID)
	opts := diago.AnswerOptions{Headers: commandSIPHeaders(node)}
	_, managed := ctx.Value(managedIncomingKey{}).(incomingCall)
	if ports.PhoneLines(ctx) == nil && !managed {
		opts.OnRefer = ex.answerReferHandler(instanceID, callID, node)
	}
	if lookupErr == nil {
		opts.RTPNAT = rtpNATForProfile(instance.Config)
	}

	if err := waitForAnswerResponseDelay(ctx); err != nil {
		if remote && serverSession.Context().Err() != nil {
			return fmt.Errorf("Remote answer cancelled: %w", serverSession.Context().Err())
		}
		return err
	}
	if remote && serverSession.Context().Err() != nil {
		return fmt.Errorf("Remote answer cancelled: %w", serverSession.Context().Err())
	}

	hasRemoteOffer := serverSession.InviteRequest != nil && len(serverSession.InviteRequest.Body()) > 0
	var m *diago.DialogMedia
	var err error
	if managed {
		stop := abortPhoneResponse(ctx, serverSession, 30*time.Second)
		defer stop()
	} else if lookupErr == nil && instance.registrar != nil {
		stop := context.AfterFunc(ctx, func() { serverSession.Abort(context.Cause(ctx)) })
		defer stop()
	}
	if lookupErr == nil && instance.Config.WSWebRTC {
		config, configErr := handsetWebRTCConfig()
		if configErr != nil {
			return configErr
		}
		_, err = serverSession.AnswerWebrtc(diago.AnswerWebrtcOptions{WebrtcConfig: config, Codecs: []media.Codec{media.CodecAudioUlaw}})
	} else if early := ex.sessions.dialogMedia(instanceID, callID); early != nil && hasRemoteOffer {
		m, err = early, serverSession.AnswerEarlyMedia(early, opts)
	} else {
		m, err = executeInboundAnswer(dialogServerSessionAnswerExecutor{session: serverSession}, hasRemoteOffer, opts)
	}
	if err != nil {
		// 코덱 협상 실패 감지 (에러 메시지에 "codec" 또는 "media" 관련 문자열 포함 여부)
		errMsg := err.Error()
		if strings.Contains(strings.ToLower(errMsg), "codec") ||
			strings.Contains(strings.ToLower(errMsg), "media") ||
			strings.Contains(strings.ToLower(errMsg), "negotiat") {
			// 인스턴스 코덱 정보 조회 (디버깅용)
			if lookupErr == nil {
				ex.emitNodeActionLog(node, instanceID,
					fmt.Sprintf("Instance codecs: %v", instance.Config.Codecs), "debug")
			}
			ex.emitNodeActionLog(node, instanceID,
				fmt.Sprintf("Codec negotiation failed (488 Not Acceptable): %v", err), "error")
			return fmt.Errorf("codec negotiation failed (488 Not Acceptable): %w", err)
		}
		return fmt.Errorf("Answer failed: %w", err)
	}

	if m != nil {
		if lookupErr == nil {
			instance.bindSIPInfoMedia(serverSession, m)
		}
		ex.sessions.setDialogMedia(instanceID, callID, serverSession, m)
	}
	if waited {
		if started, ok := ex.ringingStarted.Load(serverSession); ok {
			ex.emitNodeActionLog(node, instanceID,
				fmt.Sprintf("Remote answer: answered %d ms after 180 Ringing", time.Since(started.(time.Time)).Milliseconds()), "info")
		}
	}

	// 성공 로그 (SIP 메시지 상세 정보 포함)
	ex.watchNegotiatedAudio(instanceID, node, serverSession)
	ex.engine.emitSIPEvent(instanceID, eventhandler.SIPEventConnected, callID)
	ex.emitNodeActionLog(
		node,
		instanceID,
		"Answer succeeded",
		"info",
		WithInboundResponseSIPMessage(serverSession, sip.StatusOK, sipResponseReasonPhrase(sip.StatusOK)),
	)
	return nil
}

func (ex *Executor) remoteReInviteAckHandler(instanceID string, node *GraphNode, dialog diago.DialogSession) func(*sip.Response) {
	callID := callIDOrDefault(node)
	return func(answer *sip.Response) {
		_, mode := sipTraceAudioSDP(&answer.MessageData, true)
		var event eventhandler.SIPEventType
		var message string
		switch mode {
		case "recvonly", "inactive":
			event, message = eventhandler.SIPEventHeld, "Call Held by remote party"
		case "sendrecv":
			event, message = eventhandler.SIPEventRetrieved, "Call Retrieved by remote party"
		default:
			return
		}
		if active, ok := ex.sessions.GetDialog(instanceID, callID); !ok || active != dialog {
			return
		}
		ex.emitNodeActionLog(node, instanceID, message, "info",
			WithSIPMessage("received", "INVITE", 200, "", "", "", mode))
		ex.sessions.emitSIPEventBySIPCallID(dialogSIPCallID(dialog), instanceID, event, callID, 0)
	}
}

func (ex *Executor) executeRinging(ctx context.Context, instanceID string, node *GraphNode) error {
	callID := callIDOrDefault(node)
	dialog, exists := ex.sessions.GetDialog(instanceID, callID)
	if !exists {
		return fmt.Errorf("no incoming dialog to ring for instance %s (callID: %s)", instanceID, callID)
	}

	serverSession, ok := dialog.(*diago.DialogServerSession)
	if !ok {
		return fmt.Errorf("Ringing requires an incoming dialog for callID %s, got %T", callID, dialog)
	}
	if dialogCtx := serverSession.Context(); dialogCtx == nil || dialogCtx.Err() != nil {
		return fmt.Errorf("incoming dialog already ended for callID %s", callID)
	}
	if dialogSIP := serverSession.DialogSIP(); dialogSIP != nil && dialogSIP.LoadState() >= sip.DialogStateConfirmed {
		return fmt.Errorf("Ringing requires a pending incoming dialog for callID %s; use Answer or PlayAudio for established dialogs", callID)
	}
	reliable := ports.PRACKChecks(ctx) &&
		(diago.Has100rel(serverSession.InviteRequest, "Supported") || diago.Has100rel(serverSession.InviteRequest, "Require"))

	if node.BuiltinAudio == "" && strings.TrimSpace(node.FilePath) == "" {
		ex.emitNodeActionLog(node, instanceID, "Ringing with 180 Ringing", "info")
		ex.markSignalStart(node)
		var err error
		if reliable {
			err = serverSession.RingingReliable(ctx, commandSIPHeaders(node)...)
		} else {
			err = serverSession.Respond(sip.StatusRinging, "Ringing", nil, commandSIPHeaders(node)...)
		}
		if err != nil {
			return fmt.Errorf("Ringing failed: %w", err)
		}
		ex.trackRingingStarted(instanceID, serverSession)

		ex.emitNodeActionLog(
			node,
			instanceID,
			"Ringing succeeded (180 Ringing)",
			"info",
			WithInboundResponseSIPMessage(serverSession, sip.StatusRinging, sipResponseReasonPhrase(sip.StatusRinging)),
		)
		return nil
	}

	source, err := openNodeAudio(ctx, node)
	if err != nil {
		ex.emitNodeActionLog(node, instanceID, err.Error(), "error")
		return err
	}
	defer source.Close()

	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return fmt.Errorf("Ringing failed to get instance %s: %w", instanceID, err)
	}

	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Ringing with early media: %s", source.name), "info")

	progress := diago.ProgressMediaOptions{
		Codecs:  stringToCodecs(instance.Config.Codecs),
		RTPNAT:  rtpNATForProfile(instance.Config),
		Headers: commandSIPHeaders(node),
	}
	var m *diago.DialogMedia
	if reliable {
		m, err = serverSession.ProgressMediaReliable(ctx, progress)
	} else {
		m, err = serverSession.ProgressMedia(progress)
	}
	if err != nil {
		if m != nil {
			_ = m.Close()
		}
		return fmt.Errorf("Ringing failed to send 183 Session Progress: %w", err)
	}
	ex.sessions.setDialogMedia(instanceID, callID, serverSession, m)
	ex.trackRingingStarted(instanceID, serverSession)

	bytesPlayed, err := source.play(ctx, m)
	if err != nil {
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Early media playback failed: %v", err), "error")
		return fmt.Errorf("Ringing early media failed: %w", err)
	}

	ex.emitNodeActionLog(
		node,
		instanceID,
		fmt.Sprintf("Ringing succeeded (183 Session Progress + SDP, %d bytes played)", bytesPlayed),
		"info",
		WithInboundResponseSIPMessage(serverSession, sip.StatusSessionInProgress, sipResponseReasonPhrase(sip.StatusSessionInProgress), "early-media"),
	)
	return nil
}

func (ex *Executor) executeReject(ctx context.Context, instanceID string, node *GraphNode) error {
	responseCode := node.ResponseCode
	if !isSupportedRejectCode(responseCode) {
		if responseCode >= 200 && responseCode < 300 {
			return fmt.Errorf("Reject does not support 2xx responseCode %d; use Answer", responseCode)
		}
		return fmt.Errorf("Reject requires a failure responseCode (400-699)")
	}

	callID := callIDOrDefault(node)
	dialog, exists := ex.sessions.GetDialog(instanceID, callID)
	if !exists {
		return fmt.Errorf("no incoming dialog to reject for instance %s (callID: %s)", instanceID, callID)
	}

	serverSession, ok := dialog.(*diago.DialogServerSession)
	if !ok {
		return fmt.Errorf("Reject requires an incoming dialog for callID %s, got %T", callID, dialog)
	}
	if dialogCtx := serverSession.Context(); dialogCtx == nil || dialogCtx.Err() != nil {
		return fmt.Errorf("incoming dialog already ended for callID %s", callID)
	}
	if dialogSIP := serverSession.DialogSIP(); dialogSIP != nil && dialogSIP.LoadState() >= sip.DialogStateConfirmed {
		return fmt.Errorf("Reject requires a pending incoming dialog for callID %s; use Release for established dialogs", callID)
	}

	reasonPhrase := sipResponseReasonPhrase(responseCode)
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Reject with %d %s", responseCode, reasonPhrase), "info")

	ex.markSignalStart(node)
	if err := serverSession.Respond(responseCode, reasonPhrase, nil, commandSIPHeaders(node)...); err != nil {
		return fmt.Errorf("Reject failed: %w", err)
	}
	ex.sessions.DeleteDialog(instanceID, callID)

	ex.emitNodeActionLog(
		node,
		instanceID,
		fmt.Sprintf("Reject succeeded (%d %s)", responseCode, reasonPhrase),
		"info",
		WithSIPMessage("sent", "INVITE", responseCode, "", "", ""),
	)
	return nil
}

func waitForAnswerResponseDelay(ctx context.Context) error {
	timer := time.NewTimer(answerResponseDelay)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func referToURIString(referDialog answerReferDialog) string {
	dialogSIP := referDialog.DialogSIP()
	if dialogSIP == nil || dialogSIP.InviteRequest == nil {
		return "<unknown>"
	}
	return dialogSIP.InviteRequest.Recipient.String()
}

func referHasReplaces(referDialog answerReferDialog) bool {
	dialogSIP := referDialog.DialogSIP()
	if dialogSIP == nil || dialogSIP.InviteRequest == nil {
		return false
	}
	_, present, err := diago.InviteReplaces(dialogSIP.InviteRequest)
	return present && err == nil
}

func (ex *Executor) answerReferHandler(instanceID, callID string, node *GraphNode) diago.OnReferDialogFunc {
	return func(referDialog *diago.DialogClientSession) error {
		instance, err := ex.im.GetInstance(instanceID)
		if err != nil {
			return err
		}
		instance.trackSIPInfoDialog(referDialog)
		return ex.handleAnswerRefer(instance, instanceID, callID, node, referDialog)
	}
}

func (ex *Executor) handleAnswerRefer(instance *ManagedInstance, instanceID, callID string, node *GraphNode, referDialog answerReferDialog) error {
	referToURIStr := referToURIString(referDialog)
	hasReplaces := referHasReplaces(referDialog)
	receivedMessage := fmt.Sprintf("REFER received: Refer-To=%s", referToURIStr)
	if hasReplaces {
		receivedMessage = fmt.Sprintf("REFER received with Replaces: Refer-To=%s", referToURIStr)
	}

	ex.emitNodeActionLog(node, instanceID,
		receivedMessage, "info",
		WithSIPMessage("received", "REFER", 202, "", "", referToURIStr))

	inviteCtx, cancel := context.WithTimeout(referDialog.Context(), 30*time.Second)
	defer cancel()
	opts := diago.InviteClientOptions{OnRefer: ex.answerReferHandler(instanceID, callID, node)}
	if instance != nil {
		opts.RTPNAT = rtpNATForProfile(instance.Config)
		if instance.serveCtx != nil {
			stop := context.AfterFunc(instance.serveCtx, cancel)
			defer stop()
			if client, ok := referDialog.(*diago.DialogClientSession); ok {
				if timerOpts, enabled := instance.terminalTimer("uac"); enabled {
					client.EnableSessionTimer(instance.serveCtx, timerOpts)
				}
			}
		}
		request := referDialog.DialogSIP().InviteRequest
		if request != nil {
			transport, err := prepareOutboundRecipient(&request.Recipient, instance.Config)
			if err != nil {
				return err
			}
			if (transport == "tls" || domain.IsWebSocketTransport(transport)) && !strings.EqualFold(request.Transport(), transport) {
				return fmt.Errorf("%s required for referred dialog", strings.ToUpper(transport))
			}
		}
		if request != nil && inviteCorrelationToken(request) != "" && (strings.TrimSpace(instance.Config.DN) != "" || instance.Config.Kind == "trunk") {
			sourceDN := instance.Config.DN
			if instance.Config.Kind == "trunk" && instance.Config.ANI != "" && len(domain.PlaceholderNames(instance.Config.ANI)) == 0 {
				sourceDN = instance.Config.ANI
			}
			sourceDN = getStringField(node.Data, "sourceDn", sourceDN)
			outbound, err := buildOutboundInviteOptionsForDN(inviteCtx, instance, sourceDN)
			if err != nil {
				return err
			}
			opts.Headers, opts.Username, opts.Password = outbound.Headers, outbound.Username, outbound.Password
		}
		if instance.Config.SRTP {
			opts.OnResponse = requireSecureInviteAnswer(nil)
		}
	}
	m, err := referDialog.Invite(inviteCtx, opts)
	if err != nil {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("TransferEvent: Invite to Refer-To failed: %v", err), "error")
		return fmt.Errorf("TransferEvent: referDialog Invite failed: %w", err)
	}
	ex.engine.emitDialogSelected(instanceID, referDialog.DialogSIP())
	if err := referDialog.Ack(inviteCtx); err != nil {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("TransferEvent: Ack failed: %v", err), "error")
		return fmt.Errorf("TransferEvent: referDialog Ack failed: %w", err)
	}

	if instance != nil && m != nil {
		instance.bindSIPInfoMedia(referDialog, m)
	}
	ex.watchNegotiatedAudio(instanceID, node, referDialog)
	ex.sessions.storeTransferredDialog(instanceID, callID, referDialog, m)

	successMessage := fmt.Sprintf("TransferEvent: session replaced with new dialog (Refer-To: %s)", referToURIStr)
	if hasReplaces {
		successMessage = fmt.Sprintf("TransferEvent: session replaced with Replaces dialog (Refer-To: %s)", referToURIStr)
	}
	ex.emitNodeActionLog(node, instanceID,
		successMessage, "info")
	return nil
}

// executeRelease는 Release 커맨드를 실행한다
func (ex *Executor) executeRelease(ctx context.Context, instanceID string, node *GraphNode) error {
	// 액션 로그 발행
	ex.emitNodeActionLog(node, instanceID, "Release call", "info")

	// Dialog 조회
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		// 이미 종료된 경우 경고 후 성공 처리
		ex.emitNodeActionLog(node, instanceID, "No active dialog to release (already terminated)", "warn")
		return nil
	}

	// 5초 타임아웃으로 Hangup
	hangupCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	if raw := dialog.DialogSIP(); raw != nil && raw.LoadState() == sip.DialogStateEnded {
		if inst, err := ex.im.GetInstance(instanceID); err == nil {
			if err := inst.awaitPeerBYE(hangupCtx, raw); err != nil {
				return fmt.Errorf("complete peer SIP BYE: %w", err)
			}
		}
		ex.sessions.deleteDialogIfCurrent(instanceID, callIDOrDefault(node), dialog)
		ex.emitNodeActionLog(node, instanceID, "Call already ended", "info")
		return nil
	}

	releaseMethod := "BYE"
	releaseResponseCode := sip.StatusOK
	if serverSession, ok := dialog.(*diago.DialogServerSession); ok {
		if dialogSIP := serverSession.DialogSIP(); dialogSIP != nil && dialogSIP.LoadState() < sip.DialogStateConfirmed {
			if len(node.SIPHeaders) != 0 {
				return errors.New("Release headers require a BYE; use Reject for a pending incoming call")
			}
			releaseMethod = "INVITE"
			releaseResponseCode = sip.StatusTemporarilyUnavailable
		}
	}

	var err error
	if len(node.SIPHeaders) == 0 {
		err = dialog.Hangup(hangupCtx)
	} else if sender, ok := dialog.(interface {
		ByeWithHeaders(context.Context, ...sip.Header) error
	}); ok {
		err = sender.ByeWithHeaders(hangupCtx, commandSIPHeaders(node)...)
	} else {
		err = fmt.Errorf("dialog type %T does not support BYE headers", dialog)
	}
	if err != nil {
		if errors.Is(err, sipgo.ErrDialogByeOutcomeUnknown) {
			ex.sessions.deleteDialogIfCurrent(instanceID, callIDOrDefault(node), dialog)
			err = errors.Join(err, dialog.Close())
		}
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Release failed: %v", err), "error")
		return fmt.Errorf("Release failed: %w", err)
	}

	// 성공 로그 (SIP 메시지 상세 정보 포함)
	ex.emitNodeActionLog(node, instanceID, "Release succeeded", "info",
		WithSIPMessage("sent", releaseMethod, releaseResponseCode, "", "", ""))
	ex.sessions.DeleteDialog(instanceID, callIDOrDefault(node))
	return nil
}

// executeEvent는 Event 노드를 실행한다
func (ex *Executor) executeEvent(ctx context.Context, instanceID string, node *GraphNode) error {
	if node.Event == string(eventhandler.SIPEventDisconnected) && node.Data["waitForPeerHangup"] == true {
		ex.emitNodeActionLog(node, instanceID, "Waiting for peer BYE", "info")
		return ex.executeDisconnected(ctx, instanceID, node, 0)
	}
	// 타임아웃 설정 (기본 10초)
	timeout := 10 * time.Second
	if node.Timeout > 0 {
		timeout = node.Timeout
	}
	timeoutCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	// 액션 로그 발행
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Waiting for %s (timeout: %v)", node.Event, timeout), "info")

	switch normalizeSIPEventAlias(node.Event) {
	case string(eventhandler.SIPEventIncoming):
		return ex.executeIncoming(timeoutCtx, instanceID, node, timeout)
	case string(eventhandler.SIPEventDisconnected):
		return ex.executeDisconnected(timeoutCtx, instanceID, node, timeout)
	case string(eventhandler.SIPEventAlerted):
		return ex.executeAlerted(timeoutCtx, instanceID, node)
	case string(eventhandler.SIPEventConnected):
		return ex.executeConnected(timeoutCtx, instanceID, node, timeout)
	case string(eventhandler.SIPEventTimeout):
		// Timeout uses its own timer. Reusing timeoutCtx here races ctx.Done()
		// against time.After(timeout) at the same deadline and can fail spuriously.
		return ex.executeTimeout(ctx, instanceID, node, timeout)
	case string(eventhandler.SIPEventDTMFReceived):
		return ex.executeDTMFReceived(timeoutCtx, instanceID, node)
	case string(eventhandler.SIPEventHeld):
		return ex.executeWaitSIPEvent(timeoutCtx, instanceID, node, eventhandler.SIPEventHeld, timeout)
	case string(eventhandler.SIPEventRetrieved):
		return ex.executeWaitSIPEvent(timeoutCtx, instanceID, node, eventhandler.SIPEventRetrieved, timeout)
	case string(eventhandler.SIPEventTransferred):
		return ex.executeTransferred(timeoutCtx, instanceID, node, timeout)
	case string(eventhandler.SIPEventReInviteReceived):
		return ex.executeReInviteReceived(timeoutCtx, instanceID, node, timeout)
	default:
		return fmt.Errorf("event type %s is not supported", node.Event)
	}
}

func (ex *Executor) executeReInviteReceived(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
	callID := callIDOrDefault(node)
	dialog, exists := ex.sessions.GetDialog(instanceID, callID)
	if !exists || dialog.DialogSIP().LoadState() < sip.DialogStateConfirmed {
		return fmt.Errorf("ReInviteReceived requires a connected call (callID: %s)", callID)
	}
	acks, ok := dialog.(interface {
		TakeReInviteAck() (bool, <-chan struct{})
	})
	if !ok {
		return fmt.Errorf("ReInviteReceived is not supported by dialog %T", dialog)
	}
	for {
		if err := ctx.Err(); err != nil {
			if errors.Is(err, context.DeadlineExceeded) {
				return fmt.Errorf("ReInviteReceived event timeout after %v: %w", timeout, err)
			}
			return err
		}
		received, ready := acks.TakeReInviteAck()
		if received {
			if current, _ := ex.sessions.GetDialog(instanceID, callID); current != dialog {
				return fmt.Errorf("dialog replaced during ReInviteReceived (callID: %s)", callID)
			}
			ex.emitNodeActionLog(node, instanceID, "ReInviteReceived: remote re-INVITE confirmed by ACK", "info")
			return nil
		}
		if dialog.Context().Err() != nil {
			return fmt.Errorf("dialog ended during ReInviteReceived (callID: %s)", callID)
		}
		select {
		case <-ready:
		case <-ctx.Done():
		case <-dialog.Context().Done():
		}
	}
}

func (ex *Executor) executeTransferred(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
	callID := callIDOrDefault(node)
	ready, err := ex.sessions.transferSignal(instanceID, callID)
	if err != nil {
		return err
	}
	select {
	case <-ready:
		ex.emitNodeActionLog(node, instanceID, "Transferred event received", "info")
		return nil
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return fmt.Errorf("Transferred event timeout after %v: %w", timeout, ctx.Err())
		}
		return ctx.Err()
	}
}

// executeIncoming은 Incoming 이벤트를 대기한다
func (ex *Executor) executeIncoming(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
	// 인스턴스 조회
	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return fmt.Errorf("failed to get instance: %w", err)
	}
	timerOpts, timerEnabled, err := instance.callTimer(ctx, node.Data, "uas")
	if err != nil {
		return err
	}

	accept := func(inDialog *diago.DialogServerSession) (bool, error) {
		if timerEnabled {
			accepted, err := inDialog.EnableSessionTimer(instance.serveCtx, timerOpts)
			if err != nil {
				return false, fmt.Errorf("respond to incoming session timer proposal: %w", err)
			}
			if !accepted {
				return false, nil
			}
		}
		callID := callIDOrDefault(node)
		ex.sessions.StoreDialog(instanceID, callID, inDialog)
		ex.emitNodeActionLog(
			node,
			instanceID,
			fmt.Sprintf("Incoming event received from %s (callID: %s)", inDialog.FromUser(), callID),
			"info",
			WithInboundInviteSIPMessage(inDialog),
		)
		return true, nil
	}
	if incoming, managed := ctx.Value(managedIncomingKey{}).(incomingCall); managed {
		accepted, err := accept(incoming.dialog)
		if !accepted && err == nil {
			return errors.New("managed receiver rejected session timer proposal")
		}
		return err
	}
	for {
		select {
		case incoming := <-instance.incomingCh:
			inDialog := incoming.dialog
			fromUser := inDialog.FromUser()
			if reason := ex.unexpectedIncomingReason(node, incoming, fromUser); reason != "" {
				ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Ignoring incoming call from %s: %s", fromUser, reason), "info")
				go func(dialog *diago.DialogServerSession, caller string) {
					dialogCtx := dialog.Context()
					if dialogCtx == nil || dialogCtx.Err() != nil {
						return
					}
					if err := rejectUnexpectedIncomingDialog(dialog); err != nil {
						ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Failed to reject unexpected incoming call from %s: %v", caller, err), "warn")
					}
				}(inDialog, fromUser)
				continue
			}

			if accepted, err := accept(inDialog); accepted || err != nil {
				return err
			}
		case <-ctx.Done():
			// 타임아웃
			return fmt.Errorf("Incoming event timeout after %v: %w", timeout, ctx.Err())
		}
	}
}

func (ex *Executor) unexpectedIncomingReason(node *GraphNode, incoming incomingCall, fromUser string) string {
	if !matchesIncomingNumber(incomingMatchModeForNode(node), node.IncomingNumber, fromUser) {
		return describeIncomingExpectation(incomingMatchModeForNode(node), node.IncomingNumber)
	}
	if node.CalledNumber != "" {
		req := incoming.dialog.InviteRequest
		to := req.To()
		if req.Recipient.User != node.CalledNumber && (to == nil || to.Address.User != node.CalledNumber) {
			return fmt.Sprintf("waiting for a call to %s", node.CalledNumber)
		}
	}
	if node.AfterSignalNodeID != "" {
		started, ok := ex.signalStarted.Load(node.AfterSignalNodeID)
		if !ok || incoming.receivedAt.Before(started.(time.Time).Add(node.MinSignalDelay)) {
			return "call arrived before the linked signal or its minimum delay"
		}
	}
	return ""
}

func (ex *Executor) markSignalStart(node *GraphNode) {
	if node.TrackSignalStart {
		ex.signalStarted.Store(node.ID, time.Now())
	}
}

func rejectUnexpectedIncomingDialog(dialog *diago.DialogServerSession) error {
	if dialog == nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return dialog.Hangup(ctx)
}

func matchesIncomingNumber(matchMode, expected, fromUser string) bool {
	switch normalizeIncomingMatchMode(matchMode, expected) {
	case incomingMatchModeAnyCaller:
		return true
	case incomingMatchModeCallerNumber:
		expected = strings.TrimSpace(expected)
		if expected == "" {
			return false
		}
		return expected == strings.TrimSpace(fromUser)
	default:
		return false
	}
}

func incomingMatchModeForNode(node *GraphNode) string {
	if node == nil {
		return normalizeIncomingMatchMode("", "")
	}
	if node.Data == nil {
		return normalizeIncomingMatchMode("", node.IncomingNumber)
	}
	return normalizeIncomingMatchMode(getStringField(node.Data, "matchMode", ""), node.IncomingNumber)
}

func normalizeIncomingMatchMode(rawMode, incomingNumber string) string {
	switch strings.TrimSpace(rawMode) {
	case incomingMatchModeAnyCaller:
		return incomingMatchModeAnyCaller
	case incomingMatchModeCallerNumber:
		return incomingMatchModeCallerNumber
	case "":
		if strings.TrimSpace(incomingNumber) != "" {
			return incomingMatchModeCallerNumber
		}
		return incomingMatchModeAnyCaller
	default:
		if strings.TrimSpace(incomingNumber) != "" {
			return incomingMatchModeCallerNumber
		}
		return incomingMatchModeAnyCaller
	}
}

func describeIncomingExpectation(matchMode, expected string) string {
	switch normalizeIncomingMatchMode(matchMode, expected) {
	case incomingMatchModeCallerNumber:
		expected = strings.TrimSpace(expected)
		if expected == "" {
			return "waiting for a specific caller"
		}
		return fmt.Sprintf("waiting for caller %s", expected)
	default:
		return "waiting for any caller"
	}
}

// executeDisconnected는 Disconnected 이벤트를 대기한다
func (ex *Executor) executeDisconnected(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
	callID := callIDOrDefault(node)
	if expected := node.ResponseCode; expected != 0 {
		result := ex.sessions.outboundInvite(instanceID, callID)
		if result == nil {
			return fmt.Errorf("expected SIP %d but no outgoing INVITE for call %s", expected, callID)
		}
		err := result.wait(ctx, timeout)
		if err == nil {
			return fmt.Errorf("expected SIP %d but the INVITE was answered", expected)
		}
		if !matchesInviteRejection(err, expected) {
			return fmt.Errorf("expected INVITE rejection SIP %d: %w", expected, err)
		}
		ex.sessions.clearOutboundInvite(instanceID, callID)
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("INVITE rejected as expected (SIP %d)", expected), "info")
		return nil
	}
	dialog, exists := ex.sessions.GetDialog(instanceID, callID)
	if !exists {
		return fmt.Errorf("no active dialog for Disconnected event")
	}

	dialogCtx := dialog.Context()
	if dialogCtx == nil {
		return fmt.Errorf("active dialog for Disconnected event has no context")
	}
	if node.Data["requireCancel"] == true {
		if dialogCtx.Err() == nil {
			select {
			case <-dialogCtx.Done():
			case <-ctx.Done():
				return fmt.Errorf("wait for SIP CANCEL: %w", ctx.Err())
			}
		}
		if cause := context.Cause(dialogCtx); !errors.Is(cause, sip.ErrTransactionCanceled) {
			return fmt.Errorf("primary dialog ended without SIP CANCEL: %w", cause)
		}
		if inst, err := ex.im.GetInstance(instanceID); err == nil && inst.loopback != nil {
			server, ok := dialog.(*diago.DialogServerSession)
			if !ok {
				return fmt.Errorf("CANCEL did not target an inbound INVITE")
			}
			if err := server.WaitCancelACK(ctx); err != nil {
				return fmt.Errorf("wait for ACK to INVITE 487: %w", err)
			}
		}
		ex.sessions.DeleteDialog(instanceID, callID)
		ex.emitNodeActionLog(node, instanceID, "SIP CANCEL received", "info")
		return nil
	}

	complete := func() error {
		if inst, err := ex.im.GetInstance(instanceID); err == nil {
			if err := inst.awaitPeerBYE(ctx, dialog.DialogSIP()); err != nil {
				return fmt.Errorf("complete peer SIP BYE: %w", err)
			}
		}
		ex.emitNodeActionLog(node, instanceID, "Disconnected event received", "info")
		ex.sessions.DeleteDialog(instanceID, callID)
		return nil
	}
	if node.Data["waitForPeerHangup"] == true {
		if dialog.DialogSIP().LoadState() < sip.DialogStateConfirmed {
			return errors.New("waiting for peer BYE requires an answered call")
		}
		if node.Data["measureRtp"] == true && dialogCtx.Err() == nil {
			m := ex.sessions.dialogMedia(instanceID, callID)
			if err := ex.observeRTP(ctx, instanceID, node, dialog, m, nil); err != nil {
				return err
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-dialogCtx.Done():
			if err := ctx.Err(); err != nil {
				return err
			}
			if cause := context.Cause(dialogCtx); !errors.Is(cause, context.Canceled) {
				return fmt.Errorf("dialog ended while waiting for peer BYE: %w", cause)
			}
			return complete()
		}
	}
	if dialogCtx.Err() != nil {
		return complete()
	}

	handler := eventhandler.NewHandler(4)
	handler.SetTimer(timeout)
	handler.SetHandler(eventhandler.SIPEventDisconnected, func(_ context.Context, _ eventhandler.Event, done eventhandler.DoneFn) error {
		done()
		return nil
	})
	defer handler.Close()

	sipCallID, err := ex.sessions.SubscribeSIPEventHandler(instanceID, callID, handler)
	if err != nil {
		return err
	}
	defer ex.sessions.UnsubscribeSIPEventHandler(sipCallID, handler)

	waitCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	resultCh := make(chan error, 1)
	go func() {
		resultCh <- handler.Poll(waitCtx)
	}()

	select {
	case <-dialogCtx.Done():
		return complete()
	case err := <-resultCh:
		if err == nil {
			return complete()
		}
		if errors.Is(err, eventhandler.ErrTimeout) || errors.Is(err, context.DeadlineExceeded) {
			return fmt.Errorf("Disconnected event timeout after %v: %w", timeout, err)
		}
		return err
	case <-ctx.Done():
		if !errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return ctx.Err()
		}
		return fmt.Errorf("Disconnected event timeout after %v: %w", timeout, ctx.Err())
	}
}

func (ex *Executor) executeAlerted(ctx context.Context, instanceID string, node *GraphNode) error {
	if node.Data["requireRinging"] != true {
		ex.emitNodeActionLog(node, instanceID, "Alerted event (auto-completed in local mode)", "info")
		return nil
	}
	result := ex.sessions.outboundInvite(instanceID, callIDOrDefault(node))
	if result == nil {
		return fmt.Errorf("Alerted: no outgoing INVITE for call %s", callIDOrDefault(node))
	}
	select {
	case <-result.ringing:
	case <-result.done:
		select {
		case <-result.ringing:
		default:
			if result.err != nil {
				return fmt.Errorf("INVITE ended before SIP 180 Ringing: %w", result.err)
			}
			return errors.New("INVITE answered without SIP 180 Ringing")
		}
	case <-ctx.Done():
		return fmt.Errorf("wait for SIP 180 Ringing: %w", ctx.Err())
	}
	ex.emitNodeActionLog(node, instanceID, "Alerted event received (SIP 180 Ringing)", "info")
	return nil
}

func (ex *Executor) executeConnected(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
	if result := ex.sessions.outboundInvite(instanceID, callIDOrDefault(node)); result != nil {
		if err := result.wait(ctx, timeout); err != nil {
			if errors.Is(err, context.DeadlineExceeded) {
				return fmt.Errorf("Connected event timeout after %v: %w", timeout, err)
			}
			return fmt.Errorf("Connected: %w", err)
		}
		ex.emitNodeActionLog(node, instanceID, "Connected event received", "info")
		return nil
	}
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		return fmt.Errorf("no active dialog for Connected event")
	}

	if dialogSIP := dialog.DialogSIP(); dialogSIP != nil && dialogSIP.LoadState() >= sip.DialogStateConfirmed {
		ex.emitNodeActionLog(node, instanceID, "Connected event received (dialog already confirmed)", "info")
		return nil
	}

	return ex.executeWaitSIPEvent(ctx, instanceID, node, eventhandler.SIPEventConnected, timeout)
}

// executeTimeout은 Timeout 이벤트를 처리한다 (단순 딜레이)
func (ex *Executor) executeTimeout(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
	if node.Data["measureRtp"] == true {
		dialog, m := ex.sessions.dialogWithMedia(instanceID, callIDOrDefault(node))
		wait, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		if err := ex.observeRTP(wait, instanceID, node, dialog, m, nil); err != nil {
			return err
		}
		return ctx.Err()
	}
	var ended <-chan struct{}
	if node.Data["measureRtp"] == false {
		if dialog, ok := ex.sessions.GetDialog(instanceID, callIDOrDefault(node)); ok {
			ended = dialog.Context().Done()
		}
	}
	select {
	case <-ended:
		return ctx.Err()
	case <-time.After(timeout):
		// 성공 로그
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Timeout event completed after %v", timeout), "info")
		return nil
	case <-ctx.Done():
		// Context 취소
		return ctx.Err()
	}
}

var errPlaybackElapsed = errors.New("playback interval completed")

func (ex *Executor) executePlayAudio(ctx context.Context, instanceID string, node *GraphNode) error {
	mode, _ := node.Data["playbackMode"].(string)
	repeat := mode == domain.PlaybackLoop || mode == domain.PlaybackUntilBYE
	source, err := openPlaybackSource(ctx, node, repeat)
	if err != nil {
		ex.emitNodeActionLog(node, instanceID, err.Error(), "error")
		return err
	}
	defer source.Close()

	// Dialog 조회
	dialog, m := ex.sessions.dialogWithMedia(instanceID, callIDOrDefault(node))
	if m == nil {
		ex.emitNodeActionLog(node, instanceID,
			"No active dialog for PlayAudio (call must be answered first)", "error")
		return fmt.Errorf("no active dialog for PlayAudio")
	}

	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Playing audio file: %s", source.name), "info")

	playCtx := ctx
	if mode == domain.PlaybackLoop {
		if node.Timeout <= 0 {
			return errors.New("loop playback requires a positive duration")
		}
		var cancel context.CancelFunc
		playCtx, cancel = context.WithTimeoutCause(ctx, node.Timeout, errPlaybackElapsed)
		defer cancel()
	}
	soak := ports.SoakFromContext(ctx)
	var bytesPlayed int64
	play := func(active context.Context) error {
		if repeat {
			reader, ok := source.reader.(io.ReadSeeker)
			if !ok {
				return errors.New("loop playback requires a seekable source")
			}
			pcm, err := audio.NewLoopingPCM(active, reader, source.mimeType)
			if err != nil {
				return err
			}
			source.reader, source.mimeType = pcm, "audio/pcm"
		}
		var playErr error
		if soak != nil && (soak.DelayMS != 0 || soak.JitterMS != 0 || soak.LossPercent != 0) {
			bytesPlayed, playErr = source.playImpaired(active, m, soak)
		} else {
			bytesPlayed, playErr = source.play(active, m)
		}
		if errors.Is(context.Cause(active), errPlaybackElapsed) && errors.Is(playErr, context.DeadlineExceeded) {
			return nil
		}
		return playErr
	}
	measure, specified := node.Data["measureRtp"].(bool)
	if measure || repeat && !specified || node.Data["autoRecoverRtp"] == true {
		err = ex.observeRTP(playCtx, instanceID, node, dialog, m, play)
	} else if repeat {
		active, cancel := context.WithCancel(playCtx)
		defer cancel()
		stop := context.AfterFunc(dialog.Context(), cancel)
		defer stop()
		err = play(active)
	} else {
		err = play(playCtx)
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if repeat && dialog.Context().Err() != nil && (err == nil || errors.Is(err, context.Canceled) || errors.Is(err, net.ErrClosed)) {
		if err := ex.executeDisconnected(ctx, instanceID, node, 0); err != nil {
			return err
		}
		if soak != nil && !errors.Is(context.Cause(playCtx), errPlaybackElapsed) {
			return errors.New("soak call ended before the requested duration")
		}
		return nil
	}
	if err != nil {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("Playback failed: %v", err), "error")
		return err
	}

	// 재생 완료 로그
	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("Playback completed (%d bytes)", bytesPlayed), "info")

	return nil
}

func (ex *Executor) executeSendDTMF(ctx context.Context, instanceID string, node *GraphNode) error {
	digits := strings.ToUpper(node.Digits)
	if digits == "" {
		return errors.New("SendDTMF requires digits")
	}
	for _, digit := range digits {
		if !isValidDTMF(digit) {
			return errors.New("invalid DTMF digit (allowed: 0-9, *, #, A-D)")
		}
	}
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		return errors.New("no active dialog for SendDTMF")
	}
	ex.markSignalStart(node)

	mode := node.DTMFMode
	if mode == "" {
		mode = domain.DTMFRTP
	}
	interval := time.Duration(node.IntervalMs * float64(time.Millisecond))
	m := ex.sessions.dialogMedia(instanceID, callIDOrDefault(node))
	if mode == domain.DTMFInband {
		if err := sendInbandDTMF(ctx, m, digits, interval); err != nil {
			return fmt.Errorf("send in-band DTMF: %w", err)
		}
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Sent %d DTMF digits (%s)", len(digits), mode), "info")
		return nil
	}

	var send func(rune) error
	switch mode {
	case domain.DTMFRTP:
		if m == nil {
			return errors.New("RTP DTMF requires negotiated media")
		}
		writer, err := m.AudioWriterDTMF()
		if err != nil {
			return fmt.Errorf("RTP DTMF: %w", err)
		}
		send = writer.WriteDTMF
	case domain.DTMFSIPInfo:
		timeout := node.Timeout
		if timeout <= 0 {
			timeout = 10 * time.Second
		}
		send = func(digit rune) error {
			requestCtx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			return sendSIPInfoDTMF(requestCtx, dialog, digit)
		}
	default:
		return fmt.Errorf("unsupported DTMF mode %q", mode)
	}

	for i, digit := range digits {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := send(digit); err != nil {
			return fmt.Errorf("send DTMF (%s): %w", mode, err)
		}
		if interval > 0 && i+1 < len(digits) {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(interval):
			}
		}
	}
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Sent %d DTMF digits (%s)", len(digits), mode), "info")
	return nil
}

func (ex *Executor) executeDTMFReceived(ctx context.Context, instanceID string, node *GraphNode) error {
	expected := strings.ToUpper(node.ExpectedDigit)
	if expected != "" && (len(expected) != 1 || !isValidDTMF(rune(expected[0]))) {
		return fmt.Errorf("invalid expected DTMF digit %q", expected)
	}
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		return errors.New("no active dialog for DtmfReceived")
	}
	mode := node.DTMFMode
	if mode == "" {
		mode = domain.DTMFRTP
	}
	var digit rune
	var err error
	m := ex.sessions.dialogMedia(instanceID, callIDOrDefault(node))
	switch mode {
	case domain.DTMFRTP:
		digit, err = receiveRTPEventDTMF(ctx, m, expected)
	case domain.DTMFInband:
		digit, err = receiveInbandDTMF(ctx, dialog, m, expected)
	case domain.DTMFSIPInfo:
		instance, instErr := ex.im.GetInstance(instanceID)
		if instErr != nil {
			return instErr
		}
		digit, err = instance.receiveSIPInfoDTMF(ctx, dialog, expected)
	default:
		return fmt.Errorf("unsupported DTMF mode %q", mode)
	}
	if err != nil {
		return fmt.Errorf("receive DTMF (%s): %w", mode, err)
	}
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Received DTMF: %c (%s)", digit, mode), "info")
	return nil
}

func receiveRTPEventDTMF(ctx context.Context, dialogMedia *diago.DialogMedia, expected string) (rune, error) {
	if dialogMedia == nil {
		return 0, errors.New("RTP DTMF requires negotiated media")
	}
	session := dialogMedia.MediaSession()
	if session == nil {
		return 0, errors.New("RTP DTMF requires negotiated media")
	}
	reader, err := dialogMedia.AudioReaderDTMF()
	if err != nil {
		return 0, err
	}
	defer interruptDTMFRTPRead(ctx, session)()
	var digit rune
	reader.OnDTMF(func(received rune) error {
		if expected == "" || string(received) == expected {
			digit = received
		}
		return nil
	})
	buf := make([]byte, media.RTPBufSize)
	for ctx.Err() == nil {
		if _, err := reader.Read(buf); err != nil {
			if ctx.Err() != nil {
				break
			}
			return 0, err
		}
		if digit != 0 {
			return digit, nil
		}
	}
	return 0, ctx.Err()
}

func interruptDTMFRTPRead(ctx context.Context, session *media.MediaSession) func() {
	interrupted := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		_ = session.StopRTP(1, 0)
		close(interrupted)
	})
	return func() {
		if !stop() {
			<-interrupted
			_ = session.StartRTP(1)
		}
	}
}

// executeHold는 Hold 커맨드를 실행한다 — MediaSession.Mode를 sendonly로 설정하고 Re-INVITE를 전송한다
func (ex *Executor) executeHold(ctx context.Context, instanceID string, node *GraphNode) error {
	// 액션 로그 발행
	ex.emitNodeActionLog(node, instanceID, "Hold: sending Re-INVITE (sendonly)", "info")

	// Dialog 조회
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		return fmt.Errorf("Hold: no active dialog for instance %s", instanceID)
	}

	holder, ok := dialog.(interface{ Hold(context.Context) error })
	if !ok {
		return fmt.Errorf("Hold: dialog type %T does not support Hold", dialog)
	}
	if err := holder.Hold(ctx); err != nil {
		return fmt.Errorf("Hold failed: %w", err)
	}

	// 성공 로그
	ex.emitNodeActionLog(node, instanceID, "Hold succeeded", "info",
		WithSIPMessage("sent", "INVITE", 200, "", "", "", "sendonly"))
	return nil
}

// executeRetrieve는 Retrieve 커맨드를 실행한다 — MediaSession.Mode를 sendrecv로 복원하고 Re-INVITE를 전송한다
func (ex *Executor) executeRetrieve(ctx context.Context, instanceID string, node *GraphNode) error {
	// 액션 로그 발행
	ex.emitNodeActionLog(node, instanceID, "Retrieve: sending Re-INVITE (sendrecv)", "info")

	// Dialog 조회
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		return fmt.Errorf("Retrieve: no active dialog for instance %s", instanceID)
	}

	holder, ok := dialog.(interface{ Unhold(context.Context) error })
	if !ok {
		return fmt.Errorf("Retrieve: dialog type %T does not support Unhold", dialog)
	}
	if err := holder.Unhold(ctx); err != nil {
		return fmt.Errorf("Retrieve failed: %w", err)
	}

	// 성공 로그
	ex.emitNodeActionLog(node, instanceID, "Retrieve succeeded", "info",
		WithSIPMessage("sent", "INVITE", 200, "", "", "", "sendrecv"))
	return nil
}

type checkedTransferDialog interface {
	ReferAndWait(ctx context.Context, target sip.Uri, headers ...sip.Header) error
}

func executeCheckedRefer(ctx context.Context, node *GraphNode, dialog diago.DialogSession, target sip.Uri, replacesExpected bool) error {
	referrer, ok := dialog.(checkedTransferDialog)
	if !ok {
		return fmt.Errorf("dialog type %T does not support checked REFER", dialog)
	}
	_, hasReplaces, err := diago.ReferReplaces(target)
	if err != nil {
		return fmt.Errorf("invalid Refer-To Replaces: %w", err)
	}
	if hasReplaces != replacesExpected {
		return errors.New("Refer-To Replaces does not match transfer type")
	}
	timeout := node.Timeout
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	notifyCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	target.Headers.Add(correlationHeader, uuid.NewString())
	return referrer.ReferAndWait(notifyCtx, target, commandSIPHeaders(node)...)
}

func (ex *Executor) endCheckedTransferLeg(ctx context.Context, instanceID, callID string, dialog diago.DialogSession) error {
	byeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := dialog.Hangup(byeCtx); err != nil {
		return fmt.Errorf("BYE for call %q: %w", callID, err)
	}
	ex.sessions.DeleteDialog(instanceID, callID)
	return nil
}

func (ex *Executor) sendBlindRefer(ctx context.Context, instanceID string, node *GraphNode) (diago.DialogSession, error) {
	rawURI := ""
	if strings.TrimSpace(node.Number) != "" {
		resolvedURI, err := ex.im.ResolveOutboundNumber(instanceID, node.Number)
		if err != nil {
			return nil, fmt.Errorf("BlindTransfer: failed to resolve number %q: %w", node.Number, err)
		}
		rawURI = resolvedURI
	} else {
		if node.TargetUser == "" {
			return nil, fmt.Errorf("BlindTransfer: number is required")
		}
		if node.TargetHost == "" {
			return nil, fmt.Errorf("BlindTransfer: legacy targetHost is required")
		}
		rawURI = fmt.Sprintf("sip:%s@%s", node.TargetUser, node.TargetHost)
	}

	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		return nil, fmt.Errorf("BlindTransfer: no active dialog for instance %s", instanceID)
	}

	var referTo sip.Uri
	if err := sip.ParseUri(rawURI, &referTo); err != nil {
		return nil, fmt.Errorf("BlindTransfer: invalid target URI %q: %w", rawURI, err)
	}
	if instance, err := ex.im.GetInstance(instanceID); err == nil {
		if _, err := prepareOutboundRecipient(&referTo, instance.Config); err != nil {
			return nil, fmt.Errorf("BlindTransfer: %w", err)
		}
		rawURI = referTo.String()
	}

	if ports.TransferChecks(ctx) {
		ex.emitNodeActionLog(node, instanceID, "BlindTransfer: sending checked REFER", "info")
		if err := executeCheckedRefer(ctx, node, dialog, referTo, false); err != nil {
			return nil, fmt.Errorf("BlindTransfer: %w", err)
		}
		return dialog, nil
	}

	type referrer interface {
		Refer(ctx context.Context, referTo sip.Uri, headers ...sip.Header) error
	}
	r, ok := dialog.(referrer)
	if !ok {
		return nil, fmt.Errorf("BlindTransfer: dialog type %T does not support Refer", dialog)
	}

	if strings.TrimSpace(node.Number) != "" {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("BlindTransfer: sending REFER for number %s", node.Number), "info")
	} else {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("BlindTransfer: sending REFER to %s", rawURI), "info")
	}

	if err := r.Refer(ctx, referTo, commandSIPHeaders(node)...); err != nil {
		return nil, fmt.Errorf("BlindTransfer: REFER failed: %w", err)
	}

	successMessage := fmt.Sprintf("BlindTransfer succeeded (Refer-To: %s)", rawURI)
	if strings.TrimSpace(node.Number) != "" {
		successMessage = fmt.Sprintf("BlindTransfer succeeded (number %s -> %s)", node.Number, rawURI)
	}
	ex.emitNodeActionLog(node, instanceID, successMessage, "info",
		WithSIPMessage("sent", "REFER", 202, "", "", rawURI))
	return dialog, nil
}

func (ex *Executor) executeBlindTransfer(ctx context.Context, instanceID string, node *GraphNode) error {
	dialog, err := ex.sendBlindRefer(ctx, instanceID, node)
	if err != nil {
		return err
	}
	if ports.TransferChecks(ctx) {
		if err := ex.endCheckedTransferLeg(ctx, instanceID, callIDOrDefault(node), dialog); err != nil {
			return fmt.Errorf("BlindTransfer: %w", err)
		}
		ex.emitNodeActionLog(node, instanceID, "BlindTransfer succeeded", "info")
		return nil
	}

	hangupCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	if err := dialog.Hangup(hangupCtx); err != nil {
		// BYE 실패는 경고만 (이미 종료된 경우 등)
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("BlindTransfer: BYE warning: %v", err), "warn")
	} else {
		ex.emitNodeActionLog(node, instanceID, "BlindTransfer: BYE sent", "info",
			WithSIPMessage("sent", "BYE", 200, "", "", ""))
	}

	return nil
}

func muteTransferPrimaryCallID(node *GraphNode) string {
	if node.PrimaryCallID != "" {
		return node.PrimaryCallID
	}
	return callIDOrDefault(node)
}

type transferTargetDialog interface {
	diago.DialogSession
	RemoteContact() *sip.ContactHeader
}

type muteTransferContext struct {
	primaryCallID string
	primarySIPID  string
	consultCallID string
	primaryDialog diago.DialogSession
	consultDialog diago.DialogSession
	referTo       sip.Uri
	referToStr    string
}

func buildMuteTransferReferTo(dialog transferTargetDialog) (sip.Uri, string, error) {
	dialogSIP := dialog.DialogSIP()
	if dialogSIP == nil {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog SIP state is missing")
	}
	if dialogSIP.InviteRequest == nil {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog INVITE request is missing")
	}
	if dialogSIP.InviteResponse == nil {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog INVITE response is missing")
	}

	callIDHeader := dialogSIP.InviteRequest.CallID()
	if callIDHeader == nil || callIDHeader.Value() == "" {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog Call-ID is missing")
	}

	fromHeader := dialogSIP.InviteRequest.From()
	if fromHeader == nil {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog From header is missing")
	}
	fromTag, ok := fromHeader.Params.Get("tag")
	if !ok || fromTag == "" {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog from-tag is missing")
	}

	toHeader := dialogSIP.InviteResponse.To()
	if toHeader == nil {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog To header is missing")
	}
	toTag, ok := toHeader.Params.Get("tag")
	if !ok || toTag == "" {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog to-tag is missing")
	}

	remoteContact := dialog.RemoteContact()
	if remoteContact == nil {
		return sip.Uri{}, "", fmt.Errorf("MuteTransfer: consult dialog remote contact is missing")
	}

	referTo := *remoteContact.Address.Clone()
	if referTo.Headers == nil {
		referTo.Headers = sip.NewParams()
	}

	if _, isServer := dialog.(*diago.DialogServerSession); isServer {
		toTag, fromTag = fromTag, toTag
	}
	replaces := fmt.Sprintf("%s;to-tag=%s;from-tag=%s", callIDHeader.Value(), toTag, fromTag)
	referTo.Headers.Add("Replaces", url.QueryEscape(replaces))

	return referTo, referTo.String(), nil
}

func (ex *Executor) buildMuteTransferContext(instanceID string, node *GraphNode) (*muteTransferContext, error) {
	primaryCallID := muteTransferPrimaryCallID(node)
	if primaryCallID == "" {
		return nil, fmt.Errorf("MuteTransfer: primaryCallId is required")
	}
	if node.ConsultCallID == "" {
		return nil, fmt.Errorf("MuteTransfer: consultCallId is required")
	}

	primaryDialog, exists := ex.sessions.GetDialog(instanceID, primaryCallID)
	if !exists {
		return nil, fmt.Errorf("MuteTransfer: no primary dialog for instance %s (callID: %s)", instanceID, primaryCallID)
	}

	consultDialog, exists := ex.sessions.GetDialog(instanceID, node.ConsultCallID)
	if !exists {
		return nil, fmt.Errorf("MuteTransfer: no consult dialog for instance %s (callID: %s)", instanceID, node.ConsultCallID)
	}

	transferDialog, ok := consultDialog.(transferTargetDialog)
	if !ok {
		return nil, fmt.Errorf("MuteTransfer: consult dialog type %T does not expose remote contact", consultDialog)
	}

	referTo, referToStr, err := buildMuteTransferReferTo(transferDialog)
	if err != nil {
		return nil, err
	}
	primarySIPID, exists := ex.sessions.GetSIPCallID(instanceID, primaryCallID)
	if !exists || primarySIPID == "" {
		return nil, fmt.Errorf("MuteTransfer: no SIP Call-ID for primary dialog %s", primaryCallID)
	}

	return &muteTransferContext{
		primaryCallID: primaryCallID,
		primarySIPID:  primarySIPID,
		consultCallID: node.ConsultCallID,
		primaryDialog: primaryDialog,
		consultDialog: consultDialog,
		referTo:       referTo,
		referToStr:    referToStr,
	}, nil
}

func (ex *Executor) createMuteTransferNotifyContext(ctx context.Context, node *GraphNode) (context.Context, context.CancelFunc, time.Duration) {
	notifyCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	notifyTimeout := 30 * time.Second
	if node.Timeout > 0 {
		notifyTimeout = node.Timeout
		cancel()
		notifyCtx, cancel = context.WithTimeout(ctx, notifyTimeout)
	}
	return notifyCtx, cancel, notifyTimeout
}

func (ex *Executor) executeMuteTransferRefer(ctx context.Context, instanceID string, node *GraphNode, transfer *muteTransferContext, onNotify func(statusCode int)) error {
	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("MuteTransfer: sending REFER to %s (primary: %s, consult: %s)", transfer.referToStr, transfer.primaryCallID, transfer.consultCallID), "info")

	var err error
	switch dialog := transfer.primaryDialog.(type) {
	case referClientTransferDialog:
		err = dialog.ReferOptions(ctx, transfer.referTo, diago.ReferClientOptions{OnNotify: onNotify, Headers: commandSIPHeaders(node)})
	case referServerTransferDialog:
		err = dialog.ReferOptions(ctx, transfer.referTo, diago.ReferServerOptions{OnNotify: onNotify, Headers: commandSIPHeaders(node)})
	default:
		err = fmt.Errorf("MuteTransfer: primary dialog type %T does not support ReferOptions", transfer.primaryDialog)
	}
	if err != nil {
		return fmt.Errorf("MuteTransfer: REFER failed: %w", err)
	}

	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("MuteTransfer: REFER accepted (Refer-To: %s)", transfer.referToStr), "info",
		WithSIPMessage("sent", "REFER", 202, "", "", transfer.referToStr))
	return nil
}

func (ex *Executor) handleMuteTransferNotifyProgress(instanceID string, node *GraphNode, statusCode int) {
	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("MuteTransfer: NOTIFY progress %d", statusCode), "info",
		WithSIPMessage("received", "NOTIFY", statusCode, "", "", ""))
}

func (ex *Executor) cleanupMuteTransferDialogs(ctx context.Context, instanceID string, transfer *muteTransferContext, node *GraphNode) {
	hangupCtx, hangupCancel := context.WithTimeout(ctx, 5*time.Second)
	defer hangupCancel()

	if err := transfer.primaryDialog.Hangup(hangupCtx); err != nil {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("MuteTransfer: primary BYE warning: %v", err), "warn")
	} else {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("MuteTransfer: primary BYE sent (callID: %s)", transfer.primaryCallID), "info",
			WithSIPMessage("sent", "BYE", 200, "", "", ""))
	}

	if err := transfer.consultDialog.Hangup(hangupCtx); err != nil {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("MuteTransfer: consult BYE warning: %v", err), "warn")
	} else {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("MuteTransfer: consult BYE sent (callID: %s)", transfer.consultCallID), "info",
			WithSIPMessage("sent", "BYE", 200, "", "", ""))
	}

	ex.sessions.DeleteDialog(instanceID, transfer.primaryCallID)
	ex.sessions.DeleteDialog(instanceID, transfer.consultCallID)
}

func (ex *Executor) handleMuteTransferNotifyFinal(ctx context.Context, instanceID string, node *GraphNode, transfer *muteTransferContext, statusCode int) error {
	if statusCode >= 300 {
		return fmt.Errorf("MuteTransfer: final NOTIFY failed with status %d", statusCode)
	}

	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("MuteTransfer succeeded (primary: %s, consult: %s)", transfer.primaryCallID, transfer.consultCallID), "info",
		WithSIPMessage("received", "NOTIFY", statusCode, "", "", ""))

	ex.cleanupMuteTransferDialogs(ctx, instanceID, transfer, node)
	return nil
}

func (ex *Executor) createNotifyHandler(ctx context.Context, instanceID string, node *GraphNode, transfer *muteTransferContext, notifyTimeout time.Duration) *eventhandler.Handler {
	handler := eventhandler.NewHandler(4)
	handler.SetTimer(notifyTimeout)
	handler.SetHandler(eventhandler.SIPEventNotify, func(handlerCtx context.Context, event eventhandler.Event, done eventhandler.DoneFn) error {
		if event.StatusCode < 200 {
			ex.handleMuteTransferNotifyProgress(instanceID, node, event.StatusCode)
			return nil
		}

		if err := ex.handleMuteTransferNotifyFinal(ctx, instanceID, node, transfer, event.StatusCode); err != nil {
			return err
		}
		done()
		return nil
	})
	return handler
}

func (ex *Executor) executeMuteTransfer(ctx context.Context, instanceID string, node *GraphNode) error {
	transfer, err := ex.buildMuteTransferContext(instanceID, node)
	if err != nil {
		return err
	}

	if ports.TransferChecks(ctx) {
		if transfer.primaryDialog == transfer.consultDialog || transfer.primaryCallID == transfer.consultCallID {
			return errors.New("MuteTransfer: primary and consult must be distinct dialogs")
		}
		if transfer.consultDialog.DialogSIP().LoadState() != sip.DialogStateConfirmed {
			return errors.New("MuteTransfer: consult dialog must be confirmed")
		}
		ex.emitNodeActionLog(node, instanceID, "MuteTransfer: sending checked REFER", "info")
		if err := executeCheckedRefer(ctx, node, transfer.primaryDialog, transfer.referTo, true); err != nil {
			return fmt.Errorf("MuteTransfer: %w", err)
		}
		primaryErr := ex.endCheckedTransferLeg(ctx, instanceID, transfer.primaryCallID, transfer.primaryDialog)
		consultErr := ex.endCheckedTransferLeg(ctx, instanceID, transfer.consultCallID, transfer.consultDialog)
		if err := errors.Join(primaryErr, consultErr); err != nil {
			return fmt.Errorf("MuteTransfer: %w", err)
		}
		ex.emitNodeActionLog(node, instanceID, "MuteTransfer succeeded", "info")
		return nil
	}

	notifyCtx, cancel, notifyTimeout := ex.createMuteTransferNotifyContext(ctx, node)
	defer cancel()

	handler := ex.createNotifyHandler(ctx, instanceID, node, transfer, notifyTimeout)
	defer handler.Close()
	if err := ex.sessions.SubscribeSIPEventHandlerBySIPCallID(transfer.primarySIPID, handler); err != nil {
		return err
	}
	defer ex.sessions.UnsubscribeSIPEventHandler(transfer.primarySIPID, handler)

	onNotify := func(statusCode int) {
		ex.sessions.emitSIPEventBySIPCallID(transfer.primarySIPID, instanceID, eventhandler.SIPEventNotify, transfer.primaryCallID, statusCode)
	}

	if err := ex.executeMuteTransferRefer(notifyCtx, instanceID, node, transfer, onNotify); err != nil {
		return err
	}

	if err := handler.Poll(notifyCtx); err != nil {
		if errors.Is(err, eventhandler.ErrTimeout) || errors.Is(err, context.DeadlineExceeded) {
			return fmt.Errorf("MuteTransfer: final NOTIFY timeout after %v: %w", notifyTimeout, err)
		}
		return err
	}
	return nil
}

// executeWaitSIPEvent는 SessionStore SIP 이벤트 버스에서 특정 이벤트를 블로킹 대기한다
func (ex *Executor) executeWaitSIPEvent(ctx context.Context, instanceID string, node *GraphNode, eventType eventhandler.SIPEventType, timeout time.Duration) error {
	callID := callIDOrDefault(node)
	if isRemoteMediaEvent(eventType) {
		sipCallID, ready, err := ex.sessions.mediaEventSignal(instanceID, callID, eventType)
		if err != nil {
			return err
		}
		waitCtx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		select {
		case <-ready:
			ex.emitNodeActionLog(node, instanceID,
				fmt.Sprintf("%s event received (callID: %s, sipCallID: %s)", eventType, callID, sipCallID), "info")
			return nil
		case <-waitCtx.Done():
			if errors.Is(waitCtx.Err(), context.DeadlineExceeded) {
				return fmt.Errorf("%s event timeout after %v: %w", eventType, timeout, waitCtx.Err())
			}
			return waitCtx.Err()
		}
	}
	handler := eventhandler.NewHandler(4)
	handler.SetTimer(timeout)
	handler.SetHandler(eventType, func(handlerCtx context.Context, event eventhandler.Event, done eventhandler.DoneFn) error {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("%s event received (callID: %s, sipCallID: %s)", eventType, callID, event.SIPCallID), "info")
		done()
		return nil
	})
	defer handler.Close()

	sipCallID, err := ex.sessions.SubscribeSIPEventHandler(instanceID, callID, handler)
	if err != nil {
		return err
	}
	defer ex.sessions.UnsubscribeSIPEventHandler(sipCallID, handler)

	if err := handler.Poll(ctx); err != nil {
		if errors.Is(err, eventhandler.ErrTimeout) || errors.Is(err, context.DeadlineExceeded) {
			return fmt.Errorf("%s event timeout after %v: %w", eventType, timeout, err)
		}
		return err
	}
	return nil
}

// isValidDTMF는 DTMF digit이 유효한지 검증한다 (0-9, *, #, A-D)
func isValidDTMF(r rune) bool {
	switch r {
	case '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '#':
		return true
	case 'A', 'B', 'C', 'D': // RFC 2833 extended digits
		return true
	default:
		return false
	}
}
