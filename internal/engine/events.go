package engine

import (
	"context"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/wailsapp/wails/v3/pkg/application"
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

type WailsEventEmitter struct {
	ctx context.Context
}

func (we *WailsEventEmitter) Emit(eventName string, data map[string]interface{}) {
	if we.ctx == nil {
		return
	}

	app := application.Get()
	if app != nil {
		app.Event.Emit(eventName, data)
	}
}

func (e *Engine) emitNodeState(nodeID, prevState, newState string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventNodeState, map[string]interface{}{
		"nodeId":        nodeID,
		"previousState": prevState,
		"newState":      newState,
		"timestamp":     time.Now().UnixMilli(),
	})
}

func (e *Engine) emitInstanceState(instanceID, phase, prevState, newState string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventInstanceState, map[string]interface{}{
		"instanceId":    instanceID,
		"phase":         phase,
		"previousState": prevState,
		"newState":      newState,
		"timestamp":     time.Now().UnixMilli(),
	})
}

type ActionLogOption func(data map[string]interface{})

func WithCallID(callID string) ActionLogOption {
	return func(data map[string]interface{}) {
		if callID == "" {
			return
		}

		data["callId"] = callID

		if sipMessage, ok := data["sipMessage"].(map[string]interface{}); ok {
			existing, _ := sipMessage["callId"].(string)
			if existing == "" {
				sipMessage["callId"] = callID
			}
		}
	}
}

func WithSIPMessageCallID(callID string) ActionLogOption {
	return func(data map[string]interface{}) {
		if callID == "" {
			return
		}

		if sipMessage, ok := data["sipMessage"].(map[string]interface{}); ok {
			sipMessage["callId"] = callID
		}
	}
}

func WithSIPMessage(direction, method string, responseCode int, callID, from, to string, note ...string) ActionLogOption {
	return func(data map[string]interface{}) {
		msg := map[string]interface{}{
			"direction":    direction,
			"method":       method,
			"responseCode": responseCode,
			"callId":       callID,
			"from":         from,
			"to":           to,
		}
		if len(note) > 0 && note[0] != "" {
			msg["note"] = note[0]
		}
		data["sipMessage"] = msg
	}
}

func WithSIPTraceMessage(direction string, msg sip.Message, rawMessage ...string) ActionLogOption {
	return func(data map[string]interface{}) {
		detail := map[string]interface{}{
			"direction": direction,
		}
		if len(rawMessage) > 0 && rawMessage[0] != "" {
			detail["raw"] = rawMessage[0]
		}

		if callID := msg.CallID(); callID != nil && callID.Value() != "" {
			detail["callId"] = callID.Value()
		}

		if from := msg.From(); from != nil {
			detail["from"] = from.Address.User
		}

		switch m := msg.(type) {
		case *sip.Request:
			detail["messageType"] = "request"
			detail["method"] = string(m.Method)
			detail["to"] = m.Recipient.User
		case *sip.Response:
			detail["messageType"] = "response"
			detail["responseCode"] = m.StatusCode
			detail["reasonPhrase"] = m.Reason
			if cseq := m.CSeq(); cseq != nil {
				detail["method"] = string(cseq.MethodName)
			}
			if to := msg.To(); to != nil {
				detail["to"] = to.Address.User
			}
		}

		data["sipMessage"] = detail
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
	data := map[string]interface{}{
		"nodeId":     nodeID,
		"instanceId": instanceID,
		"message":    message,
		"level":      level,
		"source":     "action",
		"timestamp":  time.Now().UnixMilli(),
		"sequence":   e.nextActionLogSequence(),
	}
	if scenarioName != "" {
		data["scenarioName"] = scenarioName
	}
	if instanceLabel != "" {
		data["instanceLabel"] = instanceLabel
	}

	for _, opt := range opts {
		opt(data)
	}

	e.emitter.Emit(EventActionLog, data)
}

func (e *Engine) emitScenarioStarted(scenarioID string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventStarted, map[string]interface{}{
		"scenarioId": scenarioID,
		"timestamp":  time.Now().UnixMilli(),
	})
}

func (e *Engine) emitScenarioCompleted(scenarioID string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventCompleted, map[string]interface{}{
		"scenarioId": scenarioID,
		"timestamp":  time.Now().UnixMilli(),
	})
}

func (e *Engine) emitScenarioFailed(errMsg string) {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventFailed, map[string]interface{}{
		"error":     errMsg,
		"timestamp": time.Now().UnixMilli(),
	})
}

func (e *Engine) emitScenarioStopped() {
	if e.emitter == nil {
		return
	}

	e.emitter.Emit(EventStopped, map[string]interface{}{
		"timestamp": time.Now().UnixMilli(),
	})
}
