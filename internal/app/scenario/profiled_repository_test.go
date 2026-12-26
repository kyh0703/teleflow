package scenario

import (
	"bytes"
	"context"
	"errors"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	sqliteprofile "teleflow/internal/adapters/sqlite/registerprofile"
	"teleflow/internal/app/registerprofile"
	execution "teleflow/internal/core/execution/domain"
	"teleflow/internal/core/scenario/domain"
)

const migrationWorkspace = "workspace-a"

type migrationKeys struct {
	calls int
}

func (k *migrationKeys) Scope() (string, error) {
	return "desktop", nil
}

func (k *migrationKeys) Key(string, bool) ([]byte, error) {
	k.calls++
	return bytes.Repeat([]byte{3}, 32), nil
}

type migrationStore struct {
	registerprofile.Store
	failInsert int
	inserts    int
	pinErr     error
}

func (s *migrationStore) Pin(ctx context.Context, scope, scenarioID, profileID string) error {
	if s.pinErr != nil {
		return s.pinErr
	}
	return s.Store.Pin(ctx, scope, scenarioID, profileID)
}

func (s *migrationStore) PinIfUnset(ctx context.Context, scope, scenarioID, profileID string) error {
	if s.pinErr != nil {
		return s.pinErr
	}
	return s.Store.PinIfUnset(ctx, scope, scenarioID, profileID)
}

func (s *migrationStore) Insert(ctx context.Context, record registerprofile.Record) error {
	s.inserts++
	if s.inserts == s.failInsert {
		return errors.New("disk full")
	}
	return s.Store.Insert(ctx, record)
}

type migrationRepository struct {
	fakeRepository
	replacements  int
	failReplace   int
	beforeReplace func()
	deleted       []string
	deleteErr     error
}

func (r *migrationRepository) DeleteScenario(_ context.Context, id string) error {
	if r.deleteErr != nil {
		return r.deleteErr
	}
	r.deleted = append(r.deleted, id)
	return nil
}

func (r *migrationRepository) ReplaceRegisterFlow(_ context.Context, id, previous, clean string) error {
	if r.beforeReplace != nil {
		r.beforeReplace()
	}
	if r.failReplace > 0 {
		r.failReplace--
		return errors.New("database is locked")
	}
	if id != r.scenario.ID || previous != r.scenario.FlowData {
		return errors.New("register_profile_changed")
	}
	r.replacements++
	r.scenario.FlowData = clean
	return nil
}

type migrationFixture struct {
	keys    *migrationKeys
	store   *migrationStore
	catalog *registerprofile.Catalog
	repo    *migrationRepository
}

