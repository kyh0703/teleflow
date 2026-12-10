package diago

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
	"github.com/google/uuid"
	"teleflow/internal/core/execution/ports"
)

const correlationHeader = "X-TeleFlow-Correlation-ID"

const (
	EventNodeState     = "scenario:node-state"
	EventInstanceState = "scenario:instance-state"
	EventActionLog     = "scenario:action-log"
	EventStarted       = "scenario:started"
	EventCompleted     = "scenario:completed"
	EventFailed        = "scenario:failed"
	EventStopped       = "scenario:stopped"
)

const (
	NodeStatePending   = "pending"
	NodeStateRunning   = "running"
	NodeStateCompleted = "completed"
	NodeStateFailed    = "failed"
)

type EventEmitter = ports.EventEmitter

type NodeStateEvent struct {
	NodeID        string
	PreviousState string
	NewState      string
	Timestamp     int64
}

func (p NodeStateEvent) Map() map[string]interface{} {
	return map[string]interface{}{
		"nodeId":        p.NodeID,
		"previousState": p.PreviousState,
		"newState":      p.NewState,
		"timestamp":     p.Timestamp,
	}
}

type InstanceStateEvent struct {
	InstanceID    string
	Phase         string
	PreviousState string
	NewState      string
	Timestamp     int64
}

func (p InstanceStateEvent) Map() map[string]interface{} {
	return map[string]interface{}{
		"instanceId":    p.InstanceID,
		"phase":         p.Phase,
		"previousState": p.PreviousState,
		"newState":      p.NewState,
		"timestamp":     p.Timestamp,
	}
}

type SIPMessageDetail struct {
	Direction    string
	MessageType  string
	Method       string
	ResponseCode int
	ReasonPhrase string
	CSeq         *uint32
	Branch       string
	InDialog     bool
	CallID       string
	From         string
	To           string
	FromTag      string
	ToTag        string
	AudioCodecs  string
	Note         string
	Raw          string
	Rewritten    bool
	Unparsed     bool

	correlationToken string
	routingHeaders   map[string]ports.RoutingHeaderValue
	natRegister      *ports.NATRegisterTrace
	audioDirection   string
	transferToken    string
	referTarget      string
	replaces         diago.Replaces
	referStatus      int
	referEventID     *uint32
	prackWire        bool
	supported100rel  bool
	require100rel    bool
	hasSDP           bool
	rseq             uint32
	rack             diago.ReliableAck
	sessionTimerWire bool
	sessionTimer     diago.SessionTimerHeaders
	sessionExpired   bool
}

