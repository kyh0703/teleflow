package domain

import (
	"time"

	"teleflow/internal/pkg/eventhandler"
)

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
	ID             string
	Type           string
	InstanceID     string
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
	DefaultCallID              = "call-1"
	LegacySIPCommandRespond    = "Respond"
	MaxStartPoolDNRange        = 10000
	MaxStartPoolCalls          = 100000
	MaxStartPoolConcurrency    = 1000
	IncomingMatchModeAnyCaller = "anyCaller"
)

var legacySIPEventAliases = map[string]string{
	"INCOMING":     string(eventhandler.SIPEventIncoming),
	"DISCONNECTED": string(eventhandler.SIPEventDisconnected),
	"RINGING":      string(eventhandler.SIPEventAlerted),
	"CONNECTED":    string(eventhandler.SIPEventConnected),
	"TIMEOUT":      string(eventhandler.SIPEventTimeout),
	"HELD":         string(eventhandler.SIPEventHeld),
	"RETRIEVED":    string(eventhandler.SIPEventRetrieved),
	"TRANSFERRED":  string(eventhandler.SIPEventTransferred),
	"DTMFReceived": string(eventhandler.SIPEventDTMFReceived),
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
	string(eventhandler.SIPEventIncoming),
	string(eventhandler.SIPEventDisconnected),
	string(eventhandler.SIPEventAlerted),
	string(eventhandler.SIPEventConnected),
	string(eventhandler.SIPEventTimeout),
	string(eventhandler.SIPEventDTMFReceived),
	string(eventhandler.SIPEventHeld),
	string(eventhandler.SIPEventRetrieved),
	string(eventhandler.SIPEventTransferred),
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
