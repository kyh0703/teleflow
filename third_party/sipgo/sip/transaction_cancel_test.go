package sip

import (
	"errors"
	"log/slog"
	"net"
	"testing"
	"time"
)

func TestCanceledInviteACKWriteFailure(t *testing.T) {
	socket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer socket.Close()
	invite := NewRequest(INVITE, Uri{Scheme: "sip", Host: "127.0.0.1", Port: socket.LocalAddr().(*net.UDPAddr).Port})
	invite.AppendHeader(&CSeqHeader{SeqNo: 1, MethodName: INVITE})
	tx := NewClientTx("cancel", invite, &UDPConnection{PacketConn: socket, Listener: true}, slog.Default())
	if err := tx.Init(); err != nil {
		t.Fatal(err)
	}
	defer tx.Terminate()
	if err := socket.Close(); err != nil {
		t.Fatal(err)
	}
	go tx.Receive(NewResponseFromRequest(invite, 487, "Request Terminated", nil))
	select {
	case <-tx.Responses():
		t.Fatal("delivered 487 as acknowledged after ACK transport failure")
	case <-tx.Done():
		if err := tx.Err(); !errors.Is(err, ErrTransactionTransport) || !errors.Is(err, net.ErrClosed) {
			t.Fatalf("expected ACK transport failure, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("INVITE transaction did not terminate")
	}
}
