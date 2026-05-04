package engine

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media/sdp"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/pkg/eventhandler"
)

func sessionKey(instanceID, callID string) string {
	return instanceID + ":" + callID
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
	return func(data map[string]interface{}) {
		if reasonPhrase == "" {
			reasonPhrase = sipResponseReasonPhrase(responseCode)
		}

		msg := map[string]interface{}{
			"direction":    "sent",
			"messageType":  "response",
			"method":       string(sip.INVITE),
			"responseCode": responseCode,
			"reasonPhrase": reasonPhrase,
		}

		if session != nil && session.InviteRequest != nil {
			invite := session.InviteRequest
			if callID := invite.CallID(); callID != nil && callID.Value() != "" {
				msg["callId"] = callID.Value()
			}
			if from := invite.From(); from != nil {
				msg["from"] = from.Address.User
			}
			msg["to"] = invite.Recipient.User
		}

		if len(note) > 0 && note[0] != "" {
			msg["note"] = note[0]
		}

		data["sipMessage"] = msg
	}
}

func WithInboundInviteSIPMessage(session *diago.DialogServerSession) ActionLogOption {
	return func(data map[string]interface{}) {
		if session == nil || session.InviteRequest == nil {
			return
		}
		WithSIPTraceMessage("received", session.InviteRequest)(data)
	}
}

type inboundAnswerExecutor interface {
	answerWithRemoteOffer(opts diago.AnswerOptions) error
	answerWithoutRemoteOffer(opts diago.AnswerOptions) error
}

type dialogServerSessionAnswerExecutor struct {
	session *diago.DialogServerSession
}

func (e dialogServerSessionAnswerExecutor) answerWithRemoteOffer(opts diago.AnswerOptions) error {
	return e.session.AnswerOptions(opts)
}

func (e dialogServerSessionAnswerExecutor) answerWithoutRemoteOffer(opts diago.AnswerOptions) error {
	applyDialogServerSessionAnswerCallbacks(e.session, opts)
	return e.session.AnswerLate()
}

func executeInboundAnswer(executor inboundAnswerExecutor, hasRemoteOffer bool, opts diago.AnswerOptions) error {
	if hasRemoteOffer {
		return executor.answerWithRemoteOffer(opts)
	}
	return executor.answerWithoutRemoteOffer(opts)
}

// diago v0.27.0 exposes AnswerLate without callback options, so late-offer answers
// need a minimal callback install step to preserve existing re-INVITE/REFER handling.
func applyDialogServerSessionAnswerCallbacks(session *diago.DialogServerSession, opts diago.AnswerOptions) {
	if session == nil {
		return
	}

	sessionValue := reflect.ValueOf(session)
	if sessionValue.Kind() != reflect.Pointer || sessionValue.IsNil() {
		return
	}

	sessionElem := sessionValue.Elem()
	if !sessionElem.IsValid() {
		return
	}

	dialogMediaField := sessionElem.FieldByName("DialogMedia")
	if dialogMediaField.IsValid() {
		setUnsafeFuncField(dialogMediaField.FieldByName("onMediaUpdate"), opts.OnMediaUpdate)
	}
	setUnsafeFuncField(sessionElem.FieldByName("onReferDialog"), opts.OnRefer)
}

func setUnsafeFuncField(field reflect.Value, fn any) {
	if !field.IsValid() || field.Kind() != reflect.Func || !field.CanAddr() {
		return
	}

	value := reflect.Zero(field.Type())
	if fn != nil {
		fnValue := reflect.ValueOf(fn)
		if !fnValue.Type().AssignableTo(field.Type()) {
			return
		}
		value = fnValue
	}

	reflect.NewAt(field.Type(), unsafe.Pointer(field.UnsafeAddr())).Elem().Set(value)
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
	if sipCallID, exists := ex.sessions.GetSIPCallID(instanceID, callID); exists {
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

// Executor는 시나리오 그래프의 노드를 실행한다
type Executor struct {
	engine   *Engine          // 이벤트 발행용 부모 참조
	im       *InstanceManager // UA 조회용
	sessions *SessionStore    // 활성 세션 저장소
}

type answerReferDialog interface {
	diago.DialogSession
	Invite(ctx context.Context, opts diago.InviteClientOptions) error
	Ack(ctx context.Context) error
}

type outboundInviteDialog interface {
	diago.DialogSession
	WaitAnswer(ctx context.Context, opts sipgo.AnswerOptions) error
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
	default:
		return fmt.Errorf("unknown command: %s", node.Command)
	}
}

func ensureAudioFileExists(filePath string) error {
	if strings.TrimSpace(filePath) == "" {
		return fmt.Errorf("audio file path is empty")
	}

	if _, err := os.Stat(filePath); err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("audio file not found: %s", filePath)
		}
		return fmt.Errorf("cannot access audio file: %w", err)
	}

	return nil
}

