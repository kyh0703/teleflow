package diago

import (
	"crypto/sha256"
	"encoding/hex"
	"net/netip"
	"strings"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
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
	SourceAddr      string
	DestinationAddr string
	Transport       string
	Direction       string
	MessageType     string
	Method          string
	ResponseCode    int
	ReasonPhrase    string
	CSeq            *uint32
	Branch          string
	InDialog        bool
	CallID          string
	From            string
	To              string
	FromTag         string
	ToTag           string
	AudioCodecs     string
	Note            string
	Raw             string
	Rewritten       bool
	Unparsed        bool

	timestampMicros            int64
	route                      sipTraceRoute
	transferHeaders            map[string]any
	routingHeaders             map[string]ports.RoutingHeaderValue
	natRegister                *ports.NATRegisterTrace
	contactAddr                string
	registrationContacts       []map[string]any
	registrationExpires        *uint32
	registrationExpiresInvalid bool
	registrationMinExpires     *uint32
	registrationRetryAfter     *uint32
	viaAddr                    string
	viaReceived                string
	viaRport                   string
	reasonProtocol             string
	reasonCause                int
	reasonText                 string
	dtmfInfo                   bool
	audioDirection             string
	sdpAudioAddr               string
	prackWire                  bool
	supported100rel            bool
	require100rel              bool
	hasSDP                     bool
	rseq                       uint32
	rack                       diago.ReliableAck
	sessionTimerWire           bool
	sessionTimer               diago.SessionTimerHeaders
	sessionExpired             bool
}

func traceSocketAddress(value string) string {
	addr, err := netip.ParseAddrPort(value)
	if err != nil || addr.Port() == 0 || addr.Addr().Unmap().IsUnspecified() {
		return ""
	}
	return value
}

func (p *SIPMessageDetail) setSocket(socket sip.SocketInfo) {
	p.Transport = strings.ToUpper(socket.Transport)
	p.SourceAddr, p.DestinationAddr = traceSocketAddress(socket.LocalAddr), traceSocketAddress(socket.RemoteAddr)
	if p.Direction == "received" {
		p.SourceAddr, p.DestinationAddr = p.DestinationAddr, p.SourceAddr
	}
}

