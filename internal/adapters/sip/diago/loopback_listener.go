package diago

import (
	"context"
	"fmt"
	"net"

	"github.com/emiago/sipgo"
)

type loopbackSIPListener struct {
	*net.UDPConn
	server *sipgo.Server
	ready  chan struct{}
}

func udpBindNetwork(ip net.IP) string {
	if ip.To4() != nil {
		return "udp4"
	}
	if ip != nil {
		return "udp6"
	}
	return "udp"
}

func bindLoopbackSIPListener(config SipInstanceConfig, bindHost string, reserved map[localEndpointKey]string, attempts int) (*loopbackSIPListener, int, error) {
	addr := net.UDPAddr{IP: net.ParseIP(bindHost)}
	if config.UseCustomLocalEndpoint {
		addr.Port = config.LocalPort
	}
	for range attempts {
		conn, err := net.ListenUDP(udpBindNetwork(addr.IP), &addr)
		if err != nil {
			return nil, 0, err
		}
		port := conn.LocalAddr().(*net.UDPAddr).Port
		if _, used := reserved[localEndpointKey{transport: "udp", bindHost: bindHost, port: port}]; used && addr.Port == 0 {
			_ = conn.Close()
			continue
		}
		return &loopbackSIPListener{UDPConn: conn}, port, nil
	}
	return nil, 0, fmt.Errorf("could not bind an unreserved UDP port after %d attempts", attempts)
}

func (l *loopbackSIPListener) ReadFrom(buf []byte) (int, net.Addr, error) {
	if l.ready != nil {
		close(l.ready)
		l.ready = nil
	}
	return l.UDPConn.ReadFrom(buf)
}

func (l *loopbackSIPListener) serve(ctx context.Context) error {
	ready := make(chan struct{})
	l.ready = ready
	done := make(chan error, 1)
	stop := context.AfterFunc(ctx, func() { _ = l.Close() })
	go func() {
		defer stop()
		done <- l.server.ServeUDP(l)
	}()
	select {
	case <-ready:
		return ctx.Err()
	case err := <-done:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}