func playbackMimeType(filePath string) string {
	if strings.EqualFold(filepath.Ext(filePath), ".pcm") {
		return "audio/pcm"
	}
	return "audio/wav"
}

func playAudioFile(ctx context.Context, dialog diago.DialogSession, filePath string) (int64, error) {
	file, err := os.Open(filePath)
	if err != nil {
		return 0, fmt.Errorf("failed to open audio file: %w", err)
	}
	defer file.Close()

	pb, err := dialog.Media().PlaybackCreate()
	if err != nil {
		return 0, fmt.Errorf("PlaybackCreate failed: %w", err)
	}

	select {
	case <-ctx.Done():
		return 0, ctx.Err()
	default:
	}

	bytesPlayed, err := pb.Play(file, playbackMimeType(filePath))
	if err != nil {
		return 0, fmt.Errorf("Play failed: %w", err)
	}

	return bytesPlayed, nil
}

// executeMakeCall은 MakeCall 커맨드를 실행한다
func (ex *Executor) executeMakeCall(ctx context.Context, instanceID string, node *GraphNode) error {
	targetLabel := node.Number
	if strings.TrimSpace(targetLabel) == "" {
		targetLabel = node.TargetURI
	}
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("MakeCall to %s", targetLabel), "info")

	var (
		resolvedTargetURI string
		inviteOpts        diago.InviteOptions
		err               error
	)
	if strings.TrimSpace(node.Number) != "" {
		resolvedTargetURI, err = ex.im.ResolveOutboundNumber(instanceID, node.Number)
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
	if !strings.HasPrefix(resolvedTargetURI, "sip:") {
		return fmt.Errorf("resolved target must start with sip: scheme")
	}

	// URI 파싱
	var recipient sip.Uri
	if err := sip.ParseUri(resolvedTargetURI, &recipient); err != nil {
		return fmt.Errorf("invalid target %q: %w", resolvedTargetURI, err)
	}

	// 인스턴스 조회
	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return fmt.Errorf("failed to get instance: %w", err)
	}
	if strings.TrimSpace(node.Number) != "" {
		sourceDN := getStringField(node.Data, "sourceDn", instance.Config.DN)
		inviteOpts, err = buildOutboundInviteOptionsForDN(instance, sourceDN)
		if err != nil {
			return fmt.Errorf("failed to build outbound invite options: %w", err)
		}
	}

	// 타임아웃 설정 (기본 30초)
	timeout := 30 * time.Second
	if node.Timeout > 0 {
		timeout = node.Timeout
	}
	timeoutCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	// Invite 호출
	dialog, err := instance.UA.NewDialog(recipient, diago.NewDialogOptions{Transport: inviteOpts.Transport})
	if err != nil {
		return fmt.Errorf("failed to create outbound dialog: %w", err)
	}

	if err := sendInitialOutboundInvite(timeoutCtx, dialog, inviteOpts); err != nil {
		_ = dialog.Close()
		return fmt.Errorf("Invite failed: %w", err)
	}

	// Dialog 저장
	ex.sessions.StoreDialog(instanceID, callIDOrDefault(node), dialog)

	// 성공 로그 (SIP 메시지 상세 정보 포함)
	// Note: diago DialogSession 인터페이스에서 Call-ID 접근이 제한되어 빈 문자열 사용
	ex.sessions.StoreDialog(instanceID, callIDOrDefault(node), dialog)
	go ex.awaitOutboundInviteConnected(ctx, instanceID, node, dialog, inviteOpts)

	successMessage := "MakeCall succeeded (INVITE sent)"
	if strings.TrimSpace(node.Number) != "" {
		successMessage = fmt.Sprintf("MakeCall succeeded (INVITE sent: number %s -> %s)", node.Number, resolvedTargetURI)
	} else if node.TargetURI != resolvedTargetURI {
		successMessage = fmt.Sprintf("MakeCall succeeded (INVITE sent: %s -> %s)", node.TargetURI, resolvedTargetURI)
	}
	ex.emitNodeActionLog(node, instanceID, successMessage, "info")
	return nil
}