func (p SIPMessageDetail) Map() map[string]interface{} {
	data := map[string]interface{}{
		"direction": p.Direction,
	}
	if p.SourceAddr != "" {
		data["sourceAddr"] = p.SourceAddr
	}
	if p.DestinationAddr != "" {
		data["destinationAddr"] = p.DestinationAddr
	}
	if p.Transport != "" {
		data["transport"] = p.Transport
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
	if p.timestampMicros != 0 {
		data["timestampMicros"] = p.timestampMicros
	}
	if p.route.kind != "" {
		data["routeKind"] = p.route.kind
	}
	if p.route.pbxID != "" {
		data["pbxId"] = p.route.pbxID
	}
	if p.route.pool {
		data["pool"] = true
	}
	for key, value := range p.transferHeaders {
		data[key] = value
	}
	if p.routingHeaders != nil {
		data["routingHeaders"] = p.routingHeaders
	}
	if p.natRegister != nil {
		data["natRegister"] = *p.natRegister
	}
	if p.contactAddr != "" {
		data["contactAddr"] = p.contactAddr
	}
	if p.registrationContacts != nil {
		data["registrationContacts"] = p.registrationContacts
	}
	if p.registrationExpires != nil {
		data["registrationExpires"] = *p.registrationExpires
	}
	if p.registrationExpiresInvalid {
		data["registrationExpiresInvalid"] = true
	}
	if p.registrationMinExpires != nil {
		data["registrationMinExpires"] = *p.registrationMinExpires
	}
	if p.registrationRetryAfter != nil {
		data["registrationRetryAfter"] = *p.registrationRetryAfter
	}
	if p.viaAddr != "" {
		data["viaAddr"] = p.viaAddr
	}
	if p.viaReceived != "" {
		data["viaReceived"] = p.viaReceived
	}
	if p.viaRport != "" {
		data["viaRport"] = p.viaRport
	}
	if p.reasonCause != 0 {
		data["reasonProtocol"] = p.reasonProtocol
		data["reasonCause"] = p.reasonCause
		if p.reasonText != "" {
			data["reasonText"] = p.reasonText
		}
	}
	if p.dtmfInfo {
		data["dtmfInfo"] = true
	}
	if p.sdpAudioAddr != "" {
		data["sdpAudioAddr"] = p.sdpAudioAddr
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

	negotiatedAudio map[string]any
	sipCallID       string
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
	if p.sipCallID != "" {
		data["sipCallId"] = p.sipCallID
	}
	if p.negotiatedAudio != nil {
		data["negotiatedAudio"] = p.negotiatedAudio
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

func WithSIPTraceMessage(direction string, msg sip.Message, rawMessage ...string) ActionLogOption {
	return withSIPMessageDetail(direction, msg, true, rawMessage...)
}

func withSIPMessageDetail(direction string, msg sip.Message, wire bool, rawMessage ...string) ActionLogOption {
	return func(data *ActionLogEvent) {
		detail := &SIPMessageDetail{Direction: direction}
		if len(rawMessage) > 0 && rawMessage[0] != "" {
			raw := rawMessage[0]
			if strings.HasPrefix(strings.TrimLeft(raw, "\r\n"), "INFO ") {
				for _, separator := range []string{"\r\n\r\n", "\n\n"} {
					if headers, body, found := strings.Cut(raw, separator); found && body != "" {
						raw = headers + separator + "[redacted]"
						break
					}
				}
			}
			if sensitiveReasonLine.MatchString(raw) {
				raw = sensitiveReasonLine.ReplaceAllString(raw, "Reason: [redacted]")
			}
			if sensitiveTransferLine.MatchString(raw) {
				raw = sensitiveTransferLine.ReplaceAllString(raw, "${1}: [redacted]")
			}
			detail.Raw = redactSIPSecrets(raw)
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
		via := msg.Via()
		if via != nil {
			detail.Branch, _ = via.Params.Get("branch")
		}

		if from := msg.From(); from != nil {
			detail.From = from.Address.User
			detail.FromTag, _ = sipTraceTag(from.Params)
		}
		to := msg.To()
		var toTagged bool
		if to != nil {
			detail.ToTag, toTagged = sipTraceTag(to.Params)
		}

		var parsed *sip.MessageData
		switch m := msg.(type) {
		case *sip.Request:
			parsed = &m.MessageData
			detail.MessageType = "request"
			detail.Method = string(m.Method)
			detail.To = m.Recipient.User
			detail.InDialog = toTagged
			if wire {
				switch m.Method {
				case sip.INVITE:
					detail.prackWire = true
					detail.supported100rel = diago.Has100rel(m, "Supported")
					detail.require100rel = diago.Has100rel(m, "Require")
				case sip.PRACK:
					detail.rack, _ = diago.ParseReliableAck(m)
				}
			}
		case *sip.Response:
			parsed = &m.MessageData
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
		}

		if detail.Method == string(sip.REGISTER) && to != nil {
			detail.To = to.Address.User
		}
		detail.AudioCodecs, detail.audioDirection, detail.sdpAudioAddr = sipTraceAudioFields(parsed, wire && detail.Method == string(sip.INVITE), wire)
		if wire {
			detail.addHeaderEvidence(parsed, via)
			detail.transferHeaders = SIPTransferHeaders(msg)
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

func (e *Engine) actionLogContext(instanceID string) (string, instanceLog, *poolLoadMeter) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.scenarioName, e.instanceLogs[instanceID], e.pools[instanceID].meter
}

func (e *Engine) nextActionLogSequence() int64 {
	if sequence, ok := ports.LogSequence(e.ctx); ok {
		return sequence
	}
	return int64(e.logSequence.Add(1))
}

func (e *Engine) emitActionLog(nodeID, instanceID, message, level string, opts ...ActionLogOption) {
	e.emitActionLogAt(time.Now(), nodeID, instanceID, message, level, opts...)
}

func (e *Engine) emitActionLogAt(observed time.Time, nodeID, instanceID, message, level string, opts ...ActionLogOption) {
	scenarioName, instance, meter := e.actionLogContext(instanceID)
	if e.emitter == nil && meter == nil {
		return
	}
	data := &ActionLogEvent{
		NodeID:        nodeID,
		InstanceID:    instanceID,
		Message:       redactSIPSecrets(message),
		Level:         level,
		Source:        "action",
		Timestamp:     observed.UnixMilli(),
		Sequence:      e.nextActionLogSequence(),
		ScenarioName:  scenarioName,
		InstanceLabel: instance.label,
	}

	for _, opt := range opts {
		opt(data)
	}
	if data.Source == "sip" && data.SIPMessage != nil {
		data.SIPMessage.route = instance.route
		data.SIPMessage.timestampMicros = observed.UnixMicro()
	}

	payload := data.Map()
	if meter != nil && data.Source == "sip" {
		meter.observe(EventActionLog, payload)
	}
	if e.emitter != nil {
		e.emitter.Emit(EventActionLog, payload)
	}
}

func (e *Engine) emitDialogSelected(instanceID string, dialog *sipgo.Dialog) {
	if e.emitter == nil || dialog == nil || dialog.InviteResponse == nil {
		return
	}
	res := dialog.InviteResponse
	from, to, id, cseq := res.From(), res.To(), res.CallID(), res.CSeq()
	if !res.IsSuccess() || from == nil || to == nil || id == nil || cseq == nil {
		return
	}
	e.emitter.Emit(ports.EventDialogSelected, map[string]any{
		"dialogSelected": true, "instanceId": instanceID, "sipCallId": id.Value(),
		"sipFromTag": from.Params.GetOr("tag", ""), "sipToTag": to.Params.GetOr("tag", ""), "sipInviteCSeq": cseq.SeqNo,
	})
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
		Error:     redactSIPSecrets(errMsg),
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
