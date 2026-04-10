package engine

import "sipflow/internal/pkg/eventhandler"

type SIPCommandType string

const (
	SIPCommandMakeCall      SIPCommandType = "MakeCall"
	SIPCommandAnswer        SIPCommandType = "Answer"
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

var supportedCommands = []string{
	string(SIPCommandMakeCall),
	string(SIPCommandAnswer),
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
	string(eventhandler.SIPEventRinging),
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