// executeAnswer는 Answer 커맨드를 실행한다 (AnswerOptions 기반)
func sendInitialOutboundInvite(ctx context.Context, dialog *diago.DialogClientSession, inviteOpts diago.InviteOptions) error {
	if dialog == nil {
		return fmt.Errorf("outbound dialog is nil")
	}

	inviteReq := dialog.InviteRequest
	for _, h := range inviteOpts.Headers {
		inviteReq.AppendHeader(h)
	}

	dialogUA := dialog.UA
	inviteReq.AppendHeader(&dialogUA.ContactHDR)
	inviteReq.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	inviteReq.SetBody(dialog.Media().MediaSession().LocalSDP())

	if fromHDR := inviteReq.From(); fromHDR != nil && !fromHDR.Params.Has("tag") {
		fromHDR.Params.Add("tag", sip.GenerateTagN(16))
	}

	if err := sipgo.ClientRequestBuild(dialogUA.Client, inviteReq); err != nil {
		return err
	}

	return dialog.DialogClientSession.Invite(ctx, func(c *sipgo.Client, req *sip.Request) error {
		return nil
	})
}

func buildOutboundInviteAnswerOptions(inviteOpts diago.InviteOptions) sipgo.AnswerOptions {
	return sipgo.AnswerOptions{
		Username:   inviteOpts.Username,
		Password:   inviteOpts.Password,
		OnResponse: inviteOpts.OnResponse,
	}
}

func (ex *Executor) failOutboundInviteSetup(instanceID string, node *GraphNode, dialog outboundInviteDialog, err error) {
	ex.sessions.DeleteDialog(instanceID, callIDOrDefault(node))
	_ = dialog.Close()
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("MakeCall setup failed after INVITE send: %v", err), "error")
}

