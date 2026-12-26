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

type DTMFMode string

const (
	DTMFRTP     DTMFMode = "rtp"
	DTMFInband  DTMFMode = "inband"
	DTMFSIPInfo DTMFMode = "sip-info"
)

type SIPHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

// GraphNode is an executable scenario graph node.
type GraphNode struct {
	ID                string
	Type              string
	InstanceID        string
	CallID            string
	Command           string
	SIPHeaders        []SIPHeader
	AnswerTrigger     string
	Number            string
	ReferRecipient    string
	ResponseCode      int
	TargetURI         string
	FilePath          string
	BuiltinAudio      string
	Digits            string
	IntervalMs        float64
	DTMFMode          DTMFMode
	Event             string
	ExpectedDigit     string
	IncomingNumber    string
	CalledNumber      string
	AfterSignalNodeID string
	MinSignalDelay    time.Duration
	TrackSignalStart  bool
	Timeout           time.Duration
	TransferTarget    string
	TargetUser        string
	TargetHost        string
	PrimaryCallID     string
	ConsultCallID     string
	SuccessNext       *GraphNode
	FailureNext       *GraphNode
	Data              map[string]interface{}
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
	RequiresRegisterProfile bool                 `json:"-"`
	DNAccounts              map[string]DNAccount `json:"-"`
	RegisterCPS             int
	RegisterFailureLimit    int
	Color                   string
	Codecs                  []string
	PBXHost                 string
	PBXPort                 string
	PBXTransport            string
	WSPath                  string
	WSPeerDN                string
	WSWebRTC                bool
	LoopbackPeerID          string
	TLSServerName           string
	TLSCAFile               string
	TLSCertFile             string
	TLSKeyFile              string
	SRTP                    bool
	RegisterIntervalSeconds int

	RegistrationPolicy               string
	SecondaryHost                    string
	SecondaryPort                    int
	SecondaryRegisterIntervalSeconds int
	ManualFailback                   bool

	MonitorEnabled                bool   `json:"monitorEnabled"`
	MonitorIntervalSeconds        int    `json:"monitorIntervalSeconds"`
	MonitorFailureLimit           int    `json:"monitorFailureLimit"`
	SessionRefreshMethod          string `json:"sessionRefreshMethod"`
	SessionRefreshIntervalSeconds int    `json:"sessionRefreshIntervalSeconds"`

	LocalIP                string
	LocalPort              int
	UseCustomLocalEndpoint bool
	NATBindIP              string
	NATSIPIP               string
	NATSIPPort             int
	NATMediaIP             string
	NATSymmetricRTP        bool
}

type RegisterOverlay struct {
	Interval  int                  `json:"-"`
	Accounts  map[string]DNAccount `json:"-"`
	Unmatched []string             `json:"-"`
}

type DispatchPair struct {
	From string
	To   string
}

type PoolDispatch struct {
	Mode     string
	Peer     *InstanceChain
	Target   string
	Pairs    []DispatchPair
	Cooldown time.Duration
}

// StartPoolConfig describes a range-backed Start Pool node.
type StartPoolConfig struct {
	Kind                  string
	PoolRole              string
	StartPaused           bool
	StartDN               string
	EndDN                 string
	CPS                   int
	MaxCalls              int
	ConcurrencyCalls      int
	MaxConcurrency        int
	ContinueOnCallFailure bool
	Dispatch              *PoolDispatch
	ManagedReceiver       bool
	Values                *ValuesTable
	LoadPlan              *LoadPlan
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
	SIPCommandCancel        SIPCommandType = "Cancel"
	SIPCommandPlayAudio     SIPCommandType = "PlayAudio"
	SIPCommandSendDTMF      SIPCommandType = "SendDTMF"
	SIPCommandHold          SIPCommandType = "Hold"
	SIPCommandRetrieve      SIPCommandType = "Retrieve"
	SIPCommandBlindTransfer SIPCommandType = "BlindTransfer"
	SIPCommandMuteTransfer  SIPCommandType = "MuteTransfer"
	SIPCommandReferCall     SIPCommandType = "ReferCall"
	SIPCommandAcceptRefer   SIPCommandType = "AcceptRefer"
	SIPCommandUpdateWANIP   SIPCommandType = "UpdateWANIP"
)

const (
	SIPEventIncoming         SIPEventType = "Incoming"
	SIPEventDisconnected     SIPEventType = "Disconnected"
	SIPEventAlerted          SIPEventType = "Alerted"
	SIPEventConnected        SIPEventType = "Connected"
	SIPEventTimeout          SIPEventType = "Timeout"
	SIPEventDTMFReceived     SIPEventType = "DtmfReceived"
	SIPEventHeld             SIPEventType = "Held"
	SIPEventRetrieved        SIPEventType = "Retrieved"
	SIPEventTransferred      SIPEventType = "Transferred"
	SIPEventReInviteReceived SIPEventType = "ReInviteReceived"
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
	string(SIPCommandCancel),
	string(SIPCommandPlayAudio),
	string(SIPCommandSendDTMF),
	string(SIPCommandHold),
	string(SIPCommandRetrieve),
	string(SIPCommandBlindTransfer),
	string(SIPCommandMuteTransfer),
	string(SIPCommandReferCall),
	string(SIPCommandAcceptRefer),
	string(SIPCommandUpdateWANIP),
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
	string(SIPEventReInviteReceived),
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
