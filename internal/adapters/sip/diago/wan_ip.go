package diago

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/domain"
)

type wanAdvertisement struct {
	updateMu    sync.Mutex
	mu          sync.RWMutex
	host        string
	mediaIP     net.IP
	client      *sipgo.Client
	certificate *tls.Certificate
}

func (w *wanAdvertisement) load() (string, net.IP, *sipgo.Client) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.host, w.mediaIP, w.client
}

func (inst *ManagedInstance) advertisedSIPEndpoint(localHost string) (string, int) {
	host, port := advertisedSIPEndpoint(inst.Config, localHost, inst.Port)
	if inst.wan != nil {
		if updated, _, _ := inst.wan.load(); updated != "" {
			host = updated
		}
	}
	return host, port
}

func (ex *Executor) executeUpdateWANIP(ctx context.Context, instanceID string, node *GraphNode) error {
	inst, err := ex.im.GetInstance(instanceID)
	if err != nil {
		return err
	}
	address, err := domain.ValidateWANIPUpdate(inst.Config, getStringField(node.Data, "wanIp", ""))
	if err != nil {
		return err
	}
	registration, ok := inst.registerTx.(*managedRegisterTransaction)
	if !ok || len(inst.registerTxs) != 1 || inst.wan == nil {
		return errors.New("WAN IP update requires one active REGISTER binding")
	}
	host := address.String()
	if err := inst.wan.verifyTLSHost(host); err != nil {
		return err
	}

	timeout := node.Timeout
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	inst.wan.updateMu.Lock()
	defer inst.wan.updateMu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	transport := normalizeTransport(inst.Config.PBXTransport)
	_, port := advertisedSIPEndpoint(inst.Config, inst.Config.NATBindIP, inst.Port)
	target := sipContactURI(inst.Config.DN, host, port, transport)
	client, err := inst.newRequestClient(transport, target)
	if err != nil {
		return err
	}

	advertisement := diago.DialogAdvertisement{SIPHost: host, MediaIP: address.AsSlice(), Client: client}
	inst.wan.mu.Lock()
	err = registration.replaceContact(ctx, client, host)
	if err == nil {
		inst.wan.host = advertisement.SIPHost
		inst.wan.mediaIP = advertisement.MediaIP
		inst.wan.client = advertisement.Client
	}
	inst.wan.mu.Unlock()
	if err != nil {
		_ = client.Close()
		return fmt.Errorf("WAN IP update did not confirm REGISTER for %s: %w", host, err)
	}
	ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("Updated WAN IP to %s for REGISTER and new calls", host), "info")
	migrated, err := ex.migrateWANCalls(ctx, instanceID, advertisement)
	if migrated != 0 {
		ex.emitNodeActionLog(node, instanceID, fmt.Sprintf("WAN IP %s applied to %d connected call(s)", host, migrated), "info")
	}
	if err != nil {
		return fmt.Errorf("REGISTER and new calls use %s; active call migration: %w", host, err)
	}
	return nil
}

type wanCall struct {
	callID string
	dialog diago.DialogSession
}

func (ss *SessionStore) confirmedWANCalls(instanceID string) []wanCall {
	ss.mu.RLock()
	defer ss.mu.RUnlock()
	var calls []wanCall
	for key, dialog := range ss.dialogs {
		if key.instanceID != instanceID {
			continue
		}
		if wire := dialog.DialogSIP(); wire != nil && wire.LoadState() == sip.DialogStateConfirmed {
			calls = append(calls, wanCall{callID: key.callID, dialog: dialog})
		}
	}
	return calls
}

func (ex *Executor) migrateWANCalls(ctx context.Context, instanceID string, advertisement diago.DialogAdvertisement) (int, error) {
	calls := ex.sessions.confirmedWANCalls(instanceID)
	slices.SortFunc(calls, func(a, b wanCall) int { return strings.Compare(a.callID, b.callID) })
	type result struct {
		migrated bool
		err      error
	}
	results := make([]result, len(calls))
	var work sync.WaitGroup
	for i, call := range calls {
		work.Go(func() {
			outcome := &results[i]
			if current, _ := ex.sessions.GetDialog(instanceID, call.callID); current != call.dialog ||
				call.dialog.DialogSIP().LoadState() != sip.DialogStateConfirmed {
				return
			}
			if err := ctx.Err(); err != nil {
				outcome.err = fmt.Errorf("call %s not attempted: %w", call.callID, err)
				return
			}
			migrator, ok := call.dialog.(interface {
				MigrateWAN(context.Context, diago.DialogAdvertisement) error
			})
			if !ok {
				outcome.err = fmt.Errorf("call %s does not support WAN migration", call.callID)
				return
			}
			if err := migrator.MigrateWAN(ctx, advertisement); err != nil {
				outcome.err = fmt.Errorf("call %s: %w", call.callID, err)
				return
			}
			outcome.migrated = true
		})
	}
	work.Wait()

	migrated := 0
	var failures []error
	for _, outcome := range results {
		if outcome.err != nil {
			failures = append(failures, outcome.err)
		} else if outcome.migrated {
			migrated++
		}
	}
	return migrated, errors.Join(failures...)
}

func (w *wanAdvertisement) verifyTLSHost(host string) error {
	if w.certificate == nil {
		return nil
	}
	cert := w.certificate.Leaf
	if cert == nil {
		var err error
		cert, err = x509.ParseCertificate(w.certificate.Certificate[0])
		if err != nil {
			return fmt.Errorf("read SIP TLS listener certificate: %w", err)
		}
	}
	if err := cert.VerifyHostname(host); err != nil {
		return fmt.Errorf("new WAN IP is not covered by the SIP TLS listener certificate: %w", err)
	}
	return nil
}

func (t *managedRegisterTransaction) replaceContact(ctx context.Context, client *sipgo.Client, host string) error {
	t.refreshMu.Lock()
	defer t.refreshMu.Unlock()
	if err := t.refreshCtx.Err(); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(t.refreshCtx, cancel)
	defer stop()

	next := cloneRegisterRequestForRetry(t.origin)
	next.Contact().Address.Host = host
	req := cloneRegisterRequestForRetry(next)
	old := t.origin.Contact()
	if old.Address.Host != host {
		removed := old.Clone()
		removed.Params.Add("expires", "0")
		req.AppendHeader(removed)
	}
	previous := t.client
	t.client = client
	attempt, cancelAttempt := context.WithTimeout(ctx, registerRefreshAttemptTimeout)
	_, err := t.exchangeRegister(attempt, req)
	cancelAttempt()
	if errors.Is(err, errRegisterOutcomeUnknown) && ctx.Err() == nil {
		err = t.reconcileWANRegistration(ctx, next, old, err)
	}
	if err != nil {
		t.client = previous
		return err
	}
	t.origin = next
	_ = previous.Close()
	return nil
}