func (p SIPMessageDetail) Map() map[string]interface{} {
	data := map[string]interface{}{
		"direction": p.Direction,
	}
	if p.MessageType != "" {
		data["messageType"] = p.MessageType
	}
	if p.Method != "" {
		data["method"] = p.Method
	}
	if p.ResponseCode != 0 {
		data["responseCode"] = p.ResponseCode
	}
	if p.ReasonPhrase != "" {
		data["reasonPhrase"] = p.ReasonPhrase
	}
	if p.CallID != "" {
		data["callId"] = p.CallID
	}
	if p.prackWire {
		data["require100rel"] = p.require100rel
		if p.MessageType == "request" {
			data["supported100rel"] = p.supported100rel
		}
	}
	if p.sessionTimerWire {
		data["sessionExpiresPresent"] = p.sessionTimer.ExpiresPresent
		data["minSEPresent"] = p.sessionTimer.MinimumPresent
		data["supportsTimer"] = p.sessionTimer.SupportsTimer
		data["requiresTimer"] = p.sessionTimer.RequiresTimer
		if p.sessionTimer.ExpiresValid {
			data["sessionExpires"] = p.sessionTimer.Expires
		}
		if p.sessionTimer.Refresher != "" {
			data["sessionRefresher"] = p.sessionTimer.Refresher
		}
		if p.sessionTimer.MinimumValid {
			data["minSE"] = p.sessionTimer.Minimum
		}
		if p.sessionExpired {
			data["sessionExpired"] = true
		}
	}
	if p.rseq != 0 {
		data["rseq"] = p.rseq
	}
	if p.hasSDP || p.require100rel && p.MessageType == "response" {
		data["hasSDP"] = p.hasSDP
	}
	if p.rack.RSeq != 0 {
		data["rackRSeq"] = p.rack.RSeq
		data["rackCSeq"] = p.rack.CSeq
		data["rackMethod"] = string(p.rack.Method)
	}
	if p.correlationToken != "" {
		data["correlationToken"] = p.correlationToken
	}
	if p.routingHeaders != nil {
		data["routingHeaders"] = p.routingHeaders
	}
	if p.natRegister != nil {
		data["natRegister"] = *p.natRegister
	}
	if p.transferToken != "" {
		data["transferToken"] = p.transferToken
	}
	if p.referTarget != "" {
		data["referTarget"] = p.referTarget
	}
	if p.replaces.CallID != "" {
		data["replacesCallId"] = p.replaces.CallID
		data["replacesFromTag"] = p.replaces.FromTag
		data["replacesToTag"] = p.replaces.ToTag
	}
	if p.referStatus != 0 {
		data["referStatus"] = p.referStatus
		if p.referEventID != nil {
			data["referEventId"] = *p.referEventID
		}
	}
	if p.CSeq != nil {
		data["cseq"] = *p.CSeq
	}
	if p.Branch != "" {
		data["branch"] = p.Branch
	}
	if p.InDialog {
		data["inDialog"] = true
	}
	if p.From != "" {
		data["from"] = p.From
	}
	if p.To != "" {
		data["to"] = p.To
	}
	if p.FromTag != "" {
		data["fromTag"] = p.FromTag
	}
	if p.ToTag != "" {
		data["toTag"] = p.ToTag
	}
	if p.Note != "" {
		data["note"] = p.Note
	}
	if p.AudioCodecs != "" {
		data["audioCodecs"] = p.AudioCodecs
	}
	if p.audioDirection != "" {
		data["audioDirection"] = p.audioDirection
	}
	if p.Raw != "" {
		data["raw"] = p.Raw
	}
	if p.Rewritten {
		data["rewritten"] = true
	}
	if p.Unparsed {
		data["unparsed"] = true
	}
	return data
}

type ActionLogEvent struct {
	NodeID        string
	InstanceID    string
	Message       string
	Level         string
	Source        string
	Timestamp     int64
	Sequence      int64
	ScenarioName  string
	InstanceLabel string
	CallID        string
	SIPMessage    *SIPMessageDetail

	scenarioCleanup bool
	ringGroupSend   ringGroupSendStamp
	prackSend       ringGroupSendStamp
	sessionSend     ringGroupSendStamp
}

func (p ActionLogEvent) Map() map[string]interface{} {
	data := map[string]interface{}{
		"nodeId":     p.NodeID,
		"instanceId": p.InstanceID,
		"message":    p.Message,
		"level":      p.Level,
		"source":     p.Source,
		"timestamp":  p.Timestamp,
		"sequence":   p.Sequence,
	}
	if p.ScenarioName != "" {
		data["scenarioName"] = p.ScenarioName
	}
	if p.InstanceLabel != "" {
		data["instanceLabel"] = p.InstanceLabel
	}
	if p.CallID != "" {
		data["callId"] = p.CallID
	}
	if p.scenarioCleanup {
		data["scenarioCleanup"] = true
	}
	if p.ringGroupSend.sequence != 0 {
		data["ringGroupSendSequence"] = p.ringGroupSend.sequence
		data["ringGroupSendTimestamp"] = p.ringGroupSend.at
	}
	if p.prackSend.sequence != 0 {
		data["prackSIPSequence"] = p.prackSend.sequence
		data["prackSIPTimestamp"] = p.prackSend.at
	}
	if p.sessionSend.sequence != 0 {
		data["sessionSIPSequence"] = p.sessionSend.sequence
		data["sessionSIPTimestamp"] = p.sessionSend.at
	}
	if p.SIPMessage != nil {
		data["sipMessage"] = p.SIPMessage.Map()
	}
	return data
}

type ScenarioLifecycleEvent struct {
	ScenarioID string
	Error      string
	Timestamp  int64
}

func (p ScenarioLifecycleEvent) Map() map[string]interface{} {
	data := map[string]interface{}{
		"timestamp": p.Timestamp,
	}
	if p.ScenarioID != "" {
		data["scenarioId"] = p.ScenarioID
	}
	if p.Error != "" {
		data["error"] = p.Error
	}
	return data
}