func (ex *Executor) awaitOutboundInviteConnected(ctx context.Context, instanceID string, node *GraphNode, dialog outboundInviteDialog, inviteOpts diago.InviteOptions) {
	if err := dialog.WaitAnswer(ctx, buildOutboundInviteAnswerOptions(inviteOpts)); err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return
		}
		ex.failOutboundInviteSetup(instanceID, node, dialog, err)
		return
	}

	if err := dialog.Ack(ctx); err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return
		}
		ex.failOutboundInviteSetup(instanceID, node, dialog, err)
		return
	}

	ex.sessions.EmitSIPEvent(instanceID, eventhandler.SIPEventConnected, callIDOrDefault(node))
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

	// AnswerOptions 구성 (OnMediaUpdate, OnRefer 콜백 등록)
	opts := diago.AnswerOptions{
		// OnMediaUpdate: Hold/Retrieve 감지를 위한 콜백
		// 반드시 goroutine으로 분리해야 함 — 콜백은 d.mu.Lock() 안에서 호출되므로
		// 동일 goroutine에서 d.MediaSession()(내부적으로 d.mu.Lock()) 호출 시 데드락 발생
		OnMediaUpdate: func(d *diago.DialogMedia) {
			go func() {
				defer func() {
					if r := recover(); r != nil {
						ex.emitNodeActionLog(node, instanceID,
							fmt.Sprintf("OnMediaUpdate panic recovered: %v", r), "error")
					}
				}()

				msess := d.MediaSession()
				if msess == nil {
					return
				}
				localSDP := string(msess.LocalSDP())

				if strings.Contains(localSDP, "a=recvonly") {
					// 상대방이 Hold 요청 (sendonly) → 우리는 recvonly → Held 이벤트
					ex.engine.emitSIPEvent(instanceID, eventhandler.SIPEventHeld, callID)
					ex.emitNodeActionLog(node, instanceID, "Call Held by remote party", "info",
						WithSIPMessage("received", "INVITE", 200, "", "", "", "recvonly"))
				} else if strings.Contains(localSDP, "a=sendrecv") {
					// 상대방이 Retrieve 요청 (sendrecv) → Retrieved 이벤트
					ex.engine.emitSIPEvent(instanceID, eventhandler.SIPEventRetrieved, callID)
					ex.emitNodeActionLog(node, instanceID, "Call Retrieved by remote party", "info",
						WithSIPMessage("received", "INVITE", 200, "", "", "", "sendrecv"))
				}
			}()
		},
		// OnRefer: 상대방 REFER 수신 시 콜백 (Refer-To URI 추출 + 새 dialog 활성화 + SessionStore 교체)
		OnRefer: func(referDialog *diago.DialogClientSession) error {
			return ex.handleAnswerRefer(instanceID, callID, node, referDialog)
		},
	}

	if err := waitForAnswerResponseDelay(ctx); err != nil {
		return err
	}

	hasRemoteOffer := serverSession.InviteRequest != nil && len(serverSession.InviteRequest.Body()) > 0
	if err := executeInboundAnswer(dialogServerSessionAnswerExecutor{session: serverSession}, hasRemoteOffer, opts); err != nil {
		// 코덱 협상 실패 감지 (에러 메시지에 "codec" 또는 "media" 관련 문자열 포함 여부)
		errMsg := err.Error()
		if strings.Contains(strings.ToLower(errMsg), "codec") ||
			strings.Contains(strings.ToLower(errMsg), "media") ||
			strings.Contains(strings.ToLower(errMsg), "negotiat") {
			// 인스턴스 코덱 정보 조회 (디버깅용)
			instance, instErr := ex.im.GetInstance(instanceID)
			if instErr == nil {
				ex.emitNodeActionLog(node, instanceID,
					fmt.Sprintf("Instance codecs: %v", instance.Config.Codecs), "debug")
			}
			ex.emitNodeActionLog(node, instanceID,
				fmt.Sprintf("Codec negotiation failed (488 Not Acceptable): %v", err), "error")
			return fmt.Errorf("codec negotiation failed (488 Not Acceptable): %w", err)
		}
		return fmt.Errorf("Answer failed: %w", err)
	}

	// Server session을 dialog로도 저장
	ex.sessions.StoreDialog(instanceID, callID, serverSession)

	// 성공 로그 (SIP 메시지 상세 정보 포함)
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

	if strings.TrimSpace(node.FilePath) == "" {
		ex.emitNodeActionLog(node, instanceID, "Ringing with 180 Ringing", "info")
		if err := serverSession.Ringing(); err != nil {
			return fmt.Errorf("Ringing failed: %w", err)
		}

		ex.emitNodeActionLog(
			node,
			instanceID,
			"Ringing succeeded (180 Ringing)",
			"info",
			WithInboundResponseSIPMessage(serverSession, sip.StatusRinging, sipResponseReasonPhrase(sip.StatusRinging)),
		)
		return nil
	}

	if err := ensureAudioFileExists(node.FilePath); err != nil {
		ex.emitNodeActionLog(node, instanceID, err.Error(), "error")
		return err
	}

	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return fmt.Errorf("Ringing failed to get instance %s: %w", instanceID, err)
	}

	fileName := filepath.Base(node.FilePath)
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Ringing with early media: %s", fileName), "info")

	if err := serverSession.ProgressMediaOptions(diago.ProgressMediaOptions{
		Codecs: stringToCodecs(instance.Config.Codecs),
	}); err != nil {
		return fmt.Errorf("Ringing failed to send 183 Session Progress: %w", err)
	}

	bytesPlayed, err := playAudioFile(ctx, serverSession, node.FilePath)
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

	if err := serverSession.Respond(responseCode, reasonPhrase, nil); err != nil {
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

	referTo := dialogSIP.InviteRequest.Recipient
	if referTo.Headers == nil {
		return false
	}

	replaces, ok := referTo.Headers.Get("Replaces")
	return ok && replaces != ""
}

