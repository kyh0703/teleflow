package diago

import (
	"testing"

	"teleflow/internal/pkg/eventhandler"
)

func TestSupportedCommands(t *testing.T) {
	commands := SupportedCommands()

	expected := []string{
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

	if len(commands) != len(expected) {
		t.Fatalf("expected %d commands, got %d", len(expected), len(commands))
	}
	for i, command := range expected {
		if commands[i] != command {
			t.Fatalf("expected command[%d]=%s, got %s", i, command, commands[i])
		}
	}
}

func TestNormalizeSIPCommandAlias(t *testing.T) {
	if got := normalizeSIPCommandAlias(legacySIPCommandRespond); got != string(SIPCommandReject) {
		t.Fatalf("expected legacy Respond alias to normalize to Reject, got %q", got)
	}

	if got := normalizeSIPCommandAlias(string(SIPCommandAnswer)); got != string(SIPCommandAnswer) {
		t.Fatalf("expected non-aliased command to stay unchanged, got %q", got)
	}
}

func TestSupportedEvents(t *testing.T) {
	events := SupportedEvents()

	expected := []string{
		string(eventhandler.SIPEventIncoming),
		string(eventhandler.SIPEventDisconnected),
		string(eventhandler.SIPEventAlerted),
		string(eventhandler.SIPEventConnected),
		string(eventhandler.SIPEventTimeout),
		string(eventhandler.SIPEventDTMFReceived),
		string(eventhandler.SIPEventHeld),
		string(eventhandler.SIPEventRetrieved),
		string(eventhandler.SIPEventTransferred),
		string(eventhandler.SIPEventReInviteReceived),
	}

	if len(events) != len(expected) {
		t.Fatalf("expected %d events, got %d", len(expected), len(events))
	}
	for i, event := range expected {
		if events[i] != event {
			t.Fatalf("expected event[%d]=%s, got %s", i, event, events[i])
		}
	}
}

func TestNormalizeSIPEventAlias(t *testing.T) {
	if got := normalizeSIPEventAlias("RINGING"); got != string(eventhandler.SIPEventAlerted) {
		t.Fatalf("expected legacy RINGING alias to normalize to Alerted, got %q", got)
	}

	if got := normalizeSIPEventAlias("INCOMING"); got != string(eventhandler.SIPEventIncoming) {
		t.Fatalf("expected legacy INCOMING alias to normalize to Incoming, got %q", got)
	}

	if got := normalizeSIPEventAlias(string(eventhandler.SIPEventConnected)); got != string(eventhandler.SIPEventConnected) {
		t.Fatalf("expected non-aliased event to stay unchanged, got %q", got)
	}
}