func (e *Engine) emitNodeState(nodeID, prevState, newState string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventNodeState, NodeStateEvent{
		NodeID:        nodeID,
		PreviousState: prevState,
		NewState:      newState,
		Timestamp:     time.Now().UnixMilli(),
	}.Map())
}

func (e *Engine) emitInstanceState(instanceID, phase, prevState, newState string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventInstanceState, InstanceStateEvent{
		InstanceID:    instanceID,
		Phase:         phase,
		PreviousState: prevState,
		NewState:      newState,
		Timestamp:     time.Now().UnixMilli(),
	}.Map())
}

type ActionLogOption func(data *ActionLogEvent)

func WithCallID(callID string) ActionLogOption {
	return func(data *ActionLogEvent) {
		if callID == "" {
			return
		}

		data.CallID = callID

		if data.SIPMessage != nil && data.SIPMessage.CallID == "" {
			data.SIPMessage.CallID = callID
		}
	}
}

func WithSIPMessageCallID(callID string) ActionLogOption {
	return func(data *ActionLogEvent) {
		if callID == "" {
			return
		}

		if data.SIPMessage != nil {
			data.SIPMessage.CallID = callID
		}
	}
}

func WithSIPMessage(direction, method string, responseCode int, callID, from, to string, note ...string) ActionLogOption {
	return func(data *ActionLogEvent) {
		msg := &SIPMessageDetail{
			Direction:    direction,
			Method:       method,
			ResponseCode: responseCode,
			CallID:       callID,
			From:         from,
			To:           to,
		}
		if len(note) > 0 && note[0] != "" {
			msg.Note = note[0]
		}
		data.SIPMessage = msg
	}
}

const rewrittenTraceCopy = "rewritten"

func WithSIPTraceMessage(direction string, msg sip.Message, rawMessage ...string) ActionLogOption {
	return withSIPMessageDetail(direction, msg, true, rawMessage...)
}

func withSIPMessageDetail(direction string, msg sip.Message, wire bool, rawMessage ...string) ActionLogOption {
	return func(data *ActionLogEvent) {
		detail := &SIPMessageDetail{Direction: direction}
		if len(rawMessage) > 0 && rawMessage[0] != "" {
			detail.Raw = redactSDESKeys(rawMessage[0])
			detail.Rewritten = len(rawMessage) > 1 && rawMessage[1] == rewrittenTraceCopy
		}
		if msg == nil {
			detail.Unparsed = true
			data.SIPMessage = detail
			return
		}

		if callID := msg.CallID(); callID != nil && callID.Value() != "" {
			detail.CallID = callID.Value()
		}
		if cseq := msg.CSeq(); cseq != nil {
			detail.CSeq = &cseq.SeqNo
		}
		if via := msg.Via(); via != nil {
			detail.Branch, _ = via.Params.Get("branch")
		}

		if from := msg.From(); from != nil {
			detail.From = from.Address.User
			detail.FromTag, _ = from.Params.Get("tag")
		}
		to := msg.To()
		var toTagged bool
		if to != nil {
			detail.ToTag, toTagged = sipTraceTag(to.Params)
		}

		switch m := msg.(type) {
		case *sip.Request:
			detail.MessageType = "request"
			detail.Method = string(m.Method)
			detail.To = m.Recipient.User
			detail.InDialog = toTagged
			if wire {
				detail.addTransferWireFields(m, to != nil && !toTagged)
				switch m.Method {
				case sip.INVITE:
					detail.prackWire = true
					detail.supported100rel = diago.Has100rel(m, "Supported")
					detail.require100rel = diago.Has100rel(m, "Require")
				case sip.PRACK:
					detail.rack, _ = diago.ParseReliableAck(m)
				}
			}
			detail.AudioCodecs, detail.audioDirection = sipTraceAudioSDP(&m.MessageData, wire && m.Method == sip.INVITE)
		case *sip.Response:
			detail.MessageType = "response"
			detail.ResponseCode = m.StatusCode
			detail.ReasonPhrase = m.Reason
			if cseq := m.CSeq(); cseq != nil {
				detail.Method = string(cseq.MethodName)
			}
			if to != nil {
				detail.To = to.Address.User
			}
			if wire && detail.Method == string(sip.INVITE) && m.StatusCode > sip.StatusTrying && m.IsProvisional() {
				detail.prackWire = true
				detail.require100rel = diago.Has100rel(m, "Require")
				detail.rseq, _ = diago.ReliableSequence(m)
				detail.hasSDP = detail.require100rel && diago.HasSDP(m)
			}
			detail.AudioCodecs, detail.audioDirection = sipTraceAudioSDP(&m.MessageData, wire && detail.Method == string(sip.INVITE))
		}

		if wire {
			detail.sessionTimerWire = true
			detail.sessionTimer = diago.ParseSessionTimerHeaders(msg)
			detail.sessionExpired = diago.IsSessionTimerExpired(msg)
		}

		data.SIPMessage = detail
	}
}

