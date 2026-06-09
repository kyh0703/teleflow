package diago

import (
	"strings"
	"time"
)

func nodeCallID(node *GraphNode) string {
	if node == nil {
		return ""
	}
	if node.CommandSpec != nil && node.CommandSpec.CallID != "" {
		return node.CommandSpec.CallID
	}
	if node.EventSpec != nil && node.EventSpec.CallID != "" {
		return node.EventSpec.CallID
	}
	return node.CallID
}

func nodeTimeout(node *GraphNode) time.Duration {
	if node == nil {
		return 0
	}
	if node.CommandSpec != nil && node.CommandSpec.Timeout > 0 {
		return node.CommandSpec.Timeout
	}
	if node.EventSpec != nil && node.EventSpec.Timeout > 0 {
		return node.EventSpec.Timeout
	}
	return node.Timeout
}

func makeCallNumber(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.MakeCall != nil {
		return node.CommandSpec.MakeCall.Number
	}
	if node == nil {
		return ""
	}
	return node.Number
}

func makeCallTargetURI(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.MakeCall != nil {
		return node.CommandSpec.MakeCall.TargetURI
	}
	if node == nil {
		return ""
	}
	return node.TargetURI
}

func makeCallTargetUser(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.MakeCall != nil {
		return node.CommandSpec.MakeCall.TargetUser
	}
	if node == nil {
		return ""
	}
	return node.TargetUser
}

func makeCallTargetHost(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.MakeCall != nil {
		return node.CommandSpec.MakeCall.TargetHost
	}
	if node == nil {
		return ""
	}
	return node.TargetHost
}

func makeCallSourceDN(node *GraphNode, fallback string) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.MakeCall != nil {
		if sourceDN := strings.TrimSpace(node.CommandSpec.MakeCall.SourceDN); sourceDN != "" {
			return sourceDN
		}
	}
	if node != nil && node.Data != nil {
		if sourceDN := strings.TrimSpace(getStringField(node.Data, "sourceDn", "")); sourceDN != "" {
			return sourceDN
		}
	}
	return fallback
}

func nodeFilePath(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil {
		if node.CommandSpec.PlayAudio != nil {
			return node.CommandSpec.PlayAudio.FilePath
		}
	}
	if node == nil {
		return ""
	}
	return node.FilePath
}

func nodeResponseCode(node *GraphNode) int {
	if node != nil && node.CommandSpec != nil {
		if node.CommandSpec.Reject != nil {
			return node.CommandSpec.Reject.ResponseCode
		}
		if node.CommandSpec.Ringing != nil {
			return node.CommandSpec.Ringing.ResponseCode
		}
	}
	if node == nil {
		return 0
	}
	return node.ResponseCode
}

func sendDTMFDigits(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.SendDTMF != nil {
		return node.CommandSpec.SendDTMF.Digits
	}
	if node == nil {
		return ""
	}
	return node.Digits
}

func sendDTMFInterval(node *GraphNode) time.Duration {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.SendDTMF != nil {
		if node.CommandSpec.SendDTMF.Interval > 0 {
			return node.CommandSpec.SendDTMF.Interval
		}
		return time.Duration(node.CommandSpec.SendDTMF.IntervalMs) * time.Millisecond
	}
	if node == nil {
		return 0
	}
	return time.Duration(node.IntervalMs) * time.Millisecond
}

func sendDTMFIntervalMillis(node *GraphNode) int {
	return int(sendDTMFInterval(node) / time.Millisecond)
}

func incomingNumber(node *GraphNode) string {
	if node != nil && node.EventSpec != nil && node.EventSpec.Incoming != nil {
		return node.EventSpec.Incoming.Number
	}
	if node == nil {
		return ""
	}
	return node.IncomingNumber
}

func incomingMatchMode(node *GraphNode) string {
	if node != nil && node.EventSpec != nil && node.EventSpec.Incoming != nil {
		return node.EventSpec.Incoming.MatchMode
	}
	if node != nil && node.Data != nil {
		return getStringField(node.Data, "matchMode", "")
	}
	return ""
}

func expectedDTMFDigit(node *GraphNode) string {
	if node != nil && node.EventSpec != nil && node.EventSpec.DTMFReceived != nil {
		return node.EventSpec.DTMFReceived.ExpectedDigit
	}
	if node == nil {
		return ""
	}
	return node.ExpectedDigit
}

func blindTransferNumber(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.BlindTransfer != nil {
		return node.CommandSpec.BlindTransfer.Number
	}
	if node == nil {
		return ""
	}
	return node.Number
}

func blindTransferTargetURI(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.BlindTransfer != nil {
		return node.CommandSpec.BlindTransfer.TargetURI
	}
	if node == nil {
		return ""
	}
	return node.TargetURI
}

func blindTransferTargetUser(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.BlindTransfer != nil {
		return node.CommandSpec.BlindTransfer.TargetUser
	}
	if node == nil {
		return ""
	}
	return node.TargetUser
}

func blindTransferTargetHost(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.BlindTransfer != nil {
		return node.CommandSpec.BlindTransfer.TargetHost
	}
	if node == nil {
		return ""
	}
	return node.TargetHost
}

func mutePrimaryCallID(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.MuteTransfer != nil {
		return node.CommandSpec.MuteTransfer.PrimaryCallID
	}
	if node == nil {
		return ""
	}
	return node.PrimaryCallID
}

func muteConsultCallID(node *GraphNode) string {
	if node != nil && node.CommandSpec != nil && node.CommandSpec.MuteTransfer != nil {
		return node.CommandSpec.MuteTransfer.ConsultCallID
	}
	if node == nil {
		return ""
	}
	return node.ConsultCallID
}
