package media

import (
	"net"
	"net/netip"
	"time"
)

type PacketObserver interface {
	Enabled() bool
	ObserveUDP(time.Time, netip.AddrPort, netip.AddrPort, []byte)
}

func (m *MediaSession) recordDatagram(conn net.PacketConn, remote net.Addr, payload []byte, sent bool) {
	if m.PacketObserver == nil {
		return
	}
	if meter, ok := m.PacketObserver.(interface{ ObserveNetworkBytes(int, bool) }); ok {
		meter.ObserveNetworkBytes(len(payload), sent)
	}
	if !m.PacketObserver.Enabled() {
		return
	}
	from, ok := remote.(*net.UDPAddr)
	if !ok || from == nil {
		return
	}
	local, ok := conn.LocalAddr().(*net.UDPAddr)
	if !ok || local == nil {
		return
	}
	a, b := from.AddrPort(), local.AddrPort()
	if sent {
		a, b = b, a
	}
	m.PacketObserver.ObserveUDP(time.Now(), a, b, payload)
}