func (ex *Executor) handleAnswerRefer(instanceID, callID string, node *GraphNode, referDialog answerReferDialog) error {
	referToURIStr := referToURIString(referDialog)
	hasReplaces := referHasReplaces(referDialog)
	receivedMessage := fmt.Sprintf("REFER received: Refer-To=%s", referToURIStr)
	if hasReplaces {
		receivedMessage = fmt.Sprintf("REFER received with Replaces: Refer-To=%s", referToURIStr)
	}

	ex.emitNodeActionLog(node, instanceID,
		receivedMessage, "info",
		WithSIPMessage("received", "REFER", 202, "", "", referToURIStr))

	inviteCtx := referDialog.Context()
	if err := referDialog.Invite(inviteCtx, diago.InviteClientOptions{}); err != nil {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("TransferEvent: Invite to Refer-To failed: %v", err), "error")
		return fmt.Errorf("TransferEvent: referDialog Invite failed: %w", err)
	}
	if err := referDialog.Ack(inviteCtx); err != nil {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("TransferEvent: Ack failed: %v", err), "error")
		return fmt.Errorf("TransferEvent: referDialog Ack failed: %w", err)
	}

	ex.sessions.StoreDialog(instanceID, callID, referDialog)
	ex.engine.emitSIPEvent(instanceID, eventhandler.SIPEventTransferred, callID)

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

	releaseMethod := "BYE"
	releaseResponseCode := sip.StatusOK
	if serverSession, ok := dialog.(*diago.DialogServerSession); ok {
		if dialogSIP := serverSession.DialogSIP(); dialogSIP != nil && dialogSIP.LoadState() < sip.DialogStateConfirmed {
			releaseMethod = "INVITE"
			releaseResponseCode = sip.StatusTemporarilyUnavailable
		}
	}

	if err := dialog.Hangup(hangupCtx); err != nil {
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
		return ex.executeWaitSIPEvent(timeoutCtx, instanceID, node, eventhandler.SIPEventTransferred, timeout)
	default:
		return fmt.Errorf("event type %s is not supported", node.Event)
	}
}

// executeIncoming은 Incoming 이벤트를 대기한다
func (ex *Executor) executeIncoming(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
	// 인스턴스 조회
	instance, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return fmt.Errorf("failed to get instance: %w", err)
	}

	// incoming 채널 대기
	for {
		select {
		case inDialog := <-instance.incomingCh:
			fromUser := inDialog.FromUser()
			if !matchesIncomingNumber(incomingMatchModeForNode(node), node.IncomingNumber, fromUser) {
				ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Ignoring incoming call from %s while %s", fromUser, describeIncomingExpectation(incomingMatchModeForNode(node), node.IncomingNumber)), "info")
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

			callID := callIDOrDefault(node)
			ex.sessions.StoreDialog(instanceID, callID, inDialog)

			// 성공 로그 (SIP 메시지 상세 정보 포함)
			ex.emitNodeActionLog(
				node,
				instanceID,
				fmt.Sprintf("Incoming event received from %s (callID: %s)", fromUser, callID),
				"info",
				WithInboundInviteSIPMessage(inDialog),
			)
			return nil
		case <-ctx.Done():
			// 타임아웃
			return fmt.Errorf("Incoming event timeout after %v", timeout)
		}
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
	// Dialog 조회
	callID := callIDOrDefault(node)
	dialog, exists := ex.sessions.GetDialog(instanceID, callID)
	if !exists {
		return fmt.Errorf("no active dialog for Disconnected event")
	}

	dialogCtx := dialog.Context()
	if dialogCtx == nil {
		return fmt.Errorf("active dialog for Disconnected event has no context")
	}

	if dialogCtx.Err() != nil {
		ex.emitNodeActionLog(node, instanceID, "Disconnected event received", "info")
		ex.sessions.DeleteDialog(instanceID, callID)
		return nil
	}

	handler := eventhandler.NewHandler(4)
	handler.SetTimer(timeout)
	handler.SetHandler(eventhandler.SIPEventDisconnected, func(handlerCtx context.Context, event eventhandler.Event, done eventhandler.DoneFn) error {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("Disconnected event received (callID: %s, sipCallID: %s)", callID, event.SIPCallID), "info")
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
		// 성공 로그
		ex.emitNodeActionLog(node, instanceID, "Disconnected event received", "info")
		ex.sessions.DeleteDialog(instanceID, callID)
		return nil
	case err := <-resultCh:
		if err == nil {
			ex.sessions.DeleteDialog(instanceID, callID)
			return nil
		}
		if errors.Is(err, eventhandler.ErrTimeout) || errors.Is(err, context.DeadlineExceeded) {
			return fmt.Errorf("Disconnected event timeout after %v", timeout)
		}
		return err
	case <-ctx.Done():
		// 타임아웃
		return fmt.Errorf("Disconnected event timeout after %v", timeout)
	}
}

// executeAlerted는 Alerted 이벤트를 처리한다 (로컬 모드에서는 즉시 완료)
func (ex *Executor) executeAlerted(ctx context.Context, instanceID string, node *GraphNode) error {
	// Phase 03에서는 MakeCall 성공 시 이미 180 Ringing을 거쳤으므로 즉시 완료
	ex.emitNodeActionLog(node, instanceID, "Alerted event (auto-completed in local mode)", "info")
	return nil
}

func (ex *Executor) executeConnected(ctx context.Context, instanceID string, node *GraphNode, timeout time.Duration) error {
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
	// time.After로 딜레이
	select {
	case <-time.After(timeout):
		// 성공 로그
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Timeout event completed after %v", timeout), "info")
		return nil
	case <-ctx.Done():
		// Context 취소
		return ctx.Err()
	}
}

// executePlayAudio는 PlayAudio 커맨드를 실행한다
func (ex *Executor) executePlayAudio(ctx context.Context, instanceID string, node *GraphNode) error {
	// FilePath 검증
	if node.FilePath == "" {
		ex.emitNodeActionLog(node, instanceID, "PlayAudio requires filePath", "error")
		return fmt.Errorf("PlayAudio requires filePath")
	}

	// 파일 존재 확인
	if err := ensureAudioFileExists(node.FilePath); err != nil {
		ex.emitNodeActionLog(node, instanceID, err.Error(), "error")
		return err
	}

	// Dialog 조회
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		ex.emitNodeActionLog(node, instanceID,
			"No active dialog for PlayAudio (call must be answered first)", "error")
		return fmt.Errorf("no active dialog for PlayAudio")
	}

	// 파일명 추출
	fileName := filepath.Base(node.FilePath)
	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("Playing audio file: %s", fileName), "info")

	// 오디오 파일 재생 (blocking until playback completes)
	bytesPlayed, err := playAudioFile(ctx, dialog, node.FilePath)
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

