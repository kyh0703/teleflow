package diago

import "teleflow/internal/core/execution/domain"

type FlowData = domain.FlowData
type FlowNode = domain.FlowNode
type FlowEdge = domain.FlowEdge
type GraphNode = domain.GraphNode
type SipInstanceConfig = domain.SipInstanceConfig
type StartPoolConfig = domain.StartPoolConfig
type InstanceChain = domain.InstanceChain
type ExecutionGraph = domain.ExecutionGraph

type SIPCommandType = domain.SIPCommandType

const (
	SIPCommandMakeCall      = domain.SIPCommandMakeCall
	SIPCommandAnswer        = domain.SIPCommandAnswer
	SIPCommandRinging       = domain.SIPCommandRinging
	SIPCommandReject        = domain.SIPCommandReject
	SIPCommandRelease       = domain.SIPCommandRelease
	SIPCommandCancel        = domain.SIPCommandCancel
	SIPCommandPlayAudio     = domain.SIPCommandPlayAudio
	SIPCommandSendDTMF      = domain.SIPCommandSendDTMF
	SIPCommandHold          = domain.SIPCommandHold
	SIPCommandRetrieve      = domain.SIPCommandRetrieve
	SIPCommandBlindTransfer = domain.SIPCommandBlindTransfer
	SIPCommandMuteTransfer  = domain.SIPCommandMuteTransfer
	SIPCommandReferCall     = domain.SIPCommandReferCall
	SIPCommandAcceptRefer   = domain.SIPCommandAcceptRefer
	SIPCommandUpdateWANIP   = domain.SIPCommandUpdateWANIP
)

const defaultCallID = domain.DefaultCallID
const maxStartPoolCalls = domain.MaxStartPoolCalls
const maxStartPoolConcurrency = domain.MaxStartPoolConcurrency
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
