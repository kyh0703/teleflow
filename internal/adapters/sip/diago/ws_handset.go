package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strings"
	"time"

	"github.com/emiago/diago/media"
)

func (e *Engine) executeWSHandset(ctx context.Context, id string, start *GraphNode) error {
	instance, err := e.im.GetInstance(id)
	if err != nil {
		return err
	}
	reg := instance.registrar
	cfg := instance.Config
	e.emitInstanceState(id, instancePhaseRegister, NodeStatePending, NodeStateRunning)
	e.emitActionLog("", id, fmt.Sprintf("Waiting up to 30s for REGISTER from %s at %s://127.0.0.1:%d%s", cfg.WSPeerDN, strings.ToLower(cfg.PBXTransport), instance.Port, cfg.WSPath), "info")
	wait, cancel := context.WithTimeout(ctx, 30*time.Second)
	err = reg.wait(wait)
	cancel()
	if err != nil {
		if ctx.Err() == nil {
			e.emitInstanceState(id, instancePhaseRegister, NodeStateRunning, NodeStateFailed)
		}
		return err
	}
	e.emitInstanceState(id, instancePhaseRegister, NodeStateRunning, NodeStateCompleted)
	e.emitActionLog("", id, "Registered WebSocket handset "+cfg.WSPeerDN, "info")
	call, finish := context.WithCancelCause(ctx)
	defer finish(nil)
	go func() {
		select {
		case <-call.Done():
		case socket := <-reg.pinned:
			select {
			case <-call.Done():
			case <-socket.Done():
				finish(errors.New("registered WebSocket disconnected during call"))
			}
		}
	}()
	err = e.executor.ExecuteChain(call, id, start)
	if result := e.executor.sessions.outboundInvite(id, callIDOrDefault(start)); result != nil {
		finish(nil)
		<-result.done
	}
	if err != nil && errors.Is(err, context.Canceled) {
		return context.Cause(call)
	}
	return err
}

func handsetWebRTCConfig() (media.MediaSessionWebrtcConfig, error) {
	interfaces, err := net.InterfaceAddrs()
	if err != nil {
		return media.MediaSessionWebrtcConfig{}, err
	}
	local := map[netip.Addr]bool{netip.MustParseAddr("127.0.0.1"): true}
	for _, addr := range interfaces {
		if prefix, err := netip.ParsePrefix(addr.String()); err == nil && prefix.Addr().Is4() && prefix.Addr().IsPrivate() {
			local[prefix.Addr()] = true
		}
	}
	sameHost := func(addr netip.Addr) bool { return local[addr] }
	return media.MediaSessionWebrtcConfig{
		IPFamilies:      []media.ICEIPFamily{media.ICEIPFamilyIPv4},
		CandidateTypes:  []media.ICECandidateType{media.ICECandidateHost},
		IncludeLoopback: true, IPFilter: sameHost, RemoteIPFilter: sameHost,
		Timeouts: media.ICETimeouts{Disconnected: 3 * time.Second, Failed: 4 * time.Second},
	}, nil
}