// executeSendDTMF는 SendDTMF 커맨드를 실행한다
func (ex *Executor) executeSendDTMF(ctx context.Context, instanceID string, node *GraphNode) error {
	// Digits 검증
	if node.Digits == "" {
		ex.emitNodeActionLog(node, instanceID, "SendDTMF requires digits", "error")
		return fmt.Errorf("SendDTMF requires digits")
	}

	// Interval 계산
	interval := time.Duration(node.IntervalMs) * time.Millisecond

	// Dialog 조회
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		ex.emitNodeActionLog(node, instanceID,
			"No active dialog for SendDTMF (call must be answered first)", "error")
		return fmt.Errorf("no active dialog for SendDTMF")
	}

	// DTMF writer 생성
	dtmfWriter := dialog.Media().AudioWriterDTMF()

	// 전송 시작 로그
	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("Sending DTMF digits: %s (interval: %dms)", node.Digits, int(node.IntervalMs)), "info")

	// 각 digit 전송
	digits := []rune(node.Digits)
	for i, digit := range digits {
		// Context 취소 확인
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		// Digit 검증
		if !isValidDTMF(digit) {
			ex.emitNodeActionLog(node, instanceID,
				fmt.Sprintf("Invalid DTMF digit: %c", digit), "error")
			return fmt.Errorf("invalid DTMF digit: %c (allowed: 0-9, *, #, A-D)", digit)
		}

		// DTMF 전송
		if err := dtmfWriter.WriteDTMF(digit); err != nil {
			ex.emitNodeActionLog(node, instanceID,
				fmt.Sprintf("Failed to send DTMF %c: %v", digit, err), "error")
			return fmt.Errorf("WriteDTMF failed for %c: %w", digit, err)
		}

		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("Sent DTMF: %c", digit), "info")

		// 마지막 digit이 아니면 interval 대기
		if i < len(digits)-1 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(interval):
			}
		}
	}

	ex.emitNodeActionLog(node, instanceID,
		fmt.Sprintf("DTMF transmission completed (%d digits)", len(digits)), "info")
	return nil
}

