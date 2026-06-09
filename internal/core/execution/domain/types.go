package domain

import "time"

// FlowData is the scenario flow payload persisted by the frontend.
type FlowData struct {
	Nodes []FlowNode
	Edges []FlowEdge
}

// FlowNode is a persisted flow node.
type FlowNode struct {
	ID   string
	Type string
	Data map[string]interface{}
}

// FlowEdge is a persisted flow edge.
type FlowEdge struct {
	ID           string
	Source       string
	Target       string
	SourceHandle string
	Data         map[string]interface{}
}

// GraphNode is an executable scenario graph node.
type GraphNode struct {
	ID          string
	Type        string
	InstanceID  string
	CommandSpec *CommandSpec
	EventSpec   *EventSpec
	// Deprecated: legacy denormalized fields kept for existing tests and compatibility.
	// New runtime code should read CommandSpec/EventSpec instead.
	CallID         string
	Command        string
	Number         string
	ResponseCode   int
	TargetURI      string
	FilePath       string
	Digits         string
	IntervalMs     float64
	Event          string
	ExpectedDigit  string
	IncomingNumber string
	Timeout        time.Duration
	TransferTarget string
	TargetUser     string
	TargetHost     string
	PrimaryCallID  string
	ConsultCallID  string
	SuccessNext    *GraphNode
	FailureNext    *GraphNode
	Data           map[string]interface{}
}

type CommandSpec struct {
	Name          SIPCommandType
	CallID        string
	Timeout       time.Duration
	MakeCall      *MakeCallCommand
	Reject        *RejectCommand
	Ringing       *RingingCommand
	PlayAudio     *PlayAudioCommand
	SendDTMF      *SendDTMFCommand
	BlindTransfer *BlindTransferCommand
	MuteTransfer  *MuteTransferCommand
}

type MakeCallCommand struct {
	Number     string
	TargetURI  string
	TargetUser string
	TargetHost string
	SourceDN   string
}

type RejectCommand struct {
	ResponseCode int
}

type RingingCommand struct {
	ResponseCode int
}

type PlayAudioCommand struct {
	FilePath string
}

type SendDTMFCommand struct {
	Digits     string
	Interval   time.Duration
	IntervalMs float64
}

type BlindTransferCommand struct {
	Number         string
	TransferTarget string
	TargetURI      string
	TargetUser     string
	TargetHost     string
}

type MuteTransferCommand struct {
	PrimaryCallID  string
	ConsultCallID  string
	TransferTarget string
	Number         string
}

type EventSpec struct {
	Name         SIPEventType
	CallID       string
	Timeout      time.Duration
	Incoming     *IncomingEvent
	DTMFReceived *DTMFReceivedEvent
}

type IncomingEvent struct {
	Number    string
	MatchMode string
}

type DTMFReceivedEvent struct {
	ExpectedDigit string
}

// SipInstanceConfig describes a SIP instance needed by execution.
type SipInstanceConfig struct {
	ID                      string
	Label                   string
	Kind                    string
	DN                      string
	ANI                     string
	Register                bool
	RegisterAuth            bool
	AuthID                  string
	AuthPassword            string
	Color                   string
	Codecs                  []string
	PBXHost                 string
	PBXPort                 string
	PBXTransport            string
	RegisterIntervalSeconds int
	LocalIP                 string
	LocalPort               int
	UseCustomLocalEndpoint  bool
}

// StartPoolConfig describes a range-backed Start Pool node.
type StartPoolConfig struct {
	Kind             string
	StartDN          string
	EndDN            string
	CPS              int
	MaxCalls         int
	ConcurrencyCalls int
}

// InstanceChain is the executable chain for one SIP instance.
type InstanceChain struct {
	Config     SipInstanceConfig
	Pool       *StartPoolConfig
	StartNodes []*GraphNode
}

// ExecutionGraph is the compiled runtime graph.
type ExecutionGraph struct {
	Instances map[string]*InstanceChain
	Nodes     map[string]*GraphNode
}

type SIPCommandType string
type SIPEventType string

