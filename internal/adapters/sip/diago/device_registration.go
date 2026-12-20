package diago

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/netip"
	"strings"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/domain"
)

func (s *deviceSession) run(ctx context.Context, cfg SipInstanceConfig) {
	im := NewInstanceManager()
	initial, cancel := context.WithTimeout(ctx, 10*time.Second)
	tx, err := im.registerDevice(initial, cfg, s.trace)
	cancel()
	if err == nil {
		s.mu.Lock()
		if ctx.Err() == nil {
			s.status.Phase = "registered"
			if seconds := int(tx.expiry / time.Second); seconds > 0 {
				s.status.Interval = seconds
			}
		}
		s.mu.Unlock()
		err = tx.QualifyLoop(ctx)
	}

	s.mu.Lock()
	failure := ""
	code := s.status.Code
	if ctx.Err() == nil {
		if tx != nil {
			failure = "refresh"
		} else {
			failure = deviceRegisterError(err, code)
		}
	}
	s.status.Phase = "stopping"
	s.mu.Unlock()

	cleanupErr := im.Cleanup()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cancel()
	s.cancel = nil
	if cleanupErr != nil {
		s.stopErr = errors.New("unregister")
	}
	s.status.Phase = "stopped"
	if failure != "" {
		s.status.Phase, s.status.Error, s.status.Code = "failed", failure, code
	} else if cleanupErr != nil {
		s.status.Phase, s.status.Error = "failed", "unregister"
	}
	close(s.done)
}

func deviceRegisterError(err error, code int) string {
	var rejected *diago.RegisterResponseError
	var verification *tls.CertificateVerificationError
	var dns *net.DNSError
	switch {
	case errors.As(err, &rejected), code == 401, code == 407:
		return "rejected"
	case errors.Is(err, errUnverifiedSIPTLSPeer), errors.As(err, &verification):
		return "tls"
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, sip.ErrTransactionTimeout):
		return "timeout"
	case errors.As(err, &dns):
		return "dns"
	case code == sip.StatusOK:
		return "refresh"
	default:
		return "network"
	}
}

func (im *InstanceManager) registerDevice(ctx context.Context, cfg SipInstanceConfig, trace sipTraceHandler) (*managedRegisterTransaction, error) {
	bind, _ := netip.ParseAddr(cfg.NATBindIP)
	remote, err := resolvePBXHost(ctx, cfg.PBXHost, bind)
	if err != nil {
		return nil, err
	}
	if !remote.IsValid() {
		return nil, errors.New("no usable SIP address")
	}
	if cfg.NATBindIP == "" {
		cfg.NATBindIP = resolveOutboundHost(ctx, remote.String(), cfg.PBXPort)
		if cfg.NATBindIP == "" {
			return nil, errors.New("no outbound interface")
		}
	}
	ua, err := deviceUserAgent(cfg)
	if err != nil {
		return nil, err
	}
	if strings.Contains(cfg.PBXHost, ":") {
		cfg.PBXHost = "[" + cfg.PBXHost + "]"
	}
	inst := &ManagedInstance{Config: cfg, SIPUA: ua, traceFn: trace}
	im.instances[cfg.ID] = inst
	recipient, opts, err := buildRegisterRecipient(cfg)
	if err != nil {
		return nil, err
	}
	tx, err := newManagedRegisterTransaction(ctx, inst, recipient, opts)
	if err != nil {
		return nil, err
	}
	tx.device = true
	tx.origin.SetDestination(net.JoinHostPort(remote.String(), cfg.PBXPort))
	if err := tx.bindDevice(ctx, cfg.NATBindIP); err != nil {
		_ = tx.Close()
		return nil, err
	}
	if err := tx.Register(ctx); err != nil {
		_ = tx.Close()
		return nil, err
	}
	inst.registerTx = tx
	return tx, nil
}

