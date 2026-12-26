package diago

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"teleflow/internal/app/registerprofile"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

func registerProfileDigest(flow string) string {
	sum := sha256.Sum256([]byte(flow))
	return hex.EncodeToString(sum[:])
}

func registerOverlayPhone(id, dn string) *InstanceChain {
	return &InstanceChain{Config: SipInstanceConfig{ID: id, Kind: "phone", DN: dn, ANI: "0100", PBXHost: "pbx.test", Register: true, RegisterIntervalSeconds: 300, RequiresRegisterProfile: true}}
}

func registerOverlayPool(id, startDN, endDN string) *InstanceChain {
	return &InstanceChain{
		Config: SipInstanceConfig{ID: id, Kind: "phone", DN: startDN, PBXHost: "pbx.test", Register: true, RegisterIntervalSeconds: 300, RequiresRegisterProfile: true},
		Pool:   &StartPoolConfig{Kind: "phonePool", StartDN: startDN, EndDN: endDN},
	}
}

func registerOverlayApproval() *ports.RegisterApproval {
	return &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: "digest", ProfileID: "profile", Revision: "revision"}
}

func registerOverlayAccounts(dns []string) domain.RegisterOverlay {
	overlay := domain.RegisterOverlay{Accounts: make(map[string]domain.DNAccount, len(dns))}
	for _, dn := range dns {
		overlay.Accounts[dn] = domain.DNAccount{AuthID: "user-" + dn, Password: "private-" + dn}
	}
	return overlay
}

func registerOverlayLookup(accounts map[string]domain.DNAccount, dns []string) domain.RegisterOverlay {
	overlay := domain.RegisterOverlay{Accounts: make(map[string]domain.DNAccount, len(dns))}
	for _, dn := range dns {
		if account, ok := accounts[dn]; ok {
			overlay.Accounts[dn] = account
		} else {
			overlay.Unmatched = append(overlay.Unmatched, dn)
		}
	}
	return overlay
}

func TestRegisterOverlayAppliesOneProfileToPhonesAndPools(t *testing.T) {
	graph := &ExecutionGraph{Nodes: map[string]*GraphNode{"call": {ID: "call", Data: map[string]any{"number": "3100"}}}, Instances: map[string]*InstanceChain{
		"primary": registerOverlayPhone("primary", "0200"),
		"backup":  registerOverlayPhone("backup", "0201"),
		"pool":    registerOverlayPool("pool", "0300", "0302"),
		"inline":  {Config: SipInstanceConfig{ID: "inline", Kind: "phone", DN: "0400", Register: true, RegisterAuth: true, AuthID: "inline", AuthPassword: "inline-pass", RegisterIntervalSeconds: 300}},
		"trunk":   {Config: SipInstanceConfig{ID: "trunk", Kind: "trunk", ANI: "0500"}},
	}}
	graph.Instances["primary"].Config.RegistrationPolicy = "dual"
	graph.Instances["primary"].Config.SecondaryHost = "backup.test"
	graph.Instances["primary"].Config.SecondaryPort = 5070
	graph.Instances["primary"].Config.RegisterIntervalSeconds = 77
	graph.Instances["primary"].Config.SecondaryRegisterIntervalSeconds = 45
	graph.Instances["pool"].Config.RegisterIntervalSeconds = 88
	graph.Instances["pool"].Config.AuthID = "stale"
	calls := 0
	engine := &Engine{}
	engine.SetRegisterProfileResolver(func(_ context.Context, workspaceID, profileID, revision string, dns []string) (domain.RegisterOverlay, error) {
		calls++
		if workspaceID != "workspace" || profileID != "profile" || revision != "revision" {
			t.Fatalf("unexpected resolver arguments: %q %q %q", workspaceID, profileID, revision)
		}
		if want := []string{"0200", "0201", "0300", "0301", "0302"}; !slices.Equal(dns, want) {
			t.Fatalf("resolver DNs = %v, want %v", dns, want)
		}
		return registerOverlayAccounts(dns), nil
	})
	if err := engine.applyRegisterProfiles(ports.WithRegisterApproval(t.Context(), registerOverlayApproval()), graph); err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatalf("resolver calls = %d, want 1", calls)
	}
	for id, dn := range map[string]string{"primary": "0200", "backup": "0201"} {
		config := graph.Instances[id].Config
		if !config.RegisterAuth || config.RequiresRegisterProfile || config.DN != dn || config.AuthID != "user-"+dn || config.AuthPassword != "private-"+dn || config.DNAccounts != nil {
			t.Fatalf("phone %s has wrong runtime registration: %+v", id, config)
		}
	}
	primary, backup := graph.Instances["primary"].Config, graph.Instances["backup"].Config
	if primary.RegisterIntervalSeconds != 77 || primary.SecondaryRegisterIntervalSeconds != 45 || backup.RegisterIntervalSeconds != 300 || backup.SecondaryRegisterIntervalSeconds != 0 {
		t.Fatalf("profile changed the PBX register intervals: primary %d/%d, backup %d/%d", primary.RegisterIntervalSeconds, primary.SecondaryRegisterIntervalSeconds, backup.RegisterIntervalSeconds, backup.SecondaryRegisterIntervalSeconds)
	}
	pool := graph.Instances["pool"].Config
	if !pool.RegisterAuth || pool.RequiresRegisterProfile || pool.AuthID != "" || pool.AuthPassword != "" || pool.RegisterIntervalSeconds != 88 || len(pool.DNAccounts) != 3 {
		t.Fatalf("pool has wrong runtime registration: %+v", pool)
	}
	for _, dn := range []string{"0300", "0301", "0302"} {
		if account := pool.DNAccounts[dn]; account.AuthID != "user-"+dn || account.Password != "private-"+dn {
			t.Fatalf("pool DN %s account = %+v", dn, account)
		}
	}
	if inline := graph.Instances["inline"].Config; inline.AuthID != "inline" || inline.AuthPassword != "inline-pass" || inline.RegisterIntervalSeconds != 300 {
		t.Fatalf("inline credentials were overlaid: %+v", inline)
	}
	if trunk := graph.Instances["trunk"].Config; trunk.RegisterAuth || trunk.AuthPassword != "" {
		t.Fatalf("trunk received credentials: %+v", trunk)
	}
	if _, exists := graph.Nodes["call"].Data["authPassword"]; exists {
		t.Fatal("runtime credential was added to graph node data")
	}
}