const (
	SIPCommandMakeCall      SIPCommandType = "MakeCall"
	SIPCommandAnswer        SIPCommandType = "Answer"
	SIPCommandRinging       SIPCommandType = "Ringing"
	SIPCommandReject        SIPCommandType = "Reject"
	SIPCommandRelease       SIPCommandType = "Release"
	SIPCommandPlayAudio     SIPCommandType = "PlayAudio"
	SIPCommandSendDTMF      SIPCommandType = "SendDTMF"
	SIPCommandHold          SIPCommandType = "Hold"
	SIPCommandRetrieve      SIPCommandType = "Retrieve"
	SIPCommandBlindTransfer SIPCommandType = "BlindTransfer"
	SIPCommandMuteTransfer  SIPCommandType = "MuteTransfer"
)

const (
	SIPEventIncoming     SIPEventType = "Incoming"
	SIPEventDisconnected SIPEventType = "Disconnected"
	SIPEventAlerted      SIPEventType = "Alerted"
	SIPEventConnected    SIPEventType = "Connected"
	SIPEventTimeout      SIPEventType = "Timeout"
	SIPEventDTMFReceived SIPEventType = "DtmfReceived"
	SIPEventHeld         SIPEventType = "Held"
	SIPEventRetrieved    SIPEventType = "Retrieved"
	SIPEventTransferred  SIPEventType = "Transferred"
)

const (
	DefaultCallID              = "call-1"
	LegacySIPCommandRespond    = "Respond"
	MaxStartPoolDNRange        = 10000
	MaxStartPoolCalls          = 100000
	MaxStartPoolConcurrency    = 1000
	IncomingMatchModeAnyCaller = "anyCaller"
)

var legacySIPEventAliases = map[string]string{
	"INCOMING":     string(SIPEventIncoming),
	"DISCONNECTED": string(SIPEventDisconnected),
	"RINGING":      string(SIPEventAlerted),
	"CONNECTED":    string(SIPEventConnected),
	"TIMEOUT":      string(SIPEventTimeout),
	"HELD":         string(SIPEventHeld),
	"RETRIEVED":    string(SIPEventRetrieved),
	"TRANSFERRED":  string(SIPEventTransferred),
	"DTMFReceived": string(SIPEventDTMFReceived),
}

var supportedCommands = []string{
	string(SIPCommandMakeCall),
	string(SIPCommandAnswer),
	string(SIPCommandRinging),
	string(SIPCommandReject),
	string(SIPCommandRelease),
	string(SIPCommandPlayAudio),
	string(SIPCommandSendDTMF),
	string(SIPCommandHold),
	string(SIPCommandRetrieve),
	string(SIPCommandBlindTransfer),
	string(SIPCommandMuteTransfer),
}

var supportedEvents = []string{
	string(SIPEventIncoming),
	string(SIPEventDisconnected),
	string(SIPEventAlerted),
	string(SIPEventConnected),
	string(SIPEventTimeout),
	string(SIPEventDTMFReceived),
	string(SIPEventHeld),
	string(SIPEventRetrieved),
	string(SIPEventTransferred),
}

func SupportedCommands() []string {
	return append([]string(nil), supportedCommands...)
}

func SupportedEvents() []string {
	return append([]string(nil), supportedEvents...)
}

func NormalizeSIPCommandAlias(command string) string {
	if command == LegacySIPCommandRespond {
		return string(SIPCommandReject)
	}

	return command
}

func NormalizeSIPEventAlias(event string) string {
	if normalized, exists := legacySIPEventAliases[event]; exists {
		return normalized
	}

	return event
}

func (n *GraphNode) CommandName() string {
	if n != nil && n.CommandSpec != nil && n.CommandSpec.Name != "" {
		return string(n.CommandSpec.Name)
	}
	if n == nil {
		return ""
	}
	return n.Command
}

func (n *GraphNode) EventName() string {
	if n != nil && n.EventSpec != nil && n.EventSpec.Name != "" {
		return string(n.EventSpec.Name)
	}
	if n == nil {
		return ""
	}
	return n.Event
}
