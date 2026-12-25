package diago

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"teleflow/internal/app/registerprofile"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

func checkRegisterApprovalFlow(ctx context.Context, flowData string) error {
	if err := ports.CheckApprovedFlow(ctx, flowData); err != nil {
		return err
	}
	approval := ports.RegisterApprovalFromContext(ctx)
	if approval == nil {
		return nil
	}
	if err := ports.CheckApprovedFlow(ports.WithApprovedFlow(ctx, approval.FlowSHA256), flowData); err != nil {
		return registerprofile.ErrChanged
	}
	return nil
}

const registerUnmatchedSummaryLimit = 20

type registerTarget struct {
	chain *InstanceChain
	dns   []string
}

func (e *Engine) applyRegisterProfiles(ctx context.Context, graph *ExecutionGraph) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	var targets []registerTarget
	var dns []string
	seen := make(map[string]struct{})
	for _, chain := range graph.Instances {
		if !chain.Config.RequiresRegisterProfile {
			continue
		}
		target := registerTarget{chain: chain, dns: []string{chain.Config.DN}}
		if chain.Pool != nil {
			poolDNs, err := expandDNRange(chain.Pool.StartDN, chain.Pool.EndDN)
			if err != nil {
				return fmt.Errorf("instance %s pool range failed: %w", chain.Config.ID, err)
			}
			target.dns = poolDNs
		}
		targets = append(targets, target)
		for _, dn := range target.dns {
			if _, duplicate := seen[dn]; !duplicate {
				seen[dn] = struct{}{}
				dns = append(dns, dn)
			}
		}
	}
	if len(targets) == 0 {
		return nil
	}
	approval := ports.RegisterApprovalFromContext(ctx)
	if approval == nil {
		return registerprofile.ErrRequired
	}
	if ports.LocalOnly(ctx) || approval.WorkspaceID == "" || approval.ProfileID == "" || approval.Revision == "" {
		return registerprofile.ErrInvalid
	}
	e.mu.Lock()
	resolver := e.registerProfileResolver
	e.mu.Unlock()
	if resolver == nil {
		return registerprofile.ErrUnavailable
	}
	slices.Sort(dns)
	overlay, err := resolver(ctx, approval.WorkspaceID, approval.ProfileID, approval.Revision, dns)
	if ctxErr := ctx.Err(); ctxErr != nil {
		return ctxErr
	}
	if err != nil {
		return safeRegisterProfileError(err)
	}
	unmatched := overlay.Unmatched
	if len(unmatched) == 0 {
		for _, dn := range dns {
			if _, ok := overlay.Accounts[dn]; !ok {
				unmatched = append(unmatched, dn)
			}
		}
	}
	if len(unmatched) != 0 {
		return fmt.Errorf("%w: %s", registerprofile.ErrUnmatched, summarizeUnmatchedDNs(unmatched))
	}
	for _, target := range targets {
		config := &target.chain.Config
		config.RegisterAuth = true
		config.RequiresRegisterProfile = false
		if target.chain.Pool == nil {
			account := overlay.Accounts[config.DN]
			config.AuthID = account.AuthID
			config.AuthPassword = account.Password
		} else {
			config.AuthID = ""
			config.AuthPassword = ""
			config.DNAccounts = make(map[string]domain.DNAccount, len(target.dns))
			for _, dn := range target.dns {
				config.DNAccounts[dn] = overlay.Accounts[dn]
			}
		}
		if overlay.Interval > 0 {
			config.RegisterIntervalSeconds = overlay.Interval
			if config.HasRedundantRegistration() {
				config.SecondaryRegisterIntervalSeconds = overlay.Interval
			}
		}
	}
	return nil
}

func summarizeUnmatchedDNs(dns []string) string {
	if len(dns) <= registerUnmatchedSummaryLimit {
		return strings.Join(dns, ", ")
	}
	return fmt.Sprintf("%s (+%d)", strings.Join(dns[:registerUnmatchedSummaryLimit], ", "), len(dns)-registerUnmatchedSummaryLimit)
}

func safeRegisterProfileError(err error) error {
	if errors.Is(err, registerprofile.ErrInvalid) {
		return registerprofile.ErrInvalid
	}
	if errors.Is(err, registerprofile.ErrConflict) {
		return registerprofile.ErrConflict
	}
	if errors.Is(err, registerprofile.ErrChanged) {
		return registerprofile.ErrChanged
	}
	if errors.Is(err, registerprofile.ErrRequired) {
		return registerprofile.ErrRequired
	}
	if errors.Is(err, registerprofile.ErrUnmatched) {
		return registerprofile.ErrUnmatched
	}
	if errors.Is(err, context.Canceled) {
		return context.Canceled
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return context.DeadlineExceeded
	}
	return registerprofile.ErrUnavailable
}