func TestRegisterOverlayAccountWithoutPasswordRegistersWithoutAuthentication(t *testing.T) {
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
		"pair": registerOverlayPhone("pair", "0200"),
		"pool": registerOverlayPool("pool", "0300", "0301"),
	}}
	graph.Instances["pair"].Config.RegistrationPolicy = "dual"
	graph.Instances["pair"].Config.SecondaryHost = "backup.test"
	graph.Instances["pair"].Config.SecondaryPort = 5070
	accounts := map[string]domain.DNAccount{"0200": {AuthID: "alice"}, "0300": {AuthID: "0300"}, "0301": {AuthID: "bob", Password: "bob-pass"}}
	engine := &Engine{registerProfileResolver: func(_ context.Context, _, _, _ string, dns []string) (domain.RegisterOverlay, error) {
		return registerOverlayLookup(accounts, dns), nil
	}}
	if err := engine.applyRegisterProfiles(ports.WithRegisterApproval(t.Context(), registerOverlayApproval()), graph); err != nil {
		t.Fatal(err)
	}
	pair := graph.Instances["pair"].Config
	if pair.RegisterAuth || pair.RequiresRegisterProfile || pair.AuthID != "" || pair.AuthPassword != "" {
		t.Fatalf("phone without a password still authenticates: %+v", pair)
	}
	if err := pair.NormalizeRegistration(); err != nil {
		t.Fatalf("registrar pair without a password was rejected: %v", err)
	}
	for dn, want := range map[string][2]string{"0300": {"", ""}, "0301": {"bob", "bob-pass"}} {
		config := graph.Instances["pool"].Config
		if err := selectRegistrationDN(&config, dn); err != nil {
			t.Fatal(err)
		}
		username, password, authenticates := resolveRegisterDigestAuth(config)
		if authenticates != (want[1] != "") || username != want[0] || password != want[1] {
			t.Fatalf("pool DN %s authenticates=%v as %q", dn, authenticates, username)
		}
	}
}