// executeDTMFReceived는 DtmfReceived 이벤트를 실행한다
func (ex *Executor) executeDTMFReceived(ctx context.Context, instanceID string, node *GraphNode) error {
	// ExpectedDigit 파싱 (optional)
	expectedDigit := node.ExpectedDigit

	// Dialog 조회
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		ex.emitNodeActionLog(node, instanceID,
			"No active dialog for DtmfReceived (call must be answered first)", "error")
		return fmt.Errorf("no active dialog for DtmfReceived")
	}

	// DTMF reader 생성
	dtmfReader := dialog.Media().AudioReaderDTMF()

	// 대기 상태 로그
	if expectedDigit != "" {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("Waiting for DTMF digit: %s (timeout: %dms)", expectedDigit, node.Timeout.Milliseconds()), "info")
	} else {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("Waiting for any DTMF digit (timeout: %dms)", node.Timeout.Milliseconds()), "info")
	}

	// 채널 생성
	receivedCh := make(chan rune, 1)
	errCh := make(chan error, 1)

	// Goroutine으로 DTMF 수신 대기
	go func() {
		// OnDTMF callback 설정
		dtmfReader.OnDTMF(func(digit rune) error {
			// ExpectedDigit 필터링
			if expectedDigit != "" {
				if string(digit) != expectedDigit {
					ex.emitNodeActionLog(node, instanceID,
						fmt.Sprintf("Received DTMF: %c (waiting for %s, continuing)", digit, expectedDigit), "info")
					return nil // 계속 대기
				}
			}

			// Digit 매칭됨
			receivedCh <- digit
			return fmt.Errorf("digit received") // Listen 루프 중단 신호
		})

		// Read 루프
		buf := make([]byte, 1024)
		for {
			select {
			case <-ctx.Done():
				errCh <- ctx.Err()
				return
			default:
			}

			if _, err := dtmfReader.Read(buf); err != nil {
				if err.Error() == "digit received" {
					return // 정상 종료
				}
				errCh <- err
				return
			}
		}
	}()

	// 결과 대기
	select {
	case <-ctx.Done():
		return ctx.Err()
	case digit := <-receivedCh:
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("Received DTMF: %c", digit), "info")
		return nil
	case err := <-errCh:
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("DTMF receive error: %v", err), "error")
		return fmt.Errorf("DTMF receive failed: %w", err)
	case <-time.After(node.Timeout):
		ex.emitNodeActionLog(node, instanceID, "DTMF receive timeout", "warning")
		return fmt.Errorf("timeout waiting for DTMF")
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

	// MediaSession 조회
	mediaSess := dialog.Media().MediaSession()
	if mediaSess == nil {
		return fmt.Errorf("Hold: no media session available")
	}

	// SDP 방향을 sendonly로 변경 (Hold 상태)
	mediaSess.Mode = sdp.ModeSendonly

	// ReInvite 인터페이스 어서션
	type reInviter interface {
		ReInvite(ctx context.Context) error
	}
	ri, ok := dialog.(reInviter)
	if !ok {
		mediaSess.Mode = sdp.ModeSendrecv // 복원
		return fmt.Errorf("Hold: dialog type %T does not support ReInvite", dialog)
	}

	// Re-INVITE 전송
	if err := ri.ReInvite(ctx); err != nil {
		mediaSess.Mode = sdp.ModeSendrecv // 실패 시 복원
		return fmt.Errorf("Hold: ReInvite failed: %w", err)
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

	// MediaSession 조회
	mediaSess := dialog.Media().MediaSession()
	if mediaSess == nil {
		return fmt.Errorf("Retrieve: no media session available")
	}

	// SDP 방향을 sendrecv로 복원 (Retrieve 상태)
	mediaSess.Mode = sdp.ModeSendrecv

	// ReInvite 인터페이스 어서션
	type reInviter interface {
		ReInvite(ctx context.Context) error
	}
	ri, ok := dialog.(reInviter)
	if !ok {
		return fmt.Errorf("Retrieve: dialog type %T does not support ReInvite", dialog)
	}

	// Re-INVITE 전송
	if err := ri.ReInvite(ctx); err != nil {
		return fmt.Errorf("Retrieve: ReInvite failed: %w", err)
	}

	// 성공 로그
	ex.emitNodeActionLog(node, instanceID, "Retrieve succeeded", "info",
		WithSIPMessage("sent", "INVITE", 200, "", "", "", "sendrecv"))
	return nil
}