func newMigrationFixture(t *testing.T, name, flow string) *migrationFixture {
	t.Helper()
	profiles, err := sqliteprofile.NewRepository(filepath.Join(t.TempDir(), "register-profiles.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = profiles.Close() })
	keys := &migrationKeys{}
	store := &migrationStore{Store: profiles}
	return &migrationFixture{
		keys:    keys,
		store:   store,
		catalog: registerprofile.New(store, keys, nil, func() (string, error) { return migrationWorkspace, nil }),
		repo: &migrationRepository{fakeRepository: fakeRepository{scenario: &domain.Scenario{
			ID: "scenario-a", Name: name, FlowData: flow,
			UpdatedAt: time.Date(2026, 1, 2, 3, 4, 5, 0, time.FixedZone("offset", 3600)),
		}}},
	}
}

func (f *migrationFixture) load(t *testing.T) (*domain.Scenario, error) {
	t.Helper()
	return NewProfiledRepository(f.repo, f.catalog).LoadScenario(t.Context(), "scenario-a")
}

func (f *migrationFixture) profiles(t *testing.T) []registerprofile.Profile {
	t.Helper()
	profiles, err := f.catalog.List(migrationWorkspace)
	if err != nil {
		t.Fatal(err)
	}
	return profiles
}

func (f *migrationFixture) resolve(t *testing.T, profile registerprofile.Profile, dns ...string) execution.RegisterOverlay {
	t.Helper()
	overlay, err := f.catalog.Resolve(t.Context(), migrationWorkspace, profile.ID, profile.Revision, dns)
	if err != nil {
		t.Fatal(err)
	}
	return overlay
}

func skipOnServer(t *testing.T, f *migrationFixture) {
	t.Helper()
	if !f.catalog.CanMigrateLegacy() {
		t.Skip("legacy imports are disabled in server builds")
	}
}

func assertNoInlineCredentials(t *testing.T, flow string) {
	t.Helper()
	for _, forbidden := range []string{"authId", "authPassword", "dnAccounts", "pw-"} {
		if strings.Contains(flow, forbidden) {
			t.Fatalf("migrated flow still contains %q: %s", forbidden, flow)
		}
	}
}

const legacyScenarioFlow = `{"nodes":[` +
	`{"id":"phone-a","type":"phone","position":{"x":10},"data":{"dn":"0200","registerAuth":true,"authId":"alice","authPassword":"pw-alice","registerIntervalSeconds":120}},` +
	`{"id":"phone-b","type":"sipInstance","data":{"dn":"0201","registerAuth":false,"authPassword":"pw-disabled"}},` +
	`{"id":"phone-c","type":"phone","data":{"dn":"0202","registerAuth":true,"authId":"ghost"}},` +
	`{"id":"pool-shared","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"1000","endDn":"1099","authPassword":"pw-pool"}},` +
	`{"id":"pool-rows","type":"startPool","data":{"registerAuth":true,"startDn":"2000","endDn":"2001","dnAccounts":[{"dn":"2000","authId":"u2000","password":"pw-2000"},{"dn":"2001","authId":"u2001","password":"pw-2001"}]}},` +
	`{"id":"trunk","type":"trunk","data":{"ani":"0100888"}}],"edges":[]}`

func TestRegisterOverlayMigrationBuildsOneProfilePerScenario(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	loaded, err := f.load(t)
	if err != nil {
		t.Fatal(err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	for _, kept := range []string{`"registerAuth":false`, `"registerIntervalSeconds":120`, `"ani":"0100888"`, `"position":{"x":10}`, `"startDn":"1000"`, `"dn":"0202"`} {
		if !strings.Contains(loaded.FlowData, kept) {
			t.Fatalf("migrated flow lost %s: %s", kept, loaded.FlowData)
		}
	}
	if f.repo.replacements != 1 || f.repo.scenario.FlowData != loaded.FlowData {
		t.Fatalf("stored flow was not replaced once: replacements=%d", f.repo.replacements)
	}

	profiles := f.profiles(t)
	wantID := uuid.NewSHA1(uuid.NameSpaceURL, []byte(`["workspace-a","scenario-a","2026-01-02T02:04:05Z"]`)).String()
	if len(profiles) != 1 {
		t.Fatalf("profiles = %+v, want one per scenario", profiles)
	}
	want := registerprofile.Profile{ID: wantID, Revision: profiles[0].Revision, Name: "Outbound · REGISTER", DNCount: 104}
	if profiles[0] != want {
		t.Fatalf("profile = %+v, want %+v", profiles[0], want)
	}
	detail, err := f.catalog.Get(migrationWorkspace, wantID)
	if err != nil {
		t.Fatal(err)
	}
	wantAccounts := []registerprofile.Account{
		{DN: "0200", AuthID: "alice", HasPassword: true}, {DN: "0201", HasPassword: true},
		{DN: "2000", AuthID: "u2000", HasPassword: true}, {DN: "2001", AuthID: "u2001", HasPassword: true},
	}
	wantRanges := []registerprofile.Range{{StartDN: "1000", EndDN: "1099", HasPassword: true}}
	if !slices.Equal(detail.Accounts, wantAccounts) || !slices.Equal(detail.Ranges, wantRanges) {
		t.Fatalf("detail = %+v, want accounts %+v and ranges %+v", detail, wantAccounts, wantRanges)
	}
	overlay := f.resolve(t, profiles[0], "0200", "0201", "0202", "1050", "2001")
	wantOverlay := map[string]execution.DNAccount{
		"0200": {AuthID: "alice", Password: "pw-alice"},
		"0201": {AuthID: "0201", Password: "pw-disabled"},
		"1050": {AuthID: "1050", Password: "pw-pool"},
		"2001": {AuthID: "u2001", Password: "pw-2001"},
	}
	if !reflect.DeepEqual(overlay.Accounts, wantOverlay) || !slices.Equal(overlay.Unmatched, []string{"0202"}) {
		t.Fatalf("overlay = %+v, want %+v with 0202 unmatched", overlay, wantOverlay)
	}

	again, err := f.load(t)
	if err != nil || again.FlowData != loaded.FlowData || f.repo.replacements != 1 || len(f.profiles(t)) != 1 {
		t.Fatalf("second load err=%v replacements=%d profiles=%d", err, f.repo.replacements, len(f.profiles(t)))
	}
}

func TestRegisterOverlayMigrationRenamesProfileOnNameClash(t *testing.T) {
	f := newMigrationFixture(t, "Out\tbound", `{"nodes":[{"id":"p","type":"phone","data":{"dn":"0200","registerAuth":true,"authPassword":"pw-alice"}}]}`)
	skipOnServer(t, f)
	if _, err := f.catalog.Save(migrationWorkspace, registerprofile.Input{Name: "outbound · register"}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	wantID := uuid.NewSHA1(uuid.NameSpaceURL, []byte(`["workspace-a","scenario-a","2026-01-02T02:04:05Z"]`)).String()
	profiles := f.profiles(t)
	if len(profiles) != 2 || profiles[1].ID != wantID || profiles[1].Name != "Outbound · REGISTER ("+wantID[:8]+")" {
		t.Fatalf("profiles = %+v, want the migrated profile renamed with its id prefix", profiles)
	}
}

func TestRegisterOverlayMigrationStripsCredentialsWithoutPasswords(t *testing.T) {
	f := newMigrationFixture(t, "Draft", `{"nodes":[`+
		`{"id":"no-password","type":"phone","data":{"dn":"0200","registerAuth":true,"authId":"alice","authPassword":""}},`+
		`{"id":"no-dn","type":"phone","data":{"registerAuth":true,"authPassword":"pw-orphan"}},`+
		`{"id":"no-range","type":"phonePool","data":{"registerAuth":true,"authPassword":"pw-pool"}},`+
		`{"id":"empty-rows","type":"phonePool","data":{"startDn":"1","endDn":"2","dnAccounts":[]}}]}`)
	skipOnServer(t, f)
	loaded, err := f.load(t)
	if err != nil {
		t.Fatal(err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	if !strings.Contains(loaded.FlowData, `"registerAuth":true`) || f.repo.replacements != 1 {
		t.Fatalf("flow = %s, replacements = %d", loaded.FlowData, f.repo.replacements)
	}
	if profiles := f.profiles(t); len(profiles) != 0 || f.keys.calls != 0 {
		t.Fatalf("credentials without a usable account created %+v after %d key reads", profiles, f.keys.calls)
	}
}

func TestRegisterOverlayMigrationSplitsPoolRangeByDNLength(t *testing.T) {
	f := newMigrationFixture(t, "Pool", `{"nodes":[`+
		`{"id":"pool","type":"phonePool","data":{"registerAuth":true,"startDn":"98","endDn":"102","authPassword":"pw-pool"}},`+
		`{"id":"same-a","type":"phone","data":{"dn":"0200","registerAuth":true,"authId":"alice","authPassword":"pw-alice"}},`+
		`{"id":"same-b","type":"phone","data":{"dn":" 0200 ","registerAuth":true,"authId":"alice","authPassword":"pw-alice"}}]}`)
	skipOnServer(t, f)
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	profiles := f.profiles(t)
	if len(profiles) != 1 || profiles[0].DNCount != 6 {
		t.Fatalf("profiles = %+v, want one profile with five pool DNs and one shared phone account", profiles)
	}
	overlay := f.resolve(t, profiles[0], "98", "99", "100", "102", "098", "103", "0200")
	want := map[string]execution.DNAccount{
		"98":   {AuthID: "98", Password: "pw-pool"},
		"99":   {AuthID: "99", Password: "pw-pool"},
		"100":  {AuthID: "100", Password: "pw-pool"},
		"102":  {AuthID: "102", Password: "pw-pool"},
		"0200": {AuthID: "alice", Password: "pw-alice"},
	}
	if !reflect.DeepEqual(overlay.Accounts, want) || !slices.Equal(overlay.Unmatched, []string{"098", "103"}) {
		t.Fatalf("overlay = %+v, want %+v", overlay, want)
	}
}

func TestRegisterOverlayMigrationRetriesAfterFailedStoreWrite(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	f.store.failInsert = 1
	_, err := f.load(t)
	if !errors.Is(err, registerprofile.ErrUnavailable) || strings.Contains(err.Error(), "pw-") {
		t.Fatalf("load error = %v, want a bare ErrUnavailable", err)
	}
	if f.repo.scenario.FlowData != legacyScenarioFlow || f.repo.replacements != 0 || len(f.profiles(t)) != 0 {
		t.Fatalf("failed store write changed state: replacements=%d profiles=%+v", f.repo.replacements, f.profiles(t))
	}
	loaded, err := f.load(t)
	if err != nil {
		t.Fatalf("retry error = %v", err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	profiles := f.profiles(t)
	if f.repo.replacements != 1 || len(profiles) != 1 || f.resolve(t, profiles[0], "0200").Accounts["0200"].Password != "pw-alice" {
		t.Fatalf("retry result replacements=%d profiles=%+v", f.repo.replacements, profiles)
	}
}

func TestRegisterOverlayMigrationRetriesAfterFailedFlowSwap(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	f.repo.failReplace = 1
	if _, err := f.load(t); err == nil {
		t.Fatal("load succeeded although the flow was not replaced")
	}
	if f.repo.scenario.FlowData != legacyScenarioFlow || f.repo.replacements != 0 {
		t.Fatalf("failed swap changed the stored flow: %s", f.repo.scenario.FlowData)
	}
	loaded, err := f.load(t)
	if err != nil {
		t.Fatalf("retry error = %v", err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	if profiles := f.profiles(t); f.repo.replacements != 1 || len(profiles) != 1 {
		t.Fatalf("retry result replacements=%d profiles=%+v, want the first profile reused", f.repo.replacements, profiles)
	}
}

func TestRegisterOverlayMigrationLeavesFlowToRacingWriter(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	const racing = `{"nodes":[{"id":"phone-a","type":"phone","data":{"dn":"0200","registerAuth":true,"authPassword":"pw-newer"}}]}`
	f.repo.beforeReplace = func() {
		f.repo.beforeReplace = nil
		f.repo.scenario.FlowData = racing
		f.repo.scenario.UpdatedAt = f.repo.scenario.UpdatedAt.Add(time.Minute)
	}
	if _, err := f.load(t); err == nil || strings.Contains(err.Error(), "pw-") {
		t.Fatalf("load error = %v, want a compare-and-swap failure without credentials", err)
	}
	if f.repo.scenario.FlowData != racing || f.repo.replacements != 0 {
		t.Fatalf("migration overwrote the racing writer: %s", f.repo.scenario.FlowData)
	}
	loaded, err := f.load(t)
	if err != nil {
		t.Fatalf("retry error = %v", err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	wantID := uuid.NewSHA1(uuid.NameSpaceURL, []byte(`["workspace-a","scenario-a","2026-01-02T02:05:05Z"]`)).String()
	detail, err := f.catalog.Get(migrationWorkspace, wantID)
	if err != nil || detail.DNCount != 1 {
		t.Fatalf("profile for the racing flow = %+v, %v", detail, err)
	}
	if overlay := f.resolve(t, registerprofile.Profile{ID: detail.ID, Revision: detail.Revision}, "0200"); overlay.Accounts["0200"].Password != "pw-newer" {
		t.Fatalf("racing flow credentials = %+v", overlay)
	}
}

func TestRegisterOverlayMigrationStopsWhenStoredProfileDiffers(t *testing.T) {
	stored := `{"nodes":[{"id":"phone-a","type":"phone","data":{"dn":"0200","registerAuth":true,"authPassword":"pw-alice"}}]}`
	f := newMigrationFixture(t, "Outbound", stored)
	skipOnServer(t, f)
	wantID := uuid.NewSHA1(uuid.NameSpaceURL, []byte(`["workspace-a","scenario-a","2026-01-02T02:04:05Z"]`)).String()
	if _, err := f.catalog.ImportLegacy(migrationWorkspace, registerprofile.LegacyImport{
		ID: wantID, Name: "Earlier", Accounts: []registerprofile.AccountInput{{DN: "0200", Password: "pw-other"}},
	}); err != nil {
		t.Fatal(err)
	}
	_, err := f.load(t)
	if !errors.Is(err, registerprofile.ErrChanged) || strings.Contains(err.Error(), "pw-") {
		t.Fatalf("load error = %v, want a bare ErrChanged", err)
	}
	if f.repo.scenario.FlowData != stored || f.repo.replacements != 0 {
		t.Fatalf("flow replaced although the stored profile differs: %s", f.repo.scenario.FlowData)
	}
}

func TestRegisterOverlayMigrationIsRefusedOnServer(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	if f.catalog.CanMigrateLegacy() {
		t.Skip("desktop-only contract")
	}
	_, err := f.load(t)
	if err == nil || err.Error() != "register_profile_migration_required" {
		t.Fatalf("load error = %v", err)
	}
	if f.repo.replacements != 0 || f.repo.scenario.FlowData != legacyScenarioFlow || len(f.profiles(t)) != 0 || f.keys.calls != 0 {
		t.Fatalf("server migration changed state: replacements=%d key reads=%d", f.repo.replacements, f.keys.calls)
	}
}

func TestRegisterOverlayLoadReturnsCleanFlowWithoutProfileAccess(t *testing.T) {
	const clean = `{"nodes":[{"id":"p","type":"phone","data":{"dn":"0200","registerAuth":true}},{"id":"pool","type":"phonePool","data":{"registerAuth":true,"startDn":"1000","endDn":"1099"}}]}`
	f := newMigrationFixture(t, "Clean", clean)
	loaded, err := NewProfiledRepository(f.repo, nil).LoadScenario(t.Context(), "scenario-a")
	if err != nil || loaded.FlowData != clean || f.repo.replacements != 0 {
		t.Fatalf("clean load = %+v, %v", loaded, err)
	}
}

const conflictingScenarioFlow = `{"nodes":[` +
	`{"id":"first","type":"phone","data":{"dn":"0200","registerAuth":true,"authId":"alice","authPassword":"pw-one"}},` +
	`{"id":"second","type":"phone","data":{"dn":"0200","registerAuth":true,"authId":"alice","authPassword":"pw-two"}},` +
	`{"id":"pool","type":"phonePool","data":{"registerAuth":true,"startDn":"0100","endDn":"0199","authPassword":"pw-pool"}},` +
	`{"id":"inside","type":"phone","data":{"dn":"0150","registerAuth":true,"authPassword":"pw-inside"}},` +
	`{"id":"repeat","type":"phone","data":{"dn":"0200","registerAuth":false,"authId":"alice","authPassword":"pw-two"}},` +
	`{"id":"third","type":"phone","data":{"dn":"0200","registerAuth":true,"authPassword":"pw-three"}},` +
	`{"id":"odd","type":"phone","data":{"dn":"0300","registerAuth":true,"authId":"a\"b","authPassword":"pw-tab\tend"}}]}`

func conflictingScenarioIDs() []string {
	return []string{
		uuid.NewSHA1(uuid.NameSpaceURL, []byte(`["workspace-a","scenario-a","2026-01-02T02:04:05Z"]`)).String(),
		uuid.NewSHA1(uuid.NameSpaceURL, []byte(`["workspace-a","scenario-a","2026-01-02T02:04:05Z",2]`)).String(),
		uuid.NewSHA1(uuid.NameSpaceURL, []byte(`["workspace-a","scenario-a","2026-01-02T02:04:05Z",3]`)).String(),
	}
}

func TestRegisterOverlayMigrationSpreadsConflictingCredentialsOverLayers(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", conflictingScenarioFlow)
	skipOnServer(t, f)
	if _, err := f.catalog.Save(migrationWorkspace, registerprofile.Input{Name: "outbound · register (3)"}); err != nil {
		t.Fatal(err)
	}
	loaded, err := f.load(t)
	if err != nil {
		t.Fatalf("conflicting legacy credentials locked the scenario out: %v", err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	if f.repo.replacements != 1 {
		t.Fatalf("replacements = %d, want 1", f.repo.replacements)
	}

	ids := conflictingScenarioIDs()
	names := []string{"Outbound · REGISTER", "Outbound · REGISTER (2)", "Outbound · REGISTER (3) (" + ids[2][:8] + ")"}
	accounts := [][]registerprofile.Account{
		{{DN: "0200", AuthID: "alice", HasPassword: true}, {DN: "0300", AuthID: `a"b`, HasPassword: true}},
		{{DN: "0200", AuthID: "alice", HasPassword: true}, {DN: "0150", HasPassword: true}},
		{{DN: "0200", HasPassword: true}},
	}
	passwords := []map[string]execution.DNAccount{
		{"0200": {AuthID: "alice", Password: "pw-one"}, "0150": {AuthID: "0150", Password: "pw-pool"}},
		{"0200": {AuthID: "alice", Password: "pw-two"}, "0150": {AuthID: "0150", Password: "pw-inside"}},
		{"0200": {AuthID: "0200", Password: "pw-three"}},
	}
	if profiles := f.profiles(t); len(profiles) != 4 {
		t.Fatalf("profiles = %+v, want three layers beside the existing profile", profiles)
	}
	for layer, id := range ids {
		detail, err := f.catalog.Get(migrationWorkspace, id)
		if err != nil {
			t.Fatalf("layer %d (%s): %v", layer+1, id, err)
		}
		if detail.Name != names[layer] || !slices.Equal(detail.Accounts, accounts[layer]) || len(detail.Ranges) != 1-min(layer, 1) {
			t.Fatalf("layer %d = %+v, want name %q and accounts %+v", layer+1, detail, names[layer], accounts[layer])
		}
		overlay := f.resolve(t, registerprofile.Profile{ID: detail.ID, Revision: detail.Revision}, "0200", "0150")
		if !reflect.DeepEqual(overlay.Accounts, passwords[layer]) {
			t.Fatalf("layer %d resolves %+v, want %+v", layer+1, overlay.Accounts, passwords[layer])
		}
	}
}

func TestRegisterOverlayMigrationKeepsFlowUntilEveryLayerIsStored(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", conflictingScenarioFlow)
	skipOnServer(t, f)
	f.store.failInsert = 2
	_, err := f.load(t)
	if !errors.Is(err, registerprofile.ErrUnavailable) || strings.Contains(err.Error(), "pw-") {
		t.Fatalf("load error = %v, want a bare ErrUnavailable", err)
	}
	if f.repo.scenario.FlowData != conflictingScenarioFlow || f.repo.replacements != 0 {
		t.Fatalf("flow replaced although the second layer was not stored: %s", f.repo.scenario.FlowData)
	}
	if profiles := f.profiles(t); len(profiles) != 1 {
		t.Fatalf("profiles after the failed layer = %+v, want only the first layer", profiles)
	}
	loaded, err := f.load(t)
	if err != nil {
		t.Fatalf("retry error = %v", err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	profiles := f.profiles(t)
	if f.repo.replacements != 1 || len(profiles) != 3 {
		t.Fatalf("retry result replacements=%d profiles=%+v, want the first layer reused and two more stored", f.repo.replacements, profiles)
	}
	for layer, id := range conflictingScenarioIDs() {
		if _, err := f.catalog.Get(migrationWorkspace, id); err != nil {
			t.Fatalf("layer %d missing after retry: %v", layer+1, err)
		}
	}
}

func TestRegisterOverlayMigratedMalformedAccountIsKeptButNeverResolved(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", conflictingScenarioFlow)
	skipOnServer(t, f)
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	first, err := f.catalog.Get(migrationWorkspace, conflictingScenarioIDs()[0])
	if err != nil {
		t.Fatal(err)
	}
	overlay, err := f.catalog.Resolve(t.Context(), migrationWorkspace, first.ID, first.Revision, []string{"0200", "0300"})
	if !errors.Is(err, registerprofile.ErrInvalid) || len(overlay.Accounts) != 0 {
		t.Fatalf("Resolve() with the malformed legacy account = %+v, %v; want ErrInvalid and no accounts", overlay, err)
	}
}

func TestRegisterOverlayMigrationAcceptsFlowAlreadyCleanedByConcurrentLoad(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	const cleaned = `{"edges":[],"nodes":[{"id":"phone-a","type":"phone","data":{"dn":"0200","registerAuth":true}}]}`
	f.repo.beforeReplace = func() {
		f.repo.beforeReplace = nil
		f.repo.scenario.FlowData = cleaned
	}
	loaded, err := f.load(t)
	if err != nil {
		t.Fatalf("load error = %v, want the row another loader already migrated", err)
	}
	if loaded.FlowData != cleaned || f.repo.replacements != 0 {
		t.Fatalf("loaded %s after %d replacements, want the concurrently cleaned row untouched", loaded.FlowData, f.repo.replacements)
	}
	if profiles := f.profiles(t); len(profiles) != 1 {
		t.Fatalf("profiles = %+v, want the single migrated profile", profiles)
	}
}

func (f *migrationFixture) pins(t *testing.T) map[string]string {
	t.Helper()
	selection, err := f.catalog.Selection(migrationWorkspace)
	if err != nil {
		t.Fatal(err)
	}
	if selection.DefaultProfileID != "" {
		t.Fatalf("migration changed the workspace default to %q", selection.DefaultProfileID)
	}
	return selection.Pins
}

func (f *migrationFixture) profile(t *testing.T, name string) registerprofile.Profile {
	t.Helper()
	profile, err := f.catalog.Save(migrationWorkspace, registerprofile.Input{Name: name})
	if err != nil {
		t.Fatal(err)
	}
	return profile
}

func TestRegisterOverlayMigrationPinsScenarioToItsFirstLayer(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", conflictingScenarioFlow)
	skipOnServer(t, f)
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"scenario-a": conflictingScenarioIDs()[0]}
	if pins := f.pins(t); !reflect.DeepEqual(pins, want) {
		t.Fatalf("pins = %v, want %v", pins, want)
	}
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	if pins := f.pins(t); !reflect.DeepEqual(pins, want) {
		t.Fatalf("pins after a second load = %v, want %v", pins, want)
	}
}

func TestRegisterOverlayMigrationKeepsAnExistingPin(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	chosen := f.profile(t, "Chosen by the user")
	if err := f.catalog.Pin(migrationWorkspace, "scenario-a", chosen.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	if pins := f.pins(t); !reflect.DeepEqual(pins, map[string]string{"scenario-a": chosen.ID}) || f.repo.replacements != 1 {
		t.Fatalf("pins = %v after %d replacements, want the user's pin kept", pins, f.repo.replacements)
	}
}

func TestRegisterOverlayMigrationLoadsEvenWhenThePinCannotBeWritten(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	f.store.pinErr = errors.New("disk full")
	loaded, err := f.load(t)
	if err != nil {
		t.Fatalf("load error = %v, want the migrated scenario although the pin failed", err)
	}
	assertNoInlineCredentials(t, loaded.FlowData)
	if pins := f.pins(t); len(pins) != 0 || f.repo.replacements != 1 || len(f.profiles(t)) != 1 {
		t.Fatalf("pins = %v, replacements = %d", pins, f.repo.replacements)
	}
}

func TestRegisterOverlayMigrationLoserOfConcurrentLoadWritesNoPin(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", legacyScenarioFlow)
	skipOnServer(t, f)
	f.repo.beforeReplace = func() {
		f.repo.beforeReplace = nil
		f.repo.scenario.FlowData = `{"edges":[],"nodes":[{"id":"phone-a","type":"phone","data":{"dn":"0200","registerAuth":true}}]}`
	}
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	if pins := f.pins(t); len(pins) != 0 {
		t.Fatalf("losing loader wrote pins %v", pins)
	}
}

func TestRegisterOverlayMigrationWithoutCredentialsWritesNoPin(t *testing.T) {
	f := newMigrationFixture(t, "Draft", `{"nodes":[{"id":"p","type":"phone","data":{"dn":"0200","registerAuth":true,"authId":"alice"}}]}`)
	skipOnServer(t, f)
	if _, err := f.load(t); err != nil {
		t.Fatal(err)
	}
	if pins := f.pins(t); len(pins) != 0 || f.repo.replacements != 1 {
		t.Fatalf("pins = %v, replacements = %d; want a cleaned flow and no pin", pins, f.repo.replacements)
	}
}

func TestRegisterOverlayDeleteScenarioClearsItsPin(t *testing.T) {
	f := newMigrationFixture(t, "Outbound", `{"nodes":[]}`)
	profile := f.profile(t, "Lab")
	for _, scenarioID := range []string{"scenario-a", "scenario-b"} {
		if err := f.catalog.Pin(migrationWorkspace, scenarioID, profile.ID); err != nil {
			t.Fatal(err)
		}
	}
	repository := NewProfiledRepository(f.repo, f.catalog)
	keyReads := f.keys.calls

	f.repo.deleteErr = errors.New("database is locked")
	if err := repository.DeleteScenario(t.Context(), "scenario-a"); err == nil {
		t.Fatal("DeleteScenario() hid the repository failure")
	}
	if pins := f.pins(t); len(pins) != 2 {
		t.Fatalf("pin cleared although the scenario was not deleted: %v", pins)
	}

	f.repo.deleteErr = nil
	if err := repository.DeleteScenario(t.Context(), "scenario-a"); err != nil {
		t.Fatal(err)
	}
	if pins := f.pins(t); !reflect.DeepEqual(pins, map[string]string{"scenario-b": profile.ID}) || !slices.Equal(f.repo.deleted, []string{"scenario-a"}) {
		t.Fatalf("pins = %v after deleting %v, want only scenario-b pinned", pins, f.repo.deleted)
	}

	f.store.pinErr = errors.New("disk full")
	if err := repository.DeleteScenario(t.Context(), "scenario-b"); err != nil {
		t.Fatalf("DeleteScenario() error = %v, want the delete to succeed although the pin stayed", err)
	}
	if !slices.Equal(f.repo.deleted, []string{"scenario-a", "scenario-b"}) || f.keys.calls != keyReads {
		t.Fatalf("deleted = %v with %d keyring reads", f.repo.deleted, f.keys.calls-keyReads)
	}

	if err := NewProfiledRepository(f.repo, nil).DeleteScenario(t.Context(), "scenario-c"); err != nil {
		t.Fatalf("DeleteScenario() without a catalog error = %v", err)
	}
}