func deviceUserAgent(cfg SipInstanceConfig) (*sipgo.UserAgent, error) {
	logger := slog.New(slog.DiscardHandler)
	transport := cfg.PBXTransport
	options := []sip.TransportLayerOption{sip.WithTransportLayerLogger(logger)}
	if domain.IsWebSocketTransport(transport) {
		endpoint := transport + "://" + net.JoinHostPort(cfg.PBXHost, cfg.PBXPort) + cfg.WSPath
		ws := &sip.TransportWS{DialURI: func(string) string { return endpoint }, WriteTimeout: registerRefreshAttemptTimeout}
		var transports sip.TransportsConfig
		if transport == "wss" {
			transports.WSS = &sip.TransportWSS{TransportWS: ws}
		} else {
			transports.WS = ws
		}
		options = append(options, sip.WithTransportLayerTransports(transports))
	}
	var outbound *tls.Config
	if secureSIPTransport(transport) {
		var err error
		outbound, err = probeTLSConfig(cfg)
		if err != nil {
			return nil, errUnverifiedSIPTLSPeer
		}
	}
	ua, err := sipgo.NewUA(
		sipgo.WithUserAgentParser(sipWireParser), sipgo.WithUserAgenTLSConfig(outbound),
		sipgo.WithUserAgentTransportLayerOptions(options...),
		sipgo.WithUserAgentTransactionLayerOptions(sip.WithTransactionLayerTerminateOnConnClose(), sip.WithTransactionLayerLogger(logger)),
	)
	if err != nil {
		return nil, err
	}
	ua.TransactionLayer().OnRequest(func(req *sip.Request, tx *sip.ServerTx) {
		defer tx.Terminate()
		if !req.IsAck() {
			_ = tx.Respond(sip.NewResponseFromRequest(req, 405, "Method Not Allowed", nil))
		}
	})
	return ua, nil
}

func (t *managedRegisterTransaction) bindDevice(ctx context.Context, local string) error {
	req := t.origin
	req.Laddr.IP = net.ParseIP(local)
	if err := sipgo.ClientRequestAddVia(t.client, req); err != nil {
		return err
	}
	conn, err := t.client.TransportLayer().ClientRequestConnection(ctx, req)
	if err != nil {
		return err
	}
	defer conn.TryClose()
	req.Contact().Address.Port = req.Via().Port
	return nil
}

func matchesDeviceRegister(req *sip.Request, res *sip.Response) bool {
	id, seq := res.CallID(), res.CSeq()
	return res.SipVersion == "SIP/2.0" && res.StatusCode >= 100 && res.StatusCode <= 699 &&
		id != nil && *id == *req.CallID() && seq != nil && seq.MethodName == sip.REGISTER && seq.SeqNo == req.CSeq().SeqNo &&
		res.ReceivedOn().RemoteAddr == req.Destination()
}

func (s *deviceSession) trace(at time.Time, _, _ string, msg sip.Message, _ sipTraceWire) {
	entry := DeviceLog{Time: at.UTC().Format(time.RFC3339Nano)}
	switch m := msg.(type) {
	case *sip.Request:
		entry.Direction = "TX"
		entry.Message = redactSIPSecrets(m.String())
	case *sip.Response:
		entry.Direction, entry.Code = "RX", m.StatusCode
		var safe strings.Builder
		fmt.Fprintf(&safe, "SIP/2.0 %d %s\r\n%s\r\n%s", m.StatusCode, sipResponseReasonPhrase(m.StatusCode), m.CallID(), m.CSeq())
		for _, name := range []string{"Expires", "Min-Expires", "Retry-After"} {
			if h := m.GetHeader(name); h != nil {
				if seconds := registrationSeconds(h.Value()); seconds != nil {
					fmt.Fprintf(&safe, "\r\n%s: %d", name, *seconds)
				}
			}
		}
		entry.Message = safe.String()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.status.Logs) == 100 {
		s.status.Logs = s.status.Logs[1:]
	}
	s.status.Logs = append(s.status.Logs, entry)
	s.status.Code = entry.Code
}