func TestRegisterOverlayUnmatchedDNsStopBeforeAnyCredentialIsApplied(t *testing.T) {
	unmatched := make([]string, 0, 25)
	for i := range 25 {
		unmatched = append(unmatched, fmt.Sprintf("03%02d", i))
	}
	for _, tc := range []struct {
		name      string
		unmatched []string
		drop      string
		want      string
	}{
		{"few", []string{"0200", "0301"}, "", "register_profile_unmatched: 0200, 0301"},
		{"truncated", unmatched, "", "register_profile_unmatched: " + strings.Join(unmatched[:20], ", ") + " (+5)"},
		{"account missing without report", nil, "0302", "register_profile_unmatched: 0302"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			graph := &ExecutionGraph{Instances: map[string]*InstanceChain{"phone": registerOverlayPhone("phone", "0200"), "pool": registerOverlayPool("pool", "0300", "0324")}}
			calls := 0
			engine := &Engine{registerProfileResolver: func(_ context.Context, _, _, _ string, dns []string) (domain.RegisterOverlay, error) {
				calls++
				overlay := registerOverlayAccounts(dns)
				for _, dn := range tc.unmatched {
					delete(overlay.Accounts, dn)
				}
				delete(overlay.Accounts, tc.drop)
				overlay.Unmatched = tc.unmatched
				return overlay, nil
			}}
			err := engine.applyRegisterProfiles(ports.WithRegisterApproval(t.Context(), registerOverlayApproval()), graph)
			if !errors.Is(err, registerprofile.ErrUnmatched) || err.Error() != tc.want {
				t.Fatalf("error = %v, want %q", err, tc.want)
			}
			if calls != 1 {
				t.Fatalf("resolver calls = %d, want 1", calls)
			}
			for id, chain := range graph.Instances {
				if config := chain.Config; config.RegisterAuth || !config.RequiresRegisterProfile || config.AuthID != "" || config.AuthPassword != "" || config.DNAccounts != nil {
					t.Fatalf("instance %s was partially overlaid: %+v", id, config)
				}
			}
		})
	}
}

func TestRegisterOverlayRejectsUnusableApprovalsBeforeResolve(t *testing.T) {
	for _, tc := range []struct {
		name     string
		approval *ports.RegisterApproval
		local    bool
		want     error
	}{
		{"missing", nil, false, registerprofile.ErrRequired},
		{"missing in local-only run", nil, true, registerprofile.ErrRequired},
		{"local-only", registerOverlayApproval(), true, registerprofile.ErrInvalid},
		{"empty workspace", &ports.RegisterApproval{FlowSHA256: "digest", ProfileID: "profile", Revision: "revision"}, false, registerprofile.ErrInvalid},
		{"empty profile", &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: "digest", Revision: "revision"}, false, registerprofile.ErrInvalid},
		{"empty revision", &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: "digest", ProfileID: "profile"}, false, registerprofile.ErrInvalid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			engine := &Engine{registerProfileResolver: func(context.Context, string, string, string, []string) (domain.RegisterOverlay, error) {
				calls++
				return domain.RegisterOverlay{}, nil
			}}
			ctx := t.Context()
			if tc.approval != nil {
				ctx = ports.WithRegisterApproval(ctx, tc.approval)
			}
			if tc.local {
				ctx = ports.WithLocalOnly(ctx)
			}
			graph := &ExecutionGraph{Instances: map[string]*InstanceChain{"pool": registerOverlayPool("pool", "0300", "0301")}}
			if err := engine.applyRegisterProfiles(ctx, graph); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
			if calls != 0 {
				t.Fatalf("resolver ran before approval validation: %d calls", calls)
			}
		})
	}
	ctx := ports.WithRegisterApproval(t.Context(), registerOverlayApproval())
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{"phone": registerOverlayPhone("phone", "0200")}}
	if err := (&Engine{}).applyRegisterProfiles(ctx, graph); !errors.Is(err, registerprofile.ErrUnavailable) {
		t.Fatalf("missing resolver error = %v", err)
	}
}

