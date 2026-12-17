package eventhandler

import "time"

type SIPEventType string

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
	SIPEventNotify           SIPEventType = "Notify"
)

type Event struct {
	Type          SIPEventType
	SIPCallID     string
	InstanceID    string
	LogicalCallID string
	StatusCode    int
}

type Subject interface {
	ID() string
	Register(Listener)
	Deregister(Listener)
	Notify(Event)
	ListenerCount() int
	CreatedAt() time.Time
}

type Listener interface {
	ID() string
	Close()
	OnEvent(Event)
}
