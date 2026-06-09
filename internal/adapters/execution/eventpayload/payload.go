package eventpayload

import "teleflow/internal/core/execution/ports"

func Payload(event ports.Event) (string, map[string]interface{}) {
	if event == nil {
		return "", nil
	}

	switch data := event.(type) {
	case ports.NodeStateEvent:
		return string(data.Name()), map[string]interface{}{
			"nodeId":        data.NodeID,
			"previousState": string(data.PreviousState),
			"newState":      string(data.NewState),
			"timestamp":     data.Timestamp,
		}
	case ports.InstanceStateEvent:
		return string(data.Name()), map[string]interface{}{
			"instanceId":    data.InstanceID,
			"phase":         data.Phase,
			"previousState": string(data.PreviousState),
			"newState":      string(data.NewState),
			"timestamp":     data.Timestamp,
		}
	case ports.ActionLogEvent:
		payload := map[string]interface{}{
			"nodeId":     data.NodeID,
			"instanceId": data.InstanceID,
			"message":    data.Message,
			"level":      data.Level,
			"source":     data.Source,
			"timestamp":  data.Timestamp,
			"sequence":   data.Sequence,
		}
		if data.ScenarioName != "" {
			payload["scenarioName"] = data.ScenarioName
		}
		if data.InstanceLabel != "" {
			payload["instanceLabel"] = data.InstanceLabel
		}
		if data.CallID != "" {
			payload["callId"] = data.CallID
		}
		if data.SIPMessage != nil {
			payload["sipMessage"] = SIPMessagePayload(*data.SIPMessage)
		}
		return string(data.Name()), payload
	case ports.ScenarioLifecycleEvent:
		payload := map[string]interface{}{
			"timestamp": data.Timestamp,
		}
		if data.ScenarioID != "" {
			payload["scenarioId"] = data.ScenarioID
		}
		if data.Error != "" {
			payload["error"] = data.Error
		}
		return string(data.Name()), payload
	default:
		return string(event.Name()), map[string]interface{}{}
	}
}

func SIPMessagePayload(msg ports.SIPMessageDetail) map[string]interface{} {
	data := map[string]interface{}{
		"direction": msg.Direction,
	}
	if msg.MessageType != "" {
		data["messageType"] = msg.MessageType
	}
	if msg.Method != "" {
		data["method"] = msg.Method
	}
	if msg.ResponseCode != 0 {
		data["responseCode"] = msg.ResponseCode
	}
	if msg.ReasonPhrase != "" {
		data["reasonPhrase"] = msg.ReasonPhrase
	}
	if msg.CallID != "" {
		data["callId"] = msg.CallID
	}
	if msg.From != "" {
		data["from"] = msg.From
	}
	if msg.To != "" {
		data["to"] = msg.To
	}
	if msg.Note != "" {
		data["note"] = msg.Note
	}
	if msg.Raw != "" {
		data["raw"] = msg.Raw
	}
	return data
}
