package engine

import (
	"time"

	"github.com/emiago/sipgo/sip"
)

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

type EventEmitter interface {
	Emit(eventName string, data map[string]interface{})
}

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
	CallID       string
	From         string
	To           string
	Note         string
	Raw          string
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
	if p.From != "" {
		data["from"] = p.From
	}
	if p.To != "" {
		data["to"] = p.To
	}
	if p.Note != "" {
		data["note"] = p.Note
	}
	if p.Raw != "" {
		data["raw"] = p.Raw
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

func WithSIPTraceMessage(direction string, msg sip.Message, rawMessage ...string) ActionLogOption {
	return func(data *ActionLogEvent) {
		detail := &SIPMessageDetail{Direction: direction}
		if len(rawMessage) > 0 && rawMessage[0] != "" {
			detail.Raw = rawMessage[0]
		}

		if callID := msg.CallID(); callID != nil && callID.Value() != "" {
			detail.CallID = callID.Value()
		}

		if from := msg.From(); from != nil {
			detail.From = from.Address.User
		}

		switch m := msg.(type) {
		case *sip.Request:
			detail.MessageType = "request"
			detail.Method = string(m.Method)
			detail.To = m.Recipient.User
		case *sip.Response:
			detail.MessageType = "response"
			detail.ResponseCode = m.StatusCode
			detail.ReasonPhrase = m.Reason
			if cseq := m.CSeq(); cseq != nil {
				detail.Method = string(cseq.MethodName)
			}
			if to := msg.To(); to != nil {
				detail.To = to.Address.User
			}
		}

		data.SIPMessage = detail
	}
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
		Message:       message,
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

func (e *Engine) emitScenarioStarted(scenarioID string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventStarted, ScenarioLifecycleEvent{
		ScenarioID: scenarioID,
		Timestamp:  time.Now().UnixMilli(),
	}.Map())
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
		Error:     errMsg,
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
