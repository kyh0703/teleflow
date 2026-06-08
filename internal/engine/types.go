package engine

import "teleflow/internal/core/execution/domain"

type SIPCommandType = domain.SIPCommandType

const (
	SIPCommandMakeCall      = domain.SIPCommandMakeCall
	SIPCommandAnswer        = domain.SIPCommandAnswer
	SIPCommandRinging       = domain.SIPCommandRinging
	SIPCommandReject        = domain.SIPCommandReject
	SIPCommandRelease       = domain.SIPCommandRelease
	SIPCommandPlayAudio     = domain.SIPCommandPlayAudio
	SIPCommandSendDTMF      = domain.SIPCommandSendDTMF
	SIPCommandHold          = domain.SIPCommandHold
	SIPCommandRetrieve      = domain.SIPCommandRetrieve
	SIPCommandBlindTransfer = domain.SIPCommandBlindTransfer
	SIPCommandMuteTransfer  = domain.SIPCommandMuteTransfer
)

const legacySIPCommandRespond = domain.LegacySIPCommandRespond

func SupportedCommands() []string {
	return domain.SupportedCommands()
}

func SupportedEvents() []string {
	return domain.SupportedEvents()
}

func normalizeSIPCommandAlias(command string) string {
	return domain.NormalizeSIPCommandAlias(command)
}

func normalizeSIPEventAlias(event string) string {
	return domain.NormalizeSIPEventAlias(event)
}