func sipTraceTag(params sip.HeaderParams) (string, bool) {
	for _, param := range params {
		if strings.EqualFold(param.K, "tag") {
			return param.V, true
		}
	}
	return "", false
}

func (p *SIPMessageDetail) addTransferWireFields(req *sip.Request, initial bool) {
	switch req.Method {
	case sip.INVITE:
		if initial {
			p.correlationToken = inviteCorrelationToken(req)
			if replaces, _, err := diago.InviteReplaces(req); err == nil {
				p.replaces = replaces
			}
		}
	case sip.REFER:
		uri, err := diago.ReferToURI(req)
		if err == nil {
			p.referTarget = uri.User
			if replaces, _, err := diago.ReferReplaces(uri); err == nil {
				p.transferToken = diago.ReferCorrelationToken(uri)
				p.replaces = replaces
			}
		}
	case sip.NOTIFY:
		if status, id, ok := diago.FinalReferNotify(req); ok {
			p.referStatus, p.referEventID = status, id
		}
	}
}

func inviteCorrelationToken(request *sip.Request) string {
	var marker sip.Header
	for _, header := range request.Headers() {
		if !strings.EqualFold(header.Name(), correlationHeader) {
			continue
		}
		if marker != nil {
			return ""
		}
		marker = header
	}
	if marker == nil {
		return ""
	}
	value := marker.Value()
	if len(value) != 36 || uuid.Validate(value) != nil {
		return ""
	}
	return value
}

func (e *Engine) actionLogContext(instanceID string) (string, string) {
	e.mu.Lock()
	defer e.mu.Unlock()

	scenarioName := e.scenarioName
	if instanceID == "" || e.instanceLabels == nil {
		return scenarioName, ""
	}

	return scenarioName, e.instanceLabels[instanceID]
}

func (e *Engine) nextActionLogSequence() int64 {
	if sequence, ok := ports.LogSequence(e.ctx); ok {
		return sequence
	}
	return int64(e.logSequence.Add(1))
}

func (e *Engine) emitActionLog(nodeID, instanceID, message, level string, opts ...ActionLogOption) {
	if e.emitter == nil {
		return
	}

	scenarioName, instanceLabel := e.actionLogContext(instanceID)
	data := &ActionLogEvent{
		NodeID:        nodeID,
		InstanceID:    instanceID,
		Message:       redactSDESKeys(message),
		Level:         level,
		Source:        "action",
		Timestamp:     time.Now().UnixMilli(),
		Sequence:      e.nextActionLogSequence(),
		ScenarioName:  scenarioName,
		InstanceLabel: instanceLabel,
	}

	for _, opt := range opts {
		opt(data)
	}

	e.emitter.Emit(EventActionLog, data.Map())
}

func (e *Engine) emitScenarioStarted(scenarioID, flowData string) {
	if e.emitter == nil {
		return
	}

	digest := sha256.Sum256([]byte(flowData))
	e.emitter.Emit(EventStarted, map[string]any{
		"scenarioId": scenarioID, "timestamp": time.Now().UnixMilli(), "scenarioRevision": hex.EncodeToString(digest[:]),
	})
}

func (e *Engine) emitScenarioCompleted(scenarioID string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventCompleted, ScenarioLifecycleEvent{
		ScenarioID: scenarioID,
		Timestamp:  time.Now().UnixMilli(),
	}.Map())
}

func (e *Engine) emitScenarioFailed(errMsg string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventFailed, ScenarioLifecycleEvent{
		Error:     redactSDESKeys(errMsg),
		Timestamp: time.Now().UnixMilli(),
	}.Map())
}

func (e *Engine) emitScenarioStopped() {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventStopped, ScenarioLifecycleEvent{
		Timestamp: time.Now().UnixMilli(),
	}.Map())
}
