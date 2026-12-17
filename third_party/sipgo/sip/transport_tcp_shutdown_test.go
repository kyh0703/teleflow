package sip

import (
	"net"
	"sync/atomic"
	"testing"
	"time"
)

type countedTCPConn struct {
	net.Conn
	closes atomic.Int32
}

func (c *countedTCPConn) Close() error {
	c.closes.Add(1)
	return c.Conn.Close()
}

func TestTCPShutdownPreservesOutstandingReferences(t *testing.T) {
	for _, closeTransport := range []bool{true, false} {
		name := "peer EOF before transaction cleanup"
		if closeTransport {
			name = "transport closes before reader returns"
		}
		t.Run(name, func(t *testing.T) {
			local, remote := net.Pipe()
			defer local.Close()
			defer remote.Close()
			wire := &countedTCPConn{Conn: local}
			transport := &TransportTCP{}
			transport.init(NewParser())
			conn := transport.newConnection(wire, 2)
			transport.pool.Add("local", conn)
			transport.pool.Add("remote", conn)
			readDone := make(chan struct{})
			go func() {
				defer close(readDone)
				transport.readConnection(conn, "local", "remote", func(Message) {})
			}()
			if closeTransport {
				if err := transport.Close(); err != nil {
					t.Fatal(err)
				}
			} else if err := remote.Close(); err != nil {
				t.Fatal(err)
			}
			select {
			case <-readDone:
			case <-time.After(time.Second):
				t.Fatal("socket shutdown did not unblock the reader")
			}
			if got := conn.Ref(0); got != 1 {
				t.Errorf("reader finished with %d references, want the transaction's one remaining reference", got)
			}
			if got, err := conn.TryClose(); got != 0 || err != nil || conn.Ref(0) != 0 {
				t.Errorf("late transaction release: result=%d references=%d err=%v", got, conn.Ref(0), err)
			}
			if wire.closes.Load() != 1 || transport.pool.Size() != 0 {
				t.Fatalf("expected one socket close and an empty pool, got %d closes and %d keys", wire.closes.Load(), transport.pool.Size())
			}
		})
	}
}

func TestTCPLastReferenceClosesSocketOnce(t *testing.T) {
	local, remote := net.Pipe()
	defer local.Close()
	defer remote.Close()
	wire := &countedTCPConn{Conn: local}
	conn := &TCPConnection{Conn: wire, refcount: 1}
	if refs, err := conn.TryClose(); refs != 0 || err != nil {
		t.Fatalf("last release: refs=%d err=%v", refs, err)
	}
	if err := conn.Close(); err != nil || wire.closes.Load() != 1 {
		t.Fatalf("second close: attempts=%d err=%v", wire.closes.Load(), err)
	}
}
