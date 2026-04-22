package engine

import "teleflow/internal/pkg/eventhandler"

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

const legacySIPCommandRespond = "Respond"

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

func normalizeSIPCommandAlias(command string) string {
	if command == legacySIPCommandRespond {
		return string(SIPCommandReject)
	}

	return command
}

func normalizeSIPEventAlias(event string) string {
	if normalized, exists := legacySIPEventAliases[event]; exists {
		return normalized
	}

	return event
}
