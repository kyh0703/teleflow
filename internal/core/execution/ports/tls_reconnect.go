package ports

import (
	"context"
	"net/netip"
	"sync"
)

type tlsConnectionsKey struct{}

type tlsPeer struct {
	instance string
	remote   netip.AddrPort
}

type TLSStream interface {
	IsClosed() bool
}

type TLSConnections struct {
	mu         sync.Mutex
	last       map[tlsPeer]TLSStream
	reconnects int
}

func WithTLSConnections(ctx context.Context, connections *TLSConnections) context.Context {
	return context.WithValue(ctx, tlsConnectionsKey{}, connections)
}

func TLSConnectionsFrom(ctx context.Context) *TLSConnections {
	connections, _ := ctx.Value(tlsConnectionsKey{}).(*TLSConnections)
	return connections
}

func (c *TLSConnections) Observe(instance string, remote netip.AddrPort, stream TLSStream) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.last == nil {
		c.last = make(map[tlsPeer]TLSStream)
	}
	peer := tlsPeer{instance, remote}
	previous := c.last[peer]
	if previous == stream {
		return
	}
	if previous != nil && previous.IsClosed() {
		c.reconnects++
	}
	c.last[peer] = stream
}

func (c *TLSConnections) Reconnects() (int, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.reconnects, len(c.last) != 0
}