func TestRegisterOverlayIgnoresApprovalWithoutRegisterTargets(t *testing.T) {
	graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
		"phone": {Config: SipInstanceConfig{ID: "phone", Kind: "phone", DN: "0200", Register: true}},
		"pool":  {Config: SipInstanceConfig{ID: "pool", Kind: "phone", DN: "0300", Register: true, RegisterAuth: true, AuthPassword: "inline"}, Pool: &StartPoolConfig{Kind: "phonePool", StartDN: "0300", EndDN: "0301"}},
	}}
	engine := &Engine{registerProfileResolver: func(context.Context, string, string, string, []string) (domain.RegisterOverlay, error) {
		t.Fatal("resolver ran for a scenario without REGISTER targets")
		return domain.RegisterOverlay{}, nil
	}}
	for _, ctx := range []context.Context{
		t.Context(),
		ports.WithRegisterApproval(t.Context(), registerOverlayApproval()),
		ports.WithRegisterApproval(t.Context(), &ports.RegisterApproval{}),
		ports.WithLocalOnly(ports.WithRegisterApproval(t.Context(), registerOverlayApproval())),
	} {
		if err := engine.applyRegisterProfiles(ctx, graph); err != nil {
			t.Fatalf("profile-free scenario failed: %v", err)
		}
	}
	if pool := graph.Instances["pool"].Config; pool.AuthPassword != "inline" || pool.DNAccounts != nil {
		t.Fatalf("inline pool credentials changed: %+v", pool)
	}
}

func TestRegisterOverlayHonorsCancellationAndHidesResolverErrors(t *testing.T) {
	graph := func() *ExecutionGraph {
		return &ExecutionGraph{Instances: map[string]*InstanceChain{"phone": registerOverlayPhone("phone", "0200")}}
	}
	ctx, cancel := context.WithCancel(ports.WithRegisterApproval(t.Context(), registerOverlayApproval()))
	cancel()
	calls := 0
	engine := &Engine{registerProfileResolver: func(context.Context, string, string, string, []string) (domain.RegisterOverlay, error) {
		calls++
		return domain.RegisterOverlay{}, errors.New("secret-bearing backend failure")
	}}
	if err := engine.applyRegisterProfiles(ctx, graph()); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled resolution error = %v", err)
	}
	if calls != 0 {
		t.Fatalf("cancelled resolution called resolver %d times", calls)
	}
	postCtx, postCancel := context.WithCancel(ports.WithRegisterApproval(t.Context(), registerOverlayApproval()))
	engine.registerProfileResolver = func(_ context.Context, _, _, _ string, dns []string) (domain.RegisterOverlay, error) {
		postCancel()
		return registerOverlayAccounts(dns), nil
	}
	cancelled := graph()
	if err := engine.applyRegisterProfiles(postCtx, cancelled); !errors.Is(err, context.Canceled) {
		t.Fatalf("resolver cancellation was not observed: %v", err)
	}
	if config := cancelled.Instances["phone"].Config; config.RegisterAuth || config.AuthPassword != "" {
		t.Fatalf("cancelled run kept credentials: %+v", config)
	}
	ctx = ports.WithRegisterApproval(t.Context(), registerOverlayApproval())
	for _, tc := range []struct{ returned, want error }{
		{errors.New("secret-bearing backend failure"), registerprofile.ErrUnavailable},
		{fmt.Errorf("secret-bearing wrapper: %w", registerprofile.ErrChanged), registerprofile.ErrChanged},
		{fmt.Errorf("secret-bearing wrapper: %w", registerprofile.ErrInvalid), registerprofile.ErrInvalid},
		{fmt.Errorf("secret-bearing wrapper: %w", registerprofile.ErrUnmatched), registerprofile.ErrUnmatched},
	} {
		engine.registerProfileResolver = func(context.Context, string, string, string, []string) (domain.RegisterOverlay, error) {
			return domain.RegisterOverlay{}, tc.returned
		}
		if err := engine.applyRegisterProfiles(ctx, graph()); !errors.Is(err, tc.want) || strings.Contains(err.Error(), "secret-bearing") {
			t.Fatalf("resolver failure leaked or was misclassified: %v", err)
		}
	}
}

func TestRegisterProfileApprovalChecksStoredFlowDigest(t *testing.T) {
	flow := " { \"nodes\":[],\"edges\":[] } "
	approval := &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: registerProfileDigest(flow), ProfileID: "profile", Revision: "revision"}
	ctx := ports.WithRegisterApproval(t.Context(), approval)
	if err := checkRegisterApprovalFlow(ctx, flow); err != nil {
		t.Fatal(err)
	}
	if err := checkRegisterApprovalFlow(ctx, flow+" "); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("stale flow was approved: %v", err)
	}
	scheduled := ports.WithApprovedFlow(ctx, registerProfileDigest(flow+"changed"))
	if err := checkRegisterApprovalFlow(scheduled, flow); !errors.Is(err, ports.ErrScheduledFlowChanged) {
		t.Fatalf("changed schedule error = %v", err)
	}
}
