package diago

import (
	"time"

	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/ports"
)

const (
	EventNodeState     = string(ports.EventNodeState)
	EventInstanceState = string(ports.EventInstanceState)
	EventActionLog     = string(ports.EventActionLog)
	EventStarted       = string(ports.EventStarted)
	EventCompleted     = string(ports.EventCompleted)
	EventFailed        = string(ports.EventFailed)
	EventStopped       = string(ports.EventStopped)
)

const (
	NodeStatePending   = ports.NodeStatePending
	NodeStateRunning   = ports.NodeStateRunning
	NodeStateCompleted = ports.NodeStateCompleted
	NodeStateFailed    = ports.NodeStateFailed
)

type EventEmitter = ports.EventEmitter
type NodeStateEvent = ports.NodeStateEvent
type InstanceStateEvent = ports.InstanceStateEvent
type SIPMessageDetail = ports.SIPMessageDetail
type ActionLogEvent = ports.ActionLogEvent
type ScenarioLifecycleEvent = ports.ScenarioLifecycleEvent

func (e *Engine) emitNodeState(nodeID string, prevState, newState ports.NodeState) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(NodeStateEvent{
		NodeID:        nodeID,
		PreviousState: prevState,
		NewState:      newState,
		Timestamp:     time.Now().UnixMilli(),
	})
}

func (e *Engine) emitInstanceState(instanceID, phase string, prevState, newState ports.NodeState) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(InstanceStateEvent{
		InstanceID:    instanceID,
		Phase:         phase,
		PreviousState: prevState,
		NewState:      newState,
		Timestamp:     time.Now().UnixMilli(),
	})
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

	e.emitter.Emit(*data)
}

func (e *Engine) emitScenarioStarted(scenarioID string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(ScenarioLifecycleEvent{
		Event:      ports.EventStarted,
		ScenarioID: scenarioID,
		Timestamp:  time.Now().UnixMilli(),
	})
}

func (e *Engine) emitScenarioCompleted(scenarioID string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(ScenarioLifecycleEvent{
		Event:      ports.EventCompleted,
		ScenarioID: scenarioID,
		Timestamp:  time.Now().UnixMilli(),
	})
}

func (e *Engine) emitScenarioFailed(errMsg string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(ScenarioLifecycleEvent{
		Event:     ports.EventFailed,
		Error:     errMsg,
		Timestamp: time.Now().UnixMilli(),
	})
}

func (e *Engine) emitScenarioStopped() {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(ScenarioLifecycleEvent{
		Event:     ports.EventStopped,
		Timestamp: time.Now().UnixMilli(),
	})
}
