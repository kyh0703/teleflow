package ports

type EventName string
type NodeState string

const (
	EventNodeState     EventName = "scenario:node-state"
	EventInstanceState EventName = "scenario:instance-state"
	EventActionLog     EventName = "scenario:action-log"
	EventStarted       EventName = "scenario:started"
	EventCompleted     EventName = "scenario:completed"
	EventFailed        EventName = "scenario:failed"
	EventStopped       EventName = "scenario:stopped"
)

const (
	NodeStatePending   NodeState = "pending"
	NodeStateRunning   NodeState = "running"
	NodeStateCompleted NodeState = "completed"
	NodeStateFailed    NodeState = "failed"
)

type Event interface {
	Name() EventName
}

type EventEmitter interface {
	Emit(Event)
}

type NodeStateEvent struct {
	NodeID        string
	PreviousState NodeState
	NewState      NodeState
	Timestamp     int64
}

func (NodeStateEvent) Name() EventName { return EventNodeState }

type InstanceStateEvent struct {
	InstanceID    string
	Phase         string
	PreviousState NodeState
	NewState      NodeState
	Timestamp     int64
}

func (InstanceStateEvent) Name() EventName { return EventInstanceState }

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

func (ActionLogEvent) Name() EventName { return EventActionLog }

type ScenarioLifecycleEvent struct {
	Event      EventName
	ScenarioID string
	Error      string
	Timestamp  int64
}

func (e ScenarioLifecycleEvent) Name() EventName { return e.Event }