// executeBlindTransfer는 BlindTransfer 커맨드를 실행한다 — REFER를 전송하고 즉시 BYE로 통화를 종료한다
func (ex *Executor) executeBlindTransfer(ctx context.Context, instanceID string, node *GraphNode) error {
	// 1. number-first 또는 legacy fallback 해석
	rawURI := ""
	if strings.TrimSpace(node.Number) != "" {
		resolvedURI, err := ex.im.ResolveOutboundNumber(instanceID, node.Number)
		if err != nil {
			return fmt.Errorf("BlindTransfer: failed to resolve number %q: %w", node.Number, err)
		}
		rawURI = resolvedURI
	} else {
		if node.TargetUser == "" {
			return fmt.Errorf("BlindTransfer: number is required")
		}
		if node.TargetHost == "" {
			return fmt.Errorf("BlindTransfer: legacy targetHost is required")
		}
		rawURI = fmt.Sprintf("sip:%s@%s", node.TargetUser, node.TargetHost)
	}

	// 2. Dialog 조회
	dialog, exists := ex.sessions.GetDialog(instanceID, callIDOrDefault(node))
	if !exists {
		return fmt.Errorf("BlindTransfer: no active dialog for instance %s", instanceID)
	}

	// 3. sip.ParseUri()로 URI 검증
	var referTo sip.Uri
	if err := sip.ParseUri(rawURI, &referTo); err != nil {
		return fmt.Errorf("BlindTransfer: invalid target URI %q: %w", rawURI, err)
	}

	// 4. referrer 인터페이스 어서션 (Phase 10 reInviter 패턴과 동일)
	type referrer interface {
		Refer(ctx context.Context, referTo sip.Uri, headers ...sip.Header) error
	}
	r, ok := dialog.(referrer)
	if !ok {
		return fmt.Errorf("BlindTransfer: dialog type %T does not support Refer", dialog)
	}

	// 5. 액션 로그 (Refer 호출 전에 발행하여 실패 시에도 시도 기록이 남음)
	if strings.TrimSpace(node.Number) != "" {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("BlindTransfer: sending REFER for number %s", node.Number), "info")
	} else {
		ex.emitNodeActionLog(node, instanceID,
			fmt.Sprintf("BlindTransfer: sending REFER to %s", rawURI), "info")
	}

	// 6. Refer 호출
	if err := r.Refer(ctx, referTo); err != nil {
		return fmt.Errorf("BlindTransfer: REFER failed: %w", err)
	}

	// 7. 성공 로그
	successMessage := fmt.Sprintf("BlindTransfer succeeded (Refer-To: %s)", rawURI)
	if strings.TrimSpace(node.Number) != "" {
		successMessage = fmt.Sprintf("BlindTransfer succeeded (number %s -> %s)", node.Number, rawURI)
	}
	ex.emitNodeActionLog(node, instanceID, successMessage, "info",
		WithSIPMessage("sent", "REFER", 202, "", "", rawURI))

	// 8. 즉시 BYE 전송 (5초 타임아웃)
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
		err = dialog.ReferOptions(ctx, transfer.referTo, diago.ReferClientOptions{OnNotify: onNotify})
	case referServerTransferDialog:
		err = dialog.ReferOptions(ctx, transfer.referTo, diago.ReferServerOptions{OnNotify: onNotify})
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
			return fmt.Errorf("MuteTransfer: final NOTIFY timeout after %v", notifyTimeout)
		}
		return err
	}
	return nil
}

// executeWaitSIPEvent는 SessionStore SIP 이벤트 버스에서 특정 이벤트를 블로킹 대기한다
func (ex *Executor) executeWaitSIPEvent(ctx context.Context, instanceID string, node *GraphNode, eventType eventhandler.SIPEventType, timeout time.Duration) error {
	callID := callIDOrDefault(node)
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
			return fmt.Errorf("%s event timeout after %v", eventType, timeout)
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
