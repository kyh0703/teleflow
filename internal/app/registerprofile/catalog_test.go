package registerprofile_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"

	sqliteprofile "teleflow/internal/adapters/sqlite/registerprofile"
	"teleflow/internal/app/registerprofile"
	"teleflow/internal/core/execution/domain"
)

type memoryKeys struct {
	mu       sync.Mutex
	keys     map[string][]byte
	shared   []byte
	failure  error
	calls    int
	scope    string
	scopeErr error
}

func (k *memoryKeys) Scope() (string, error) {
	if k.scopeErr != nil {
		return "", k.scopeErr
	}
	if k.scope == "" {
		return "desktop", nil
	}
	return k.scope, nil
}

func (k *memoryKeys) Key(workspaceID string, create bool) ([]byte, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.calls++
	if k.failure != nil {
		return nil, k.failure
	}
	if k.shared != nil {
		return k.shared, nil
	}
	key, ok := k.keys[workspaceID]
	if !ok {
		if !create {
			return nil, registerprofile.ErrVaultNotFound
		}
		key = bytes.Repeat([]byte{byte(len(k.keys) + 1)}, 32)
		k.keys[workspaceID] = key
	}
	return key, nil
}

type memoryLegacy struct {
	values    map[string]map[string]string
	listErr   error
	getErr    error
	deleteErr error
}

func (v *memoryLegacy) ListUsers(workspaceID string) ([]string, error) {
	if v.listErr != nil {
		return nil, v.listErr
	}
	users := make([]string, 0, len(v.values[workspaceID]))
	for user := range v.values[workspaceID] {
		users = append(users, user)
	}
	slices.Sort(users)
	return users, nil
}

func (v *memoryLegacy) Get(workspaceID, user string) (string, error) {
	if v.getErr != nil {
		return "", v.getErr
	}
	value, ok := v.values[workspaceID][user]
	if !ok {
		return "", registerprofile.ErrVaultNotFound
	}
	return value, nil
}

func (v *memoryLegacy) Delete(workspaceID, user string) error {
	if v.deleteErr != nil {
		return v.deleteErr
	}
	if _, ok := v.values[workspaceID][user]; !ok {
		return registerprofile.ErrVaultNotFound
	}
	delete(v.values[workspaceID], user)
	return nil
}

type hookedStore struct {
	registerprofile.Store
	loaded    func(*registerprofile.Record)
	insertErr error
	getErr    error
	reads     int
}

func (s *hookedStore) List(ctx context.Context, scope string) ([]registerprofile.Record, error) {
	s.reads++
	return s.Store.List(ctx, scope)
}

func (s *hookedStore) Get(ctx context.Context, scope, id string) (registerprofile.Record, error) {
	s.reads++
	if s.getErr != nil {
		return registerprofile.Record{}, s.getErr
	}
	record, err := s.Store.Get(ctx, scope, id)
	if err == nil && s.loaded != nil {
		s.loaded(&record)
	}
	return record, err
}

func (s *hookedStore) Insert(ctx context.Context, record registerprofile.Record) error {
	if s.insertErr != nil {
		return s.insertErr
	}
	return s.Store.Insert(ctx, record)
}

type fixture struct {
	active string
	keys   *memoryKeys
	legacy *memoryLegacy
	repo   *sqliteprofile.Repository
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	repo, err := sqliteprofile.NewRepository(filepath.Join(t.TempDir(), "register-profiles.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repo.Close() })
	return &fixture{
		active: "workspace-a",
		keys:   &memoryKeys{keys: map[string][]byte{}},
		legacy: &memoryLegacy{values: map[string]map[string]string{}},
		repo:   repo,
	}
}

func (f *fixture) catalog(store registerprofile.Store) *registerprofile.Catalog {
	return registerprofile.New(store, f.keys, f.legacy, func() (string, error) { return f.active, nil })
}

func mustSave(t *testing.T, catalog *registerprofile.Catalog, workspaceID string, input registerprofile.Input) registerprofile.Profile {
	t.Helper()
	profile, err := catalog.Save(workspaceID, input)
	if err != nil {
		t.Fatalf("Save(%q) error = %v", input.Name, err)
	}
	return profile
}

func mustResolve(t *testing.T, catalog *registerprofile.Catalog, workspaceID string, profile registerprofile.Profile, dns ...string) domain.RegisterOverlay {
	t.Helper()
	overlay, err := catalog.Resolve(t.Context(), workspaceID, profile.ID, profile.Revision, dns)
	if err != nil {
		t.Fatalf("Resolve(%v) error = %v", dns, err)
	}
	return overlay
}

func assertNoSecret(t *testing.T, value any, secrets ...string) {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	text := string(encoded) + fmt.Sprintf("%+v", value)
	for _, secret := range secrets {
		if strings.Contains(text, secret) {
			t.Fatalf("%T exposed a password: %s", value, text)
		}
	}
}

func TestRegisterOverlayResolveMatchesAccountThenRangeThenDefault(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{
		Name:    " Lab A ",
		Default: &registerprofile.DefaultInput{AuthID: " shared ", Password: "pw-default"},
		Accounts: []registerprofile.AccountInput{
			{DN: " 0200 ", AuthID: " alice ", Password: " pw alice "},
			{DN: "0300", Password: "pw-0300"},
			{DN: "desk-7", AuthID: "seven", Password: "pw-desk"},
		},
		Ranges: []registerprofile.RangeInput{{StartDN: "1100", EndDN: "1199", Password: "pw-range"}},
	})
	overlay := mustResolve(t, catalog, f.active, profile, "0200", "0300", "desk-7", "1100", "1150", "1199", "7000")
	want := map[string]domain.DNAccount{
		"0200":   {AuthID: "alice", Password: " pw alice "},
		"0300":   {AuthID: "0300", Password: "pw-0300"},
		"desk-7": {AuthID: "seven", Password: "pw-desk"},
		"1100":   {AuthID: "1100", Password: "pw-range"},
		"1150":   {AuthID: "1150", Password: "pw-range"},
		"1199":   {AuthID: "1199", Password: "pw-range"},
		"7000":   {AuthID: "shared", Password: "pw-default"},
	}
	if len(overlay.Unmatched) != 0 || !reflect.DeepEqual(overlay.Accounts, want) {
		t.Fatalf("overlay = %+v, want accounts %+v", overlay, want)
	}
}

func TestRegisterOverlayResolveFallsBackToDNForBlankDefaultAuthID(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{
		Name:    "Default only",
		Default: &registerprofile.DefaultInput{Password: "pw-default"},
	})
	overlay := mustResolve(t, catalog, f.active, profile, "0200", "", "0201")
	want := map[string]domain.DNAccount{
		"0200": {AuthID: "0200", Password: "pw-default"},
		"0201": {AuthID: "0201", Password: "pw-default"},
	}
	if !slices.Equal(overlay.Unmatched, []string{""}) || !reflect.DeepEqual(overlay.Accounts, want) {
		t.Fatalf("overlay = %+v, want %+v", overlay, want)
	}
}

func TestRegisterOverlayResolveKeepsLeadingZerosAndReportsUnmatched(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{
		Name:     "Zeros",
		Accounts: []registerprofile.AccountInput{{DN: "0200", Password: "pw-0200"}},
		Ranges: []registerprofile.RangeInput{
			{StartDN: "0100", EndDN: "0199", Password: "pw-range"},
			{StartDN: "300", EndDN: "399", Password: "pw-short"},
		},
	})
	overlay := mustResolve(t, catalog, f.active, profile, "200", "0200", "150", "0150", "00150", "015a", "0099", "0200 ", "200", "35", "350", "3500", "")
	want := map[string]domain.DNAccount{
		"0200": {AuthID: "0200", Password: "pw-0200"},
		"0150": {AuthID: "0150", Password: "pw-range"},
		"350":  {AuthID: "350", Password: "pw-short"},
	}
	if !reflect.DeepEqual(overlay.Accounts, want) {
		t.Fatalf("accounts = %+v, want %+v", overlay.Accounts, want)
	}
	if unmatched := []string{"200", "150", "00150", "015a", "0099", "0200 ", "35", "3500", ""}; !slices.Equal(overlay.Unmatched, unmatched) {
		t.Fatalf("unmatched = %q, want %q in request order", overlay.Unmatched, unmatched)
	}
}

func TestRegisterOverlaySaveRejectsOverlapsAndLimits(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	account := func(dn string) registerprofile.AccountInput {
		return registerprofile.AccountInput{DN: dn, Password: "pw"}
	}
	span := func(start, end string) registerprofile.RangeInput {
		return registerprofile.RangeInput{StartDN: start, EndDN: end, Password: "pw"}
	}
	manyAccounts := func(count int) []registerprofile.AccountInput {
		accounts := make([]registerprofile.AccountInput, count)
		for i := range accounts {
			accounts[i] = account(fmt.Sprintf("a%05d", i))
		}
		return accounts
	}
	manyRanges := func(count int) []registerprofile.RangeInput {
		ranges := make([]registerprofile.RangeInput, count)
		for i := range ranges {
			ranges[i] = span(fmt.Sprintf("%03d0", i), fmt.Sprintf("%03d9", i))
		}
		return ranges
	}
	invalid := map[string]registerprofile.Input{
		"blank name":               {Name: " ", Accounts: []registerprofile.AccountInput{account("1")}},
		"control in name":          {Name: "line\nbreak"},
		"duplicate account":        {Name: "n", Accounts: []registerprofile.AccountInput{account("0200"), account(" 0200 ")}},
		"account inside range":     {Name: "n", Accounts: []registerprofile.AccountInput{account("0150")}, Ranges: []registerprofile.RangeInput{span("0100", "0199")}},
		"overlapping ranges":       {Name: "n", Ranges: []registerprofile.RangeInput{span("0100", "0199"), span("0199", "0250")}},
		"nested ranges":            {Name: "n", Ranges: []registerprofile.RangeInput{span("0150", "0160"), span("0100", "0199")}},
		"range above 10000":        {Name: "n", Ranges: []registerprofile.RangeInput{span("00000", "10000")}},
		"range lengths differ":     {Name: "n", Ranges: []registerprofile.RangeInput{span("99", "101")}},
		"range not digits":         {Name: "n", Ranges: []registerprofile.RangeInput{span("10a0", "10a9")}},
		"range end before start":   {Name: "n", Ranges: []registerprofile.RangeInput{span("0200", "0199")}},
		"blank range bound":        {Name: "n", Ranges: []registerprofile.RangeInput{span("", "")}},
		"65 ranges":                {Name: "n", Ranges: manyRanges(65)},
		"10001 accounts":           {Name: "n", Accounts: manyAccounts(10001)},
		"blank account dn":         {Name: "n", Accounts: []registerprofile.AccountInput{account(" ")}},
		"wildcard account dn":      {Name: "n", Accounts: []registerprofile.AccountInput{account("*")}},
		"control in account dn":    {Name: "n", Accounts: []registerprofile.AccountInput{account("02\t00")}},
		"quote in auth id":         {Name: "n", Accounts: []registerprofile.AccountInput{{DN: "1", AuthID: `a"b`, Password: "pw"}}},
		"backslash in auth id":     {Name: "n", Accounts: []registerprofile.AccountInput{{DN: "1", AuthID: `a\b`, Password: "pw"}}},
		"control in auth id":       {Name: "n", Accounts: []registerprofile.AccountInput{{DN: "1", AuthID: "a\rb", Password: "pw"}}},
		"quote in default auth id": {Name: "n", Default: &registerprofile.DefaultInput{AuthID: `a"b`, Password: "pw"}},
		"control in password":      {Name: "n", Accounts: []registerprofile.AccountInput{{DN: "1", Password: "line\nbreak"}}},
		"kept new account secret":  {Name: "n", Accounts: []registerprofile.AccountInput{{DN: "1", KeepPassword: true}}},
		"kept new range secret":    {Name: "n", Ranges: []registerprofile.RangeInput{{StartDN: "1", EndDN: "2", KeepPassword: true}}},
		"kept new default secret":  {Name: "n", Default: &registerprofile.DefaultInput{AuthID: "shared", KeepPassword: true}},
		"revision without id":      {Name: "n", Revision: "0b6f5c5e-4f43-4d53-9c35-6f6f3b9d7b11"},
	}
	for name, input := range invalid {
		if _, err := catalog.Save(f.active, input); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s: Save() error = %v, want ErrInvalid", name, err)
		}
	}
	if profiles, err := catalog.List(f.active); err != nil || len(profiles) != 0 {
		t.Fatalf("rejected input left rows behind: %+v, %v", profiles, err)
	}
	valid := map[string]registerprofile.Input{
		"empty profile":            {Name: "Empty"},
		"range of exactly 10000":   {Name: "Full", Ranges: []registerprofile.RangeInput{span("0000", "9999")}},
		"adjacent ranges":          {Name: "Adjacent", Ranges: []registerprofile.RangeInput{span("0100", "0199"), span("0200", "0299")}},
		"same digits other length": {Name: "Lengths", Accounts: []registerprofile.AccountInput{account("11")}, Ranges: []registerprofile.RangeInput{span("20", "29"), span("100", "250")}},
		"64 ranges":                {Name: "Ranges", Ranges: manyRanges(64)},
		"10000 accounts":           {Name: "Accounts", Accounts: manyAccounts(10000)},
	}
	for name, input := range valid {
		if _, err := catalog.Save(f.active, input); err != nil {
			t.Fatalf("%s: Save() error = %v", name, err)
		}
	}
}

func TestRegisterOverlaySaveSummarizesWithoutPasswords(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	secrets := []string{"pw-default", "pw-alice", "pw-range"}
	profile := mustSave(t, catalog, f.active, registerprofile.Input{
		Name:     " Lab A ",
		Default:  &registerprofile.DefaultInput{AuthID: " shared ", Password: "pw-default"},
		Accounts: []registerprofile.AccountInput{{DN: " 0200 ", AuthID: " alice ", Password: "pw-alice"}, {DN: "0201", Password: "pw-alice"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: " 1000 ", EndDN: "1099", Password: "pw-range"}, {StartDN: "5", EndDN: "5", Password: "pw-range"}},
	})
	want := registerprofile.Profile{ID: profile.ID, Revision: profile.Revision, Name: "Lab A", HasDefault: true, DefaultAuthID: "shared", DNCount: 103}
	if profile.ID == "" || profile.Revision == "" || profile != want {
		t.Fatalf("profile = %+v, want %+v", profile, want)
	}
	listed, err := catalog.List(f.active)
	if err != nil || len(listed) != 1 || listed[0] != want {
		t.Fatalf("List() = %+v, %v; want %+v", listed, err, want)
	}
	detail, err := catalog.Get(f.active, profile.ID)
	if err != nil {
		t.Fatal(err)
	}
	wantDetail := registerprofile.Detail{
		ID: profile.ID, Revision: profile.Revision, Name: "Lab A", HasDefault: true, DefaultAuthID: "shared", DefaultHasPassword: true, DNCount: 103,
		Accounts: []registerprofile.Account{{DN: "0200", AuthID: "alice", HasPassword: true}, {DN: "0201", HasPassword: true}},
		Ranges:   []registerprofile.Range{{StartDN: "1000", EndDN: "1099", HasPassword: true}, {StartDN: "5", EndDN: "5", HasPassword: true}},
	}
	if !reflect.DeepEqual(detail, wantDetail) {
		t.Fatalf("detail = %+v, want %+v", detail, wantDetail)
	}
	encodedProfile, err := json.Marshal(profile)
	if err != nil {
		t.Fatal(err)
	}
	if wantProfileJSON := `{"id":"` + profile.ID + `","revision":"` + profile.Revision + `","name":"Lab A","hasDefault":true,"defaultAuthId":"shared","dnCount":103}`; string(encodedProfile) != wantProfileJSON {
		t.Fatalf("profile JSON = %s, want %s", encodedProfile, wantProfileJSON)
	}
	assertNoSecret(t, profile, secrets...)
	assertNoSecret(t, listed, secrets...)
	assertNoSecret(t, detail, secrets...)

	empty := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Empty"})
	emptyDetail, err := catalog.Get(f.active, empty.ID)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(emptyDetail)
	if err != nil {
		t.Fatal(err)
	}
	wantJSON := `{"id":"` + empty.ID + `","revision":"` + empty.Revision + `","name":"Empty","hasDefault":false,"defaultAuthId":"","defaultHasPassword":false,"dnCount":0,"accounts":[],"ranges":[]}`
	if string(encoded) != wantJSON {
		t.Fatalf("empty detail JSON = %s, want %s", encoded, wantJSON)
	}
}

func TestRegisterOverlayListIsSortedAndNeverNil(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profiles, err := catalog.List(f.active)
	if err != nil || profiles == nil || len(profiles) != 0 {
		t.Fatalf("empty List() = %#v, %v; want an empty non-nil list", profiles, err)
	}
	for _, name := range []string{"beta", "Alpha", "gamma"} {
		mustSave(t, catalog, f.active, registerprofile.Input{Name: name})
	}
	profiles, err = catalog.List(f.active)
	if err != nil || len(profiles) != 3 || profiles[0].Name != "Alpha" || profiles[1].Name != "beta" || profiles[2].Name != "gamma" {
		t.Fatalf("List() = %+v, %v; want Alpha, beta, gamma", profiles, err)
	}
}

func TestRegisterOverlaySavesAccountsWithoutPasswords(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	created := mustSave(t, catalog, f.active, registerprofile.Input{
		Name:     "No passwords",
		Default:  &registerprofile.DefaultInput{AuthID: "shared"},
		Accounts: []registerprofile.AccountInput{{DN: "0200", AuthID: "alice"}, {DN: "0201", Password: "pw-0201"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1001"}},
	})
	flags := func(profile registerprofile.Profile) []bool {
		t.Helper()
		detail, err := catalog.Get(f.active, profile.ID)
		if err != nil {
			t.Fatal(err)
		}
		return []bool{detail.DefaultHasPassword, detail.Accounts[0].HasPassword, detail.Accounts[1].HasPassword, detail.Ranges[0].HasPassword}
	}
	if got := flags(created); !slices.Equal(got, []bool{false, false, true, false}) {
		t.Fatalf("password flags = %v, want only 0201", got)
	}
	overlay := mustResolve(t, catalog, f.active, created, "0200", "0201", "1000", "9000")
	want := map[string]domain.DNAccount{
		"0200": {AuthID: "alice"},
		"0201": {AuthID: "0201", Password: "pw-0201"},
		"1000": {AuthID: "1000"},
		"9000": {AuthID: "shared"},
	}
	if len(overlay.Unmatched) != 0 || !reflect.DeepEqual(overlay.Accounts, want) {
		t.Fatalf("overlay = %+v, want %+v", overlay, want)
	}

	updated := mustSave(t, catalog, f.active, registerprofile.Input{
		ID: created.ID, Revision: created.Revision, Name: "No passwords",
		Default:  &registerprofile.DefaultInput{AuthID: "shared", KeepPassword: true},
		Accounts: []registerprofile.AccountInput{{DN: "0200", AuthID: "alice", Password: "pw-0200"}, {DN: "0201"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1001", KeepPassword: true}},
	})
	if got := flags(updated); !slices.Equal(got, []bool{false, true, false, false}) {
		t.Fatalf("password flags after the update = %v, want only 0200", got)
	}
	overlay = mustResolve(t, catalog, f.active, updated, "0200", "0201", "1000", "9000")
	want["0200"], want["0201"] = domain.DNAccount{AuthID: "alice", Password: "pw-0200"}, domain.DNAccount{AuthID: "0201"}
	if !reflect.DeepEqual(overlay.Accounts, want) {
		t.Fatalf("overlay after the update = %+v, want %+v", overlay, want)
	}
}

func TestRegisterOverlayUpdateKeepsMarkedPasswordsAndReplacesOthers(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	created := mustSave(t, catalog, f.active, registerprofile.Input{
		Name:     "Lab",
		Default:  &registerprofile.DefaultInput{AuthID: "shared", Password: "pw-default"},
		Accounts: []registerprofile.AccountInput{{DN: "0200", AuthID: "alice", Password: "pw-alice"}, {DN: "0201", Password: "pw-0201"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1099", Password: "pw-range"}},
	})
	updated := mustSave(t, catalog, f.active, registerprofile.Input{
		ID: created.ID, Revision: created.Revision, Name: "Lab B",
		Default:  &registerprofile.DefaultInput{AuthID: "other", KeepPassword: true},
		Accounts: []registerprofile.AccountInput{{DN: "0201", AuthID: "bob", Password: "pw-bob"}, {DN: "0200", AuthID: "alice2", KeepPassword: true}, {DN: "0202", Password: "pw-0202"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1099", KeepPassword: true}, {StartDN: "2000", EndDN: "2001", Password: "pw-second"}},
	})
	if updated.ID != created.ID || updated.Revision == created.Revision || updated.Name != "Lab B" || updated.DefaultAuthID != "other" || updated.DNCount != 105 {
		t.Fatalf("updated = %+v", updated)
	}
	if _, err := catalog.Resolve(t.Context(), f.active, created.ID, created.Revision, []string{"0200"}); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("old revision resolved: %v", err)
	}
	overlay := mustResolve(t, catalog, f.active, updated, "0200", "0201", "0202", "1050", "2001", "9000")
	want := map[string]domain.DNAccount{
		"0200": {AuthID: "alice2", Password: "pw-alice"},
		"0201": {AuthID: "bob", Password: "pw-bob"},
		"0202": {AuthID: "0202", Password: "pw-0202"},
		"1050": {AuthID: "1050", Password: "pw-range"},
		"2001": {AuthID: "2001", Password: "pw-second"},
		"9000": {AuthID: "other", Password: "pw-default"},
	}
	if !reflect.DeepEqual(overlay.Accounts, want) {
		t.Fatalf("overlay = %+v, want %+v", overlay, want)
	}

	for name, input := range map[string]registerprofile.Input{
		"kept password for a new dn":    {Accounts: []registerprofile.AccountInput{{DN: "0300", KeepPassword: true}}},
		"kept password for moved range": {Ranges: []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1098", KeepPassword: true}}},
	} {
		input.ID, input.Revision, input.Name = updated.ID, updated.Revision, "Lab B"
		if _, err := catalog.Save(f.active, input); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s: Save() error = %v, want ErrInvalid", name, err)
		}
	}

	trimmed := mustSave(t, catalog, f.active, registerprofile.Input{
		ID: updated.ID, Revision: updated.Revision, Name: "Lab B",
		Accounts: []registerprofile.AccountInput{{DN: "0200", KeepPassword: true}},
	})
	if trimmed.HasDefault || trimmed.DefaultAuthID != "" || trimmed.DNCount != 1 {
		t.Fatalf("whole row set was not replaced: %+v", trimmed)
	}
	overlay = mustResolve(t, catalog, f.active, trimmed, "0200", "0201", "1050", "9000")
	if !reflect.DeepEqual(overlay.Accounts, map[string]domain.DNAccount{"0200": {AuthID: "0200", Password: "pw-alice"}}) || !slices.Equal(overlay.Unmatched, []string{"0201", "1050", "9000"}) {
		t.Fatalf("overlay after removing rows = %+v", overlay)
	}
	if _, err := catalog.Save(f.active, registerprofile.Input{
		ID: trimmed.ID, Revision: trimmed.Revision, Name: "Lab B", Default: &registerprofile.DefaultInput{KeepPassword: true},
	}); !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("removed default account kept a password: %v", err)
	}
}

func TestRegisterOverlayRevisionConflictsOnUpdateAndDelete(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	first := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	second := mustSave(t, catalog, f.active, registerprofile.Input{ID: first.ID, Revision: first.Revision, Name: "Lab", Default: &registerprofile.DefaultInput{}})
	if _, err := catalog.Save(f.active, registerprofile.Input{ID: first.ID, Revision: first.Revision, Name: "Stale", Default: &registerprofile.DefaultInput{}}); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("stale update error = %v, want ErrChanged", err)
	}
	if err := catalog.Delete(f.active, first.ID, first.Revision); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("stale delete error = %v, want ErrChanged", err)
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != 1 || listed[0] != second {
		t.Fatalf("stale writes changed the row: %+v, %v", listed, err)
	}
	if err := catalog.Delete(f.active, "not-a-uuid", second.Revision); !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("malformed delete error = %v, want ErrInvalid", err)
	}
	if err := catalog.Delete(f.active, second.ID, second.Revision); err != nil {
		t.Fatal(err)
	}
	if err := catalog.Delete(f.active, second.ID, second.Revision); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("repeated delete error = %v, want ErrChanged", err)
	}
	if _, err := catalog.Get(f.active, second.ID); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("deleted profile Get() error = %v, want ErrChanged", err)
	}
	if _, err := catalog.Resolve(t.Context(), f.active, second.ID, second.Revision, []string{"1"}); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("deleted profile Resolve() error = %v, want ErrChanged", err)
	}
	if _, err := catalog.Save(f.active, registerprofile.Input{ID: second.ID, Revision: second.Revision, Name: "Lab"}); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("deleted profile Save() error = %v, want ErrChanged", err)
	}
}

func TestRegisterOverlayNameConflictIgnoresCase(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	office := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Office"})
	other := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Other"})
	if _, err := catalog.Save(f.active, registerprofile.Input{Name: " oFFICE "}); !errors.Is(err, registerprofile.ErrConflict) {
		t.Fatalf("duplicate create error = %v, want ErrConflict", err)
	}
	if _, err := catalog.Save(f.active, registerprofile.Input{ID: other.ID, Revision: other.Revision, Name: "OFFICE"}); !errors.Is(err, registerprofile.ErrConflict) {
		t.Fatalf("duplicate rename error = %v, want ErrConflict", err)
	}
	renamed := mustSave(t, catalog, f.active, registerprofile.Input{ID: office.ID, Revision: office.Revision, Name: "OFFICE"})
	if renamed.Name != "OFFICE" {
		t.Fatalf("own name could not change case: %+v", renamed)
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != 2 || listed[1] != other {
		t.Fatalf("conflicting rename changed the other row: %+v, %v", listed, err)
	}
}

func TestRegisterOverlayConcurrentSavesKeepNamesUnique(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	const writers = 8
	results := make(chan error, writers)
	for range writers {
		go func() {
			_, err := catalog.Save(f.active, registerprofile.Input{Name: "Same", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
			results <- err
		}()
	}
	saved := 0
	for range writers {
		if err := <-results; err == nil {
			saved++
		} else if !errors.Is(err, registerprofile.ErrConflict) {
			t.Fatalf("concurrent save error = %v, want ErrConflict", err)
		}
	}
	if saved != 1 {
		t.Fatalf("%d writers created the same name, want 1", saved)
	}
}

func TestRegisterOverlayTamperedBlobIsInvalid(t *testing.T) {
	f := newFixture(t)
	store := &hookedStore{Store: f.repo}
	catalog := f.catalog(store)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	for name, tamper := range map[string]func(*registerprofile.Record){
		"flipped ciphertext": func(record *registerprofile.Record) { record.Sealed[len(record.Sealed)-1] ^= 1 },
		"flipped nonce":      func(record *registerprofile.Record) { record.Sealed[0] ^= 1 },
		"truncated blob":     func(record *registerprofile.Record) { record.Sealed = record.Sealed[:8] },
		"empty blob":         func(record *registerprofile.Record) { record.Sealed = nil },
	} {
		store.loaded = tamper
		if _, err := catalog.Get(f.active, profile.ID); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s: Get() error = %v, want ErrInvalid", name, err)
		}
		if _, err := catalog.Resolve(t.Context(), f.active, profile.ID, profile.Revision, []string{"1"}); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s: Resolve() error = %v, want ErrInvalid", name, err)
		}
		if _, err := catalog.Save(f.active, registerprofile.Input{ID: profile.ID, Revision: profile.Revision, Name: "Lab"}); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s: Save() error = %v, want ErrInvalid", name, err)
		}
	}
	store.loaded = nil
	if overlay := mustResolve(t, catalog, f.active, profile, "1"); overlay.Accounts["1"].Password != "pw-default" {
		t.Fatalf("untampered row no longer resolves: %+v", overlay)
	}
}

func TestRegisterOverlaySealIsBoundToWorkspaceProfileAndRevision(t *testing.T) {
	f := newFixture(t)
	f.keys.shared = bytes.Repeat([]byte{7}, 32)
	store := &hookedStore{Store: f.repo}
	catalog := f.catalog(store)
	first := mustSave(t, catalog, f.active, registerprofile.Input{Name: "First", Default: &registerprofile.DefaultInput{Password: "pw-first"}})
	second := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Second", Default: &registerprofile.DefaultInput{Password: "pw-second"}})
	updated := mustSave(t, catalog, f.active, registerprofile.Input{ID: first.ID, Revision: first.Revision, Name: "First", Default: &registerprofile.DefaultInput{Password: "pw-newer"}})

	firstRow, err := f.repo.Get(t.Context(), "desktop", first.ID)
	if err != nil {
		t.Fatal(err)
	}
	secondRow, err := f.repo.Get(t.Context(), "desktop", second.ID)
	if err != nil {
		t.Fatal(err)
	}
	store.loaded = func(record *registerprofile.Record) {
		if record.ID == second.ID {
			record.Sealed = firstRow.Sealed
		}
	}
	if _, err := catalog.Resolve(t.Context(), f.active, second.ID, second.Revision, []string{"1"}); !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("blob moved between profiles resolved: %v", err)
	}
	store.loaded = func(record *registerprofile.Record) {
		if record.ID == second.ID {
			record.Sealed = secondRow.Sealed
			record.Revision = updated.Revision
		}
	}
	if _, err := catalog.Resolve(t.Context(), f.active, second.ID, updated.Revision, []string{"1"}); !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("blob replayed under another revision resolved: %v", err)
	}
	store.loaded = nil

	f.active = "workspace-b"
	if _, err := catalog.Get(f.active, second.ID); !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("row copied into another workspace opened: %v", err)
	}
	if _, err := catalog.Resolve(t.Context(), f.active, second.ID, second.Revision, []string{"1"}); !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("row copied into another workspace resolved: %v", err)
	}
	f.active = "workspace-a"
	if overlay := mustResolve(t, catalog, f.active, second, "1"); overlay.Accounts["1"].Password != "pw-second" {
		t.Fatalf("original workspace no longer resolves: %+v", overlay)
	}
}

func TestRegisterOverlayMissingKeyKeepsListAndDelete(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	first := mustSave(t, catalog, f.active, registerprofile.Input{Name: "First", Default: &registerprofile.DefaultInput{AuthID: "shared", Password: "pw-first"}})
	second := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Second", Accounts: []registerprofile.AccountInput{{DN: "0200", Password: "pw-second"}}})
	if _, err := catalog.List(f.active); err != nil {
		t.Fatal(err)
	}

	delete(f.keys.keys, f.active)
	for _, lost := range []struct {
		name    string
		shared  []byte
		failure error
	}{
		{name: "missing key"},
		{name: "locked keyring", failure: errors.New("pw-first leaked by the backend")},
		{name: "malformed key", shared: []byte("short")},
		{name: "key store unavailable", failure: registerprofile.ErrUnavailable},
	} {
		name := lost.name
		f.keys.shared, f.keys.failure = lost.shared, lost.failure
		calls := f.keys.calls
		listed, err := catalog.List(f.active)
		if err != nil || len(listed) != 2 || listed[0] != first || listed[1] != second {
			t.Fatalf("%s: List() = %+v, %v", name, listed, err)
		}
		if f.keys.calls != calls {
			t.Fatalf("%s: List() read the keyring", name)
		}
		_, getErr := catalog.Get(f.active, first.ID)
		_, resolveErr := catalog.Resolve(t.Context(), f.active, first.ID, first.Revision, []string{"0200"})
		_, updateErr := catalog.Save(f.active, registerprofile.Input{ID: first.ID, Revision: first.Revision, Name: "Renamed", Default: &registerprofile.DefaultInput{Password: "pw-replaced"}})
		for operation, err := range map[string]error{"Get": getErr, "Resolve": resolveErr, "Save": updateErr} {
			if !errors.Is(err, registerprofile.ErrUnavailable) || strings.Contains(err.Error(), "pw-") {
				t.Fatalf("%s: %s error = %v, want a bare ErrUnavailable", name, operation, err)
			}
		}
	}
	if err := catalog.Delete(f.active, first.ID, first.Revision); err != nil {
		t.Fatalf("Delete() without the key error = %v", err)
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != 1 || listed[0] != second {
		t.Fatalf("List() after delete = %+v, %v", listed, err)
	}
}

func TestRegisterOverlayRejectsInactiveWorkspace(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	const stale = "workspace-b"
	_, listErr := catalog.List(stale)
	_, getErr := catalog.Get(stale, profile.ID)
	_, saveErr := catalog.Save(stale, registerprofile.Input{Name: "Other"})
	_, resolveErr := catalog.Resolve(t.Context(), stale, profile.ID, profile.Revision, []string{"1"})
	_, importErr := catalog.ImportLegacy(stale, registerprofile.LegacyImport{ID: profile.ID, Name: "Import", Accounts: []registerprofile.AccountInput{{DN: "1", Password: "pw"}}})
	deleteErr := catalog.Delete(stale, profile.ID, profile.Revision)
	for operation, err := range map[string]error{"List": listErr, "Get": getErr, "Save": saveErr, "Resolve": resolveErr, "Delete": deleteErr} {
		if !errors.Is(err, registerprofile.ErrChanged) {
			t.Fatalf("%s for an inactive workspace error = %v, want ErrChanged", operation, err)
		}
	}
	if catalog.CanMigrateLegacy() && !errors.Is(importErr, registerprofile.ErrChanged) {
		t.Fatalf("ImportLegacy for an inactive workspace error = %v, want ErrChanged", importErr)
	}
	if id, err := catalog.ActiveWorkspaceID(); err != nil || id != f.active {
		t.Fatalf("ActiveWorkspaceID() = %q, %v", id, err)
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != 1 || listed[0] != profile {
		t.Fatalf("inactive calls changed the active workspace: %+v, %v", listed, err)
	}
}

func TestRegisterOverlayResolveHonorsCancellation(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := catalog.Resolve(ctx, f.active, profile.ID, profile.Revision, []string{"1"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled resolution error = %v, want context.Canceled", err)
	}

	ctx, cancel = context.WithCancel(t.Context())
	defer cancel()
	store := &hookedStore{Store: f.repo, loaded: func(*registerprofile.Record) { cancel() }}
	overlay, err := f.catalog(store).Resolve(ctx, f.active, profile.ID, profile.Revision, []string{"1"})
	if !errors.Is(err, context.Canceled) || len(overlay.Accounts) != 0 {
		t.Fatalf("resolution cancelled during store access = %+v, %v", overlay, err)
	}
}

func TestRegisterOverlayStoreFailureIsUnavailableWithoutBackendText(t *testing.T) {
	f := newFixture(t)
	failure := errors.New("disk failure near pw-default")
	store := &hookedStore{Store: f.repo, insertErr: failure}
	catalog := f.catalog(store)
	_, err := catalog.Save(f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	if !errors.Is(err, registerprofile.ErrUnavailable) || err.Error() != "register_profile_unavailable" {
		t.Fatalf("Save() error = %v, want a bare ErrUnavailable", err)
	}
	store.insertErr = nil
	profile := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	store.getErr = failure
	_, getErr := catalog.Get(f.active, profile.ID)
	_, resolveErr := catalog.Resolve(t.Context(), f.active, profile.ID, profile.Revision, []string{"1"})
	for operation, err := range map[string]error{"Get": getErr, "Resolve": resolveErr} {
		if !errors.Is(err, registerprofile.ErrUnavailable) || err.Error() != "register_profile_unavailable" {
			t.Fatalf("%s error = %v, want a bare ErrUnavailable", operation, err)
		}
	}
}

const (
	legacyAlice = "4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817"
	legacyBob   = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"
	legacyJunk  = "0d7c9a52-6f0e-4b43-9d0b-0e5b1f0c7a11"
)

func legacyEntry(revision, name, authID string, interval int, password string) string {
	encoded, err := json.Marshal(map[string]any{"revision": revision, "name": name, "authId": authID, "interval": interval, "password": password})
	if err != nil {
		panic(err)
	}
	return string(encoded)
}

func TestRegisterOverlayAbsorbsKeyringProfilesOnFirstList(t *testing.T) {
	f := newFixture(t)
	const aliceRevision = "11111111-2222-4333-8444-555555555555"
	const bobRevision = "66666666-7777-4888-9999-aaaaaaaaaaaa"
	f.legacy.values[f.active] = map[string]string{
		legacyAlice:   legacyEntry(aliceRevision, "Desk", "alice", 120, " pw alice "),
		legacyBob:     legacyEntry(bobRevision, "Lobby", "", 300, "pw-bob"),
		legacyJunk:    "not a profile",
		"sealing-key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
	}
	f.legacy.values["workspace-b"] = map[string]string{legacyAlice: legacyEntry(aliceRevision, "Other workspace", "carol", 60, "pw-carol")}

	catalog := f.catalog(f.repo)
	listed, err := catalog.List(f.active)
	want := []registerprofile.Profile{
		{ID: legacyAlice, Revision: aliceRevision, Name: "Desk", HasDefault: true, DefaultAuthID: "alice"},
		{ID: legacyBob, Revision: bobRevision, Name: "Lobby", HasDefault: true},
	}
	if err != nil || !slices.Equal(listed, want) {
		t.Fatalf("List() = %+v, %v; want %+v", listed, err, want)
	}
	assertNoSecret(t, listed, "pw alice", "pw-bob")
	alice := mustResolve(t, catalog, f.active, listed[0], "0200")
	bob := mustResolve(t, catalog, f.active, listed[1], "0200")
	if alice.Accounts["0200"] != (domain.DNAccount{AuthID: "alice", Password: " pw alice "}) ||
		bob.Accounts["0200"] != (domain.DNAccount{AuthID: "0200", Password: "pw-bob"}) {
		t.Fatalf("absorbed credentials = %+v, %+v", alice, bob)
	}
	remaining := f.legacy.values[f.active]
	if len(remaining) != 2 || remaining[legacyJunk] != "not a profile" || remaining["sealing-key"] == "" {
		t.Fatalf("keyring after absorption = %v, want only the unrelated entries", remaining)
	}
	if len(f.legacy.values["workspace-b"]) != 1 {
		t.Fatal("absorption touched another workspace")
	}

	again, err := f.catalog(f.repo).List(f.active)
	if err != nil || !slices.Equal(again, want) {
		t.Fatalf("rerun List() = %+v, %v; want %+v", again, err, want)
	}
}

func TestRegisterOverlayAbsorptionLeavesExistingProfileAlone(t *testing.T) {
	f := newFixture(t)
	const revision = "11111111-2222-4333-8444-555555555555"
	f.legacy.values[f.active] = map[string]string{legacyAlice: legacyEntry(revision, "Desk", "alice", 120, "pw-alice")}
	if _, err := f.catalog(f.repo).List(f.active); err != nil {
		t.Fatal(err)
	}
	stale := legacyEntry("66666666-7777-4888-9999-aaaaaaaaaaaa", "Desk again", "mallory", 60, "pw-mallory")
	f.legacy.values[f.active][legacyAlice] = stale

	catalog := f.catalog(f.repo)
	listed, err := catalog.List(f.active)
	want := registerprofile.Profile{ID: legacyAlice, Revision: revision, Name: "Desk", HasDefault: true, DefaultAuthID: "alice"}
	if err != nil || len(listed) != 1 || listed[0] != want {
		t.Fatalf("List() = %+v, %v; want the stored row %+v", listed, err, want)
	}
	if overlay := mustResolve(t, catalog, f.active, want, "1"); overlay.Accounts["1"] != (domain.DNAccount{AuthID: "alice", Password: "pw-alice"}) {
		t.Fatalf("stored credentials were overwritten: %+v", overlay)
	}
	if f.legacy.values[f.active][legacyAlice] != stale {
		t.Fatal("keyring entry for an existing profile was removed")
	}
}

func TestRegisterOverlayAbsorptionDeletesKeyringEntryOnlyAfterVerifiedReadBack(t *testing.T) {
	const revision = "11111111-2222-4333-8444-555555555555"
	entry := legacyEntry(revision, "Desk", "alice", 120, "pw-alice")
	corrupt := func(record *registerprofile.Record) { record.Sealed[len(record.Sealed)-1] ^= 1 }
	for name, arrange := range map[string]func(*fixture, *hookedStore){
		"store write fails":    func(_ *fixture, store *hookedStore) { store.insertErr = errors.New("disk full") },
		"read back is corrupt": func(_ *fixture, store *hookedStore) { store.loaded = corrupt },
		"key is unavailable":   func(f *fixture, _ *hookedStore) { f.keys.failure = errors.New("locked") },
	} {
		f := newFixture(t)
		f.legacy.values[f.active] = map[string]string{legacyAlice: entry}
		store := &hookedStore{Store: f.repo}
		arrange(f, store)
		if _, err := f.catalog(store).List(f.active); err != nil {
			t.Fatalf("%s: List() error = %v, want the import skipped", name, err)
		}
		if f.legacy.values[f.active][legacyAlice] != entry {
			t.Fatalf("%s: keyring entry removed before a verified read back", name)
		}
	}
}

func TestRegisterOverlayAbsorptionSkipsFailingLegacyVault(t *testing.T) {
	f := newFixture(t)
	const revision = "11111111-2222-4333-8444-555555555555"
	entry := legacyEntry(revision, "Desk", "alice", 120, "pw-alice")
	f.legacy.values[f.active] = map[string]string{legacyAlice: entry}
	f.legacy.listErr = errors.New("keychain locked: pw-alice")
	locked := f.catalog(f.repo)
	created := mustSave(t, locked, f.active, registerprofile.Input{Name: "Local", Default: &registerprofile.DefaultInput{Password: "pw-local"}})
	listed, err := locked.List(f.active)
	if err != nil || len(listed) != 1 || listed[0] != created {
		t.Fatalf("List() with a locked legacy vault = %+v, %v", listed, err)
	}
	f.legacy.listErr = nil
	if listed, err := locked.List(f.active); err != nil || len(listed) != 1 {
		t.Fatalf("later List() on the same catalog reread the keyring: %+v, %v", listed, err)
	}

	f.legacy.deleteErr = errors.New("keychain write denied")
	want := []registerprofile.Profile{
		{ID: legacyAlice, Revision: revision, Name: "Desk", HasDefault: true, DefaultAuthID: "alice"},
		created,
	}
	if listed, err := f.catalog(f.repo).List(f.active); err != nil || !slices.Equal(listed, want) {
		t.Fatalf("List() with a failing keyring delete = %+v, %v; want %+v", listed, err, want)
	}
	if f.legacy.values[f.active][legacyAlice] != entry {
		t.Fatal("failed delete lost the keyring entry")
	}

	withoutVault := registerprofile.New(f.repo, f.keys, nil, func() (string, error) { return f.active, nil })
	if listed, err := withoutVault.List(f.active); err != nil || !slices.Equal(listed, want) {
		t.Fatalf("List() without a legacy vault = %+v, %v", listed, err)
	}
}

func TestRegisterOverlayImportLegacyCreatesOnceAndDetectsDifferences(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	if !catalog.CanMigrateLegacy() {
		t.Skip("legacy imports are disabled in server builds")
	}
	input := registerprofile.LegacyImport{
		ID:       legacyAlice,
		Name:     " Outbound · REGISTER ",
		Accounts: []registerprofile.AccountInput{{DN: " 0200 ", AuthID: " alice ", Password: "pw-alice"}, {DN: "0201", Password: "pw-0201"}},
		Ranges:   []registerprofile.RangeInput{{StartDN: "1000", EndDN: "1099", Password: "pw-range"}},
	}
	first, err := catalog.ImportLegacy(f.active, input)
	if err != nil {
		t.Fatal(err)
	}
	want := registerprofile.Profile{ID: legacyAlice, Revision: first.Revision, Name: "Outbound · REGISTER", DNCount: 102}
	if first.Revision == "" || first != want {
		t.Fatalf("imported = %+v, want %+v", first, want)
	}
	overlay := mustResolve(t, catalog, f.active, first, "0200", "0201", "1042", "9000")
	wantAccounts := map[string]domain.DNAccount{
		"0200": {AuthID: "alice", Password: "pw-alice"},
		"0201": {AuthID: "0201", Password: "pw-0201"},
		"1042": {AuthID: "1042", Password: "pw-range"},
	}
	if !reflect.DeepEqual(overlay.Accounts, wantAccounts) || !slices.Equal(overlay.Unmatched, []string{"9000"}) {
		t.Fatalf("imported overlay = %+v", overlay)
	}

	renamed := input
	renamed.Name = "Another name"
	second, err := catalog.ImportLegacy(f.active, renamed)
	if err != nil || second != first {
		t.Fatalf("matching import = %+v, %v; want the stored %+v", second, err, first)
	}

	for name, change := range map[string]func(*registerprofile.LegacyImport){
		"password": func(next *registerprofile.LegacyImport) { next.Accounts[1].Password = "pw-other" },
		"auth id":  func(next *registerprofile.LegacyImport) { next.Accounts[0].AuthID = "bob" },
		"extra account": func(next *registerprofile.LegacyImport) {
			next.Accounts = append(next.Accounts, registerprofile.AccountInput{DN: "0202", Password: "pw"})
		},
		"range bounds": func(next *registerprofile.LegacyImport) { next.Ranges[0].EndDN = "1098" },
		"range secret": func(next *registerprofile.LegacyImport) { next.Ranges[0].Password = "pw-other" },
	} {
		next := input
		next.Accounts = slices.Clone(input.Accounts)
		next.Ranges = slices.Clone(input.Ranges)
		change(&next)
		_, err := catalog.ImportLegacy(f.active, next)
		if !errors.Is(err, registerprofile.ErrChanged) || strings.Contains(err.Error(), "pw-") {
			t.Fatalf("%s: differing import error = %v, want a bare ErrChanged", name, err)
		}
	}
	for name, bad := range map[string]registerprofile.LegacyImport{
		"malformed id":   {ID: "scenario-a", Name: "n", Accounts: input.Accounts},
		"nothing inside": {ID: legacyBob, Name: "n"},
		"duplicate dn":   {ID: legacyBob, Name: "n", Accounts: []registerprofile.AccountInput{{DN: "1", Password: "a"}, {DN: "1", Password: "b"}}},
	} {
		if _, err := catalog.ImportLegacy(f.active, bad); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s: ImportLegacy() error = %v, want ErrInvalid", name, err)
		}
	}
	clash := registerprofile.LegacyImport{ID: legacyBob, Name: "outbound · register", Accounts: []registerprofile.AccountInput{{DN: "1", Password: "pw"}}}
	if _, err := catalog.ImportLegacy(f.active, clash); !errors.Is(err, registerprofile.ErrConflict) {
		t.Fatalf("name clash error = %v, want ErrConflict", err)
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != 1 || listed[0] != first {
		t.Fatalf("rejected imports changed the catalog: %+v, %v", listed, err)
	}
}

func TestRegisterOverlayImportLegacyIsBlockedOnServer(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	if catalog.CanMigrateLegacy() {
		t.Skip("server-only contract")
	}
	_, err := catalog.ImportLegacy(f.active, registerprofile.LegacyImport{ID: legacyAlice, Name: "REGISTER", Accounts: []registerprofile.AccountInput{{DN: "1", Password: "pw"}}})
	if !errors.Is(err, registerprofile.ErrMigrationRequired) {
		t.Fatalf("ImportLegacy() error = %v, want ErrMigrationRequired", err)
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != 0 {
		t.Fatalf("server import stored a profile: %+v, %v", listed, err)
	}
}

func TestRegisterOverlayScopesNeverSeeEachOthersRows(t *testing.T) {
	f := newFixture(t)
	desktop := f.catalog(f.repo)
	serverKeys := &memoryKeys{keys: map[string][]byte{}, scope: "server.4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817"}
	server := registerprofile.New(f.repo, serverKeys, nil, func() (string, error) { return f.active, nil })

	mine := mustSave(t, desktop, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-desktop"}})
	listed, err := server.List(f.active)
	if err != nil || listed == nil || len(listed) != 0 {
		t.Fatalf("server List() = %#v, %v; want no desktop rows", listed, err)
	}
	_, getErr := server.Get(f.active, mine.ID)
	_, resolveErr := server.Resolve(t.Context(), f.active, mine.ID, mine.Revision, []string{"1"})
	_, updateErr := server.Save(f.active, registerprofile.Input{ID: mine.ID, Revision: mine.Revision, Name: "Taken over", Default: &registerprofile.DefaultInput{Password: "pw-server"}})
	deleteErr := server.Delete(f.active, mine.ID, mine.Revision)
	for operation, err := range map[string]error{"Get": getErr, "Resolve": resolveErr, "Save": updateErr, "Delete": deleteErr} {
		if !errors.Is(err, registerprofile.ErrChanged) {
			t.Fatalf("%s on a row of another scope error = %v, want ErrChanged as for a missing row", operation, err)
		}
	}
	if serverKeys.calls != 0 {
		t.Fatalf("rows of another scope caused %d keyring reads", serverKeys.calls)
	}

	theirs := mustSave(t, server, f.active, registerprofile.Input{Name: "lab", Default: &registerprofile.DefaultInput{Password: "pw-server"}})
	if listed, err := server.List(f.active); err != nil || len(listed) != 1 || listed[0] != theirs {
		t.Fatalf("server List() = %+v, %v; want only %+v", listed, err, theirs)
	}
	if listed, err := desktop.List(f.active); err != nil || len(listed) != 1 || listed[0] != mine {
		t.Fatalf("desktop List() = %+v, %v; want only %+v", listed, err, mine)
	}
	if overlay := mustResolve(t, desktop, f.active, mine, "1"); overlay.Accounts["1"].Password != "pw-desktop" {
		t.Fatalf("desktop row changed: %+v", overlay)
	}
	if overlay := mustResolve(t, server, f.active, theirs, "1"); overlay.Accounts["1"].Password != "pw-server" {
		t.Fatalf("server row = %+v", overlay)
	}
}

func TestRegisterOverlayUnscopedServerIsUnavailableWithoutReadingRows(t *testing.T) {
	f := newFixture(t)
	store := &hookedStore{Store: f.repo}
	catalog := f.catalog(store)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	f.legacy.values[f.active] = map[string]string{legacyAlice: legacyEntry("11111111-2222-4333-8444-555555555555", "Desk", "alice", 120, "pw-alice")}

	for name, scopeErr := range map[string]error{
		"unscoped server": registerprofile.ErrUnavailable,
		"backend failure": errors.New("scope lookup failed near pw-default"),
	} {
		f.keys.scopeErr = scopeErr
		reads, calls := store.reads, f.keys.calls
		_, listErr := catalog.List(f.active)
		_, getErr := catalog.Get(f.active, profile.ID)
		_, createErr := catalog.Save(f.active, registerprofile.Input{Name: "Other", Default: &registerprofile.DefaultInput{Password: "pw-other"}})
		_, resolveErr := catalog.Resolve(t.Context(), f.active, profile.ID, profile.Revision, []string{"1"})
		deleteErr := catalog.Delete(f.active, profile.ID, profile.Revision)
		for operation, err := range map[string]error{"List": listErr, "Get": getErr, "Save": createErr, "Resolve": resolveErr, "Delete": deleteErr} {
			if !errors.Is(err, registerprofile.ErrUnavailable) || err.Error() != "register_profile_unavailable" {
				t.Fatalf("%s: %s error = %v, want a bare ErrUnavailable", name, operation, err)
			}
		}
		if store.reads != reads || f.keys.calls != calls {
			t.Fatalf("%s: store reads %d->%d, keyring reads %d->%d; want none", name, reads, store.reads, calls, f.keys.calls)
		}
	}
	if len(f.legacy.values[f.active]) != 1 {
		t.Fatal("unscoped List() absorbed a keyring profile")
	}

	f.keys.scopeErr = nil
	listed, err := catalog.List(f.active)
	if err != nil || len(listed) != 2 || listed[0].ID != legacyAlice || listed[1] != profile {
		t.Fatalf("List() once scoped = %+v, %v; want the absorbed profile and the stored one", listed, err)
	}
}

func TestRegisterOverlayAbsorptionRenamesKeyringProfileOnNameClash(t *testing.T) {
	f := newFixture(t)
	const revision = "11111111-2222-4333-8444-555555555555"
	f.legacy.values[f.active] = map[string]string{legacyAlice: legacyEntry(revision, "Desk", "alice", 120, "pw-alice")}
	f.legacy.listErr = errors.New("locked")
	early := f.catalog(f.repo)
	if _, err := early.List(f.active); err != nil {
		t.Fatal(err)
	}
	local := mustSave(t, early, f.active, registerprofile.Input{Name: "desk", Default: &registerprofile.DefaultInput{Password: "pw-local"}})
	f.legacy.listErr = nil

	catalog := f.catalog(f.repo)
	listed, err := catalog.List(f.active)
	want := []registerprofile.Profile{
		local,
		{ID: legacyAlice, Revision: revision, Name: "Desk (4f3e2d1c)", HasDefault: true, DefaultAuthID: "alice"},
	}
	if err != nil || !slices.Equal(listed, want) {
		t.Fatalf("List() = %+v, %v; want %+v", listed, err, want)
	}
	if overlay := mustResolve(t, catalog, f.active, want[1], "0200"); overlay.Accounts["0200"] != (domain.DNAccount{AuthID: "alice", Password: "pw-alice"}) {
		t.Fatalf("renamed profile credentials = %+v", overlay)
	}
	if len(f.legacy.values[f.active]) != 0 {
		t.Fatal("keyring entry kept after a verified import")
	}
}

func layerSummary(imports []registerprofile.LegacyImport) []string {
	summary := make([]string, len(imports))
	for i, layer := range imports {
		var parts []string
		for _, account := range layer.Accounts {
			parts = append(parts, account.DN+"/"+account.AuthID+"/"+account.Password)
		}
		for _, span := range layer.Ranges {
			parts = append(parts, span.StartDN+"~"+span.EndDN+"/"+span.Password)
		}
		summary[i] = strings.Join(parts, " ")
	}
	return summary
}

func TestRegisterOverlayLegacyLayersPlaceEachEntryInFirstFreeLayer(t *testing.T) {
	var layers registerprofile.LegacyLayers
	if got := layers.Imports(); len(got) != 0 {
		t.Fatalf("empty layers = %+v", got)
	}
	layers.AddAccount(registerprofile.AccountInput{DN: " 0200 ", AuthID: " alice ", Password: "pw-one"})
	layers.AddAccount(registerprofile.AccountInput{DN: "0200", AuthID: "alice", Password: "pw-two"})
	layers.AddRange(registerprofile.RangeInput{StartDN: "0100", EndDN: "0199", Password: "pw-pool"})
	layers.AddAccount(registerprofile.AccountInput{DN: "0150", Password: "pw-inside"})
	layers.AddAccount(registerprofile.AccountInput{DN: "0200", AuthID: "alice", Password: "pw-two"})
	layers.AddAccount(registerprofile.AccountInput{DN: "0200", AuthID: "alice", Password: "pw-one"})
	layers.AddRange(registerprofile.RangeInput{StartDN: "0150", EndDN: "0160", Password: "pw-overlap"})
	layers.AddRange(registerprofile.RangeInput{StartDN: " 0100 ", EndDN: "0199", Password: "pw-pool"})
	layers.AddRange(registerprofile.RangeInput{StartDN: "0190", EndDN: "0210", Password: "pw-third"})
	layers.AddAccount(registerprofile.AccountInput{DN: "0300", Password: "pw-free"})
	layers.AddAccount(registerprofile.AccountInput{DN: "150", Password: "pw-short"})
	layers.AddAccount(registerprofile.AccountInput{DN: " ", Password: "pw-no-dn"})
	layers.AddAccount(registerprofile.AccountInput{DN: "0400"})
	layers.AddRange(registerprofile.RangeInput{StartDN: "0500", EndDN: "0599"})
	layers.AddRange(registerprofile.RangeInput{StartDN: "9", EndDN: "10", Password: "pw-bad-range"})
	want := []string{
		"0200/alice/pw-one 0300//pw-free 150//pw-short 0100~0199/pw-pool",
		"0200/alice/pw-two 0150//pw-inside",
		"0150~0160/pw-overlap 0190~0210/pw-third",
	}
	if got := layerSummary(layers.Imports()); !slices.Equal(got, want) {
		t.Fatalf("layers = %q\nwant %q", got, want)
	}
}

func TestRegisterOverlayLegacyLayersOverflowAtProfileLimits(t *testing.T) {
	var layers registerprofile.LegacyLayers
	for i := range 10001 {
		layers.AddAccount(registerprofile.AccountInput{DN: fmt.Sprintf("a%05d", i), Password: "pw"})
	}
	for i := range 65 {
		layers.AddRange(registerprofile.RangeInput{StartDN: fmt.Sprintf("%03d0", i), EndDN: fmt.Sprintf("%03d9", i), Password: "pw"})
	}
	imports := layers.Imports()
	if len(imports) != 2 || len(imports[0].Accounts) != 10000 || len(imports[0].Ranges) != 64 || len(imports[1].Accounts) != 1 || len(imports[1].Ranges) != 1 {
		t.Fatalf("layers hold %d imports; want a full first layer and the overflow in a second", len(imports))
	}
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	if !catalog.CanMigrateLegacy() {
		t.Skip("legacy imports are disabled in server builds")
	}
	for i, layer := range imports {
		layer.ID = []string{legacyAlice, legacyBob}[i]
		layer.Name = fmt.Sprintf("Layer %d", i+1)
		if _, err := catalog.ImportLegacy(f.active, layer); err != nil {
			t.Fatalf("layer %d was not importable: %v", i+1, err)
		}
	}
}

func TestRegisterOverlayImportLegacyKeepsOddValuesButResolveRefusesThem(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	if !catalog.CanMigrateLegacy() {
		t.Skip("legacy imports are disabled in server builds")
	}
	odd := []registerprofile.AccountInput{
		{DN: "0200", AuthID: `a"b`, Password: "pw-quote"},
		{DN: "0201", Password: "pw-crlf\r\nVia: injected"},
		{DN: "0202", AuthID: `a\b`, Password: "pw-backslash"},
		{DN: "02\t03", Password: "pw-dn-as-auth-id"},
		{DN: "0204", AuthID: "bob", Password: "pw-bob"},
		{DN: "*", Password: strings.Repeat("p", 300)},
	}
	profile, err := catalog.ImportLegacy(f.active, registerprofile.LegacyImport{ID: legacyAlice, Name: "Odd", Accounts: odd})
	if err != nil {
		t.Fatalf("ImportLegacy() error = %v, want legacy values stored as they were", err)
	}
	detail, err := catalog.Get(f.active, profile.ID)
	wantAccounts := make([]registerprofile.Account, len(odd))
	for i, account := range odd {
		wantAccounts[i] = registerprofile.Account{DN: account.DN, AuthID: account.AuthID, HasPassword: true}
	}
	if err != nil || !slices.Equal(detail.Accounts, wantAccounts) {
		t.Fatalf("detail = %+v, %v; want %+v", detail, err, wantAccounts)
	}
	if again, err := catalog.ImportLegacy(f.active, registerprofile.LegacyImport{ID: legacyAlice, Name: "Odd", Accounts: odd}); err != nil || again != profile {
		t.Fatalf("stored odd values differ from the import: %+v, %v", again, err)
	}
	for name, dns := range map[string][]string{
		"quote in auth id":       {"0200"},
		"line break in password": {"0201"},
		"backslash in auth id":   {"0202"},
		"control in dn fallback": {"02\t03"},
		"mixed with a clean dn":  {"0204", "0201"},
	} {
		overlay, err := catalog.Resolve(t.Context(), f.active, profile.ID, profile.Revision, dns)
		if !errors.Is(err, registerprofile.ErrInvalid) || err.Error() != "register_profile_invalid" || len(overlay.Accounts) != 0 {
			t.Fatalf("%s: Resolve() = %+v, %v; want a bare ErrInvalid and no accounts", name, overlay, err)
		}
	}
	overlay := mustResolve(t, catalog, f.active, profile, "0204", "*", "9000")
	want := map[string]domain.DNAccount{
		"0204": {AuthID: "bob", Password: "pw-bob"},
		"*":    {AuthID: "*", Password: strings.Repeat("p", 300)},
	}
	if !reflect.DeepEqual(overlay.Accounts, want) || !slices.Equal(overlay.Unmatched, []string{"9000"}) {
		t.Fatalf("well-formed accounts of the same profile = %+v", overlay)
	}
	if _, err := catalog.Save(f.active, registerprofile.Input{Name: "Editor", Accounts: odd[:1]}); !errors.Is(err, registerprofile.ErrInvalid) {
		t.Fatalf("editor accepted the same values: %v", err)
	}
}

func TestRegisterOverlaySaveEnforcesSizeCaps(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	text := func(size int) string { return strings.Repeat("x", size) }
	digits := func(size int, last string) string { return strings.Repeat("1", size-1) + last }
	account := func(dn, authID, password string) []registerprofile.AccountInput {
		return []registerprofile.AccountInput{{DN: dn, AuthID: authID, Password: password}}
	}
	atCap := map[string]registerprofile.Input{
		"name":             {Name: text(128)},
		"account dn":       {Name: "dn", Accounts: account(text(64), "", "pw")},
		"account auth id":  {Name: "auth", Accounts: account("1", text(255), "pw")},
		"account password": {Name: "password", Accounts: account("1", "", text(255))},
		"default auth id":  {Name: "default auth", Default: &registerprofile.DefaultInput{AuthID: text(255), Password: "pw"}},
		"default password": {Name: "default password", Default: &registerprofile.DefaultInput{Password: text(255)}},
		"range dn":         {Name: "range dn", Ranges: []registerprofile.RangeInput{{StartDN: digits(64, "0"), EndDN: digits(64, "9"), Password: "pw"}}},
		"range password":   {Name: "range password", Ranges: []registerprofile.RangeInput{{StartDN: "10", EndDN: "19", Password: text(255)}}},
	}
	for name, input := range atCap {
		if _, err := catalog.Save(f.active, input); err != nil {
			t.Fatalf("%s at the cap: Save() error = %v", name, err)
		}
	}
	overCap := map[string]registerprofile.Input{
		"name":             {Name: text(129)},
		"multibyte name":   {Name: strings.Repeat("가", 43)},
		"account dn":       {Name: "over", Accounts: account(text(65), "", "pw")},
		"account auth id":  {Name: "over", Accounts: account("1", text(256), "pw")},
		"account password": {Name: "over", Accounts: account("1", "", text(256))},
		"default auth id":  {Name: "over", Default: &registerprofile.DefaultInput{AuthID: text(256), Password: "pw"}},
		"default password": {Name: "over", Default: &registerprofile.DefaultInput{Password: text(256)}},
		"range dn":         {Name: "over", Ranges: []registerprofile.RangeInput{{StartDN: digits(65, "0"), EndDN: digits(65, "9"), Password: "pw"}}},
		"range password":   {Name: "over", Ranges: []registerprofile.RangeInput{{StartDN: "10", EndDN: "19", Password: text(256)}}},
	}
	for name, input := range overCap {
		if _, err := catalog.Save(f.active, input); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s one byte over the cap: Save() error = %v, want ErrInvalid", name, err)
		}
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != len(atCap) {
		t.Fatalf("List() holds %d profiles, %v; want the %d at the cap", len(listed), err, len(atCap))
	}
}

func TestRegisterOverlayAbsorptionRetriesInterruptedKeyringDelete(t *testing.T) {
	f := newFixture(t)
	const revision = "11111111-2222-4333-8444-555555555555"
	f.legacy.values[f.active] = map[string]string{legacyAlice: legacyEntry(revision, "Desk", " alice ", 120, "pw-alice")}
	f.legacy.deleteErr = errors.New("keychain write denied")
	want := registerprofile.Profile{ID: legacyAlice, Revision: revision, Name: "Desk", HasDefault: true, DefaultAuthID: "alice"}
	if listed, err := f.catalog(f.repo).List(f.active); err != nil || len(listed) != 1 || listed[0] != want {
		t.Fatalf("first List() = %+v, %v", listed, err)
	}
	if len(f.legacy.values[f.active]) != 1 {
		t.Fatal("failed delete removed the keyring entry")
	}

	f.legacy.deleteErr = nil
	second := f.catalog(f.repo)
	if listed, err := second.List(f.active); err != nil || len(listed) != 1 || listed[0] != want {
		t.Fatalf("second List() = %+v, %v; want the same single profile", listed, err)
	}
	if len(f.legacy.values[f.active]) != 0 {
		t.Fatal("a later catalog did not retry the interrupted keyring delete")
	}

	if err := second.Delete(f.active, want.ID, want.Revision); err != nil {
		t.Fatal(err)
	}
	if listed, err := f.catalog(f.repo).List(f.active); err != nil || len(listed) != 0 {
		t.Fatalf("third List() = %+v, %v; want the deleted profile to stay deleted", listed, err)
	}
}

func TestRegisterOverlayAbsorptionKeepsKeyringEntryItCannotCompare(t *testing.T) {
	f := newFixture(t)
	const revision = "11111111-2222-4333-8444-555555555555"
	entry := legacyEntry(revision, "Desk", "alice", 120, "pw-alice")
	f.legacy.values[f.active] = map[string]string{legacyAlice: entry}
	f.legacy.deleteErr = errors.New("keychain write denied")
	first := f.catalog(f.repo)
	listed, err := first.List(f.active)
	if err != nil || len(listed) != 1 {
		t.Fatalf("first List() = %+v, %v", listed, err)
	}
	f.legacy.deleteErr = nil

	delete(f.keys.keys, f.active)
	if _, err := f.catalog(f.repo).List(f.active); err != nil {
		t.Fatal(err)
	}
	if f.legacy.values[f.active][legacyAlice] != entry {
		t.Fatal("keyring entry removed although the stored row could not be opened")
	}
}

func mustSelection(t *testing.T, catalog *registerprofile.Catalog, workspaceID string) registerprofile.Selection {
	t.Helper()
	selection, err := catalog.Selection(workspaceID)
	if err != nil {
		t.Fatalf("Selection() error = %v", err)
	}
	return selection
}

func assertSelected(t *testing.T, catalog *registerprofile.Catalog, workspaceID, wantDefault string, wantPins map[string]string) {
	t.Helper()
	selection := mustSelection(t, catalog, workspaceID)
	if selection.DefaultProfileID != wantDefault || !reflect.DeepEqual(selection.Pins, wantPins) {
		t.Fatalf("Selection() = %+v, want default %q and pins %v", selection, wantDefault, wantPins)
	}
}

func TestRegisterOverlaySelectionStartsEmptyWithPinsObject(t *testing.T) {
	f := newFixture(t)
	encoded, err := json.Marshal(mustSelection(t, f.catalog(f.repo), f.active))
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != `{"defaultProfileId":"","pins":{}}` {
		t.Fatalf("empty selection JSON = %s", encoded)
	}
}

func TestRegisterOverlaySelectionSetsReplacesAndClears(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	a := mustSave(t, catalog, f.active, registerprofile.Input{Name: "A", Default: &registerprofile.DefaultInput{Password: "pw-a"}})
	b := mustSave(t, catalog, f.active, registerprofile.Input{Name: "B", Default: &registerprofile.DefaultInput{Password: "pw-b"}})
	calls := f.keys.calls
	steps := []struct {
		name        string
		run         func() error
		wantDefault string
		wantPins    map[string]string
	}{
		{"set default", func() error { return catalog.SetDefault(f.active, a.ID) }, a.ID, map[string]string{}},
		{"replace default", func() error { return catalog.SetDefault(f.active, b.ID) }, b.ID, map[string]string{}},
		{"pin", func() error { return catalog.Pin(f.active, "scenario-1", a.ID) }, b.ID, map[string]string{"scenario-1": a.ID}},
		{"pin if unset keeps a pin", func() error { return catalog.PinIfUnset(f.active, "scenario-1", b.ID) }, b.ID, map[string]string{"scenario-1": a.ID}},
		{"pin if unset writes", func() error { return catalog.PinIfUnset(f.active, "scenario-2", b.ID) }, b.ID, map[string]string{"scenario-1": a.ID, "scenario-2": b.ID}},
		{"replace pin", func() error { return catalog.Pin(f.active, "scenario-1", b.ID) }, b.ID, map[string]string{"scenario-1": b.ID, "scenario-2": b.ID}},
		{"pin if unset without a profile", func() error { return catalog.PinIfUnset(f.active, "scenario-3", "") }, b.ID, map[string]string{"scenario-1": b.ID, "scenario-2": b.ID}},
		{"clear pin", func() error { return catalog.Pin(f.active, "scenario-2", "") }, b.ID, map[string]string{"scenario-1": b.ID}},
		{"clear missing pin", func() error { return catalog.Pin(f.active, "scenario-9", "") }, b.ID, map[string]string{"scenario-1": b.ID}},
		{"clear default", func() error { return catalog.SetDefault(f.active, "") }, "", map[string]string{"scenario-1": b.ID}},
	}
	for _, step := range steps {
		if err := step.run(); err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		selection := mustSelection(t, catalog, f.active)
		if selection.DefaultProfileID != step.wantDefault || !reflect.DeepEqual(selection.Pins, step.wantPins) {
			t.Fatalf("%s: selection = %+v, want default %q and pins %v", step.name, selection, step.wantDefault, step.wantPins)
		}
	}
	if f.keys.calls != calls {
		t.Fatalf("selection calls read the keyring %d times", f.keys.calls-calls)
	}
}

func TestRegisterOverlaySelectionRejectsUnknownAndMalformedReferences(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{Name: "A", Default: &registerprofile.DefaultInput{Password: "pw-a"}})
	if err := catalog.Pin(f.active, strings.Repeat("s", 128), profile.ID); err != nil {
		t.Fatalf("128-byte scenario id rejected: %v", err)
	}
	want := map[string]string{strings.Repeat("s", 128): profile.ID}

	for name, run := range map[string]func() error{
		"SetDefault": func() error { return catalog.SetDefault(f.active, legacyBob) },
		"Pin":        func() error { return catalog.Pin(f.active, "scenario-1", legacyBob) },
		"PinIfUnset": func() error { return catalog.PinIfUnset(f.active, "scenario-1", legacyBob) },
	} {
		if err := run(); !errors.Is(err, registerprofile.ErrChanged) {
			t.Fatalf("%s to a profile that does not exist error = %v, want ErrChanged", name, err)
		}
	}
	for name, run := range map[string]func() error{
		"malformed default":            func() error { return catalog.SetDefault(f.active, "profile-a") },
		"malformed pin":                func() error { return catalog.Pin(f.active, "scenario-1", "profile-a") },
		"malformed pin if unset":       func() error { return catalog.PinIfUnset(f.active, "scenario-1", "profile-a") },
		"empty scenario":               func() error { return catalog.Pin(f.active, "", profile.ID) },
		"empty scenario if unset":      func() error { return catalog.PinIfUnset(f.active, "", profile.ID) },
		"empty scenario when clearing": func() error { return catalog.Pin(f.active, "", "") },
		"129-byte scenario":            func() error { return catalog.Pin(f.active, strings.Repeat("s", 129), profile.ID) },
		"129-byte scenario if unset":   func() error { return catalog.PinIfUnset(f.active, strings.Repeat("s", 129), profile.ID) },
		"control in scenario":          func() error { return catalog.Pin(f.active, "scenario\n1", profile.ID) },
		"control in scenario if unset": func() error { return catalog.PinIfUnset(f.active, "scenario\t1", "") },
	} {
		if err := run(); !errors.Is(err, registerprofile.ErrInvalid) {
			t.Fatalf("%s error = %v, want ErrInvalid", name, err)
		}
	}
	assertSelected(t, catalog, f.active, "", want)
}

func TestRegisterOverlayDeleteClearsDefaultAndPinsOfTheProfile(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	a := mustSave(t, catalog, f.active, registerprofile.Input{Name: "A", Default: &registerprofile.DefaultInput{Password: "pw-a"}})
	b := mustSave(t, catalog, f.active, registerprofile.Input{Name: "B", Default: &registerprofile.DefaultInput{Password: "pw-b"}})
	for i, err := range []error{
		catalog.SetDefault(f.active, a.ID),
		catalog.Pin(f.active, "scenario-1", a.ID),
		catalog.Pin(f.active, "scenario-2", b.ID),
		catalog.Pin(f.active, "scenario-3", a.ID),
	} {
		if err != nil {
			t.Fatalf("step %d: %v", i+1, err)
		}
	}
	if err := catalog.Delete(f.active, a.ID, b.Revision); !errors.Is(err, registerprofile.ErrChanged) {
		t.Fatalf("stale delete error = %v", err)
	}
	assertSelected(t, catalog, f.active, a.ID, map[string]string{"scenario-1": a.ID, "scenario-2": b.ID, "scenario-3": a.ID})
	if err := catalog.Delete(f.active, a.ID, a.Revision); err != nil {
		t.Fatal(err)
	}
	assertSelected(t, catalog, f.active, "", map[string]string{"scenario-2": b.ID})
	updated := mustSave(t, catalog, f.active, registerprofile.Input{ID: b.ID, Revision: b.Revision, Name: "B2", Default: &registerprofile.DefaultInput{}})
	if updated.ID != b.ID {
		t.Fatalf("update changed the id: %+v", updated)
	}
	assertSelected(t, catalog, f.active, "", map[string]string{"scenario-2": b.ID})
}

func TestRegisterOverlaySelectionChecksWorkspaceAndScope(t *testing.T) {
	f := newFixture(t)
	desktop := f.catalog(f.repo)
	profile := mustSave(t, desktop, f.active, registerprofile.Input{Name: "A", Default: &registerprofile.DefaultInput{Password: "pw-a"}})
	if err := desktop.SetDefault(f.active, profile.ID); err != nil {
		t.Fatal(err)
	}
	if err := desktop.Pin(f.active, "scenario-1", profile.ID); err != nil {
		t.Fatal(err)
	}
	calls := func(catalog *registerprofile.Catalog, workspaceID string) map[string]error {
		_, selectionErr := catalog.Selection(workspaceID)
		return map[string]error{
			"Selection":  selectionErr,
			"SetDefault": catalog.SetDefault(workspaceID, ""),
			"Pin":        catalog.Pin(workspaceID, "scenario-1", ""),
			"PinIfUnset": catalog.PinIfUnset(workspaceID, "scenario-2", profile.ID),
		}
	}
	for operation, err := range calls(desktop, "workspace-b") {
		if !errors.Is(err, registerprofile.ErrChanged) {
			t.Fatalf("%s for an inactive workspace error = %v, want ErrChanged", operation, err)
		}
	}
	f.keys.scopeErr = registerprofile.ErrUnavailable
	for operation, err := range calls(desktop, f.active) {
		if !errors.Is(err, registerprofile.ErrUnavailable) {
			t.Fatalf("%s on an unscoped server error = %v, want ErrUnavailable", operation, err)
		}
	}
	f.keys.scopeErr = nil
	assertSelected(t, desktop, f.active, profile.ID, map[string]string{"scenario-1": profile.ID})

	serverKeys := &memoryKeys{keys: map[string][]byte{}, scope: "server.4f3e2d1c-0b9a-4876-8e5d-4c3b2a190817"}
	server := registerprofile.New(f.repo, serverKeys, nil, func() (string, error) { return f.active, nil })
	assertSelected(t, server, f.active, "", map[string]string{})
	for name, err := range map[string]error{
		"SetDefault": server.SetDefault(f.active, profile.ID),
		"Pin":        server.Pin(f.active, "scenario-1", profile.ID),
		"PinIfUnset": server.PinIfUnset(f.active, "scenario-3", profile.ID),
	} {
		if !errors.Is(err, registerprofile.ErrChanged) {
			t.Fatalf("server %s to a desktop profile error = %v, want ErrChanged", name, err)
		}
	}
	if err := server.Pin(f.active, "scenario-1", ""); err != nil {
		t.Fatal(err)
	}
	assertSelected(t, desktop, f.active, profile.ID, map[string]string{"scenario-1": profile.ID})
}

func TestRegisterOverlayKeyringTimeoutPassesThrough(t *testing.T) {
	f := newFixture(t)
	catalog := f.catalog(f.repo)
	profile := mustSave(t, catalog, f.active, registerprofile.Input{Name: "Lab", Default: &registerprofile.DefaultInput{Password: "pw-default"}})
	f.keys.failure = fmt.Errorf("security helper pw-default: %w", registerprofile.ErrTimeout)

	_, getErr := catalog.Get(f.active, profile.ID)
	_, updateErr := catalog.Save(f.active, registerprofile.Input{ID: profile.ID, Revision: profile.Revision, Name: "Lab", Default: &registerprofile.DefaultInput{}})
	_, createErr := catalog.Save(f.active, registerprofile.Input{Name: "Other", Default: &registerprofile.DefaultInput{Password: "pw-other"}})
	_, resolveErr := catalog.Resolve(t.Context(), f.active, profile.ID, profile.Revision, []string{"0200"})
	failures := map[string]error{"Get": getErr, "Save update": updateErr, "Save create": createErr, "Resolve": resolveErr}
	if catalog.CanMigrateLegacy() {
		_, failures["ImportLegacy"] = catalog.ImportLegacy(f.active, registerprofile.LegacyImport{ID: legacyAlice, Name: "Import", Accounts: []registerprofile.AccountInput{{DN: "1", Password: "pw"}}})
	}
	for operation, err := range failures {
		if !errors.Is(err, registerprofile.ErrTimeout) || err.Error() != "register_profile_timeout" {
			t.Fatalf("%s error = %v, want a bare ErrTimeout", operation, err)
		}
	}
	if listed, err := catalog.List(f.active); err != nil || len(listed) != 1 || listed[0] != profile {
		t.Fatalf("List() during a keyring timeout = %+v, %v", listed, err)
	}
	f.keys.failure = nil
	if overlay := mustResolve(t, catalog, f.active, profile, "0200"); overlay.Accounts["0200"].Password != "pw-default" {
		t.Fatalf("profile after the keyring answered again = %+v", overlay)
	}
}

func TestRegisterOverlayAbsorptionRetriesAfterKeyringTimeout(t *testing.T) {
	const revision = "11111111-2222-4333-8444-555555555555"
	timeout := fmt.Errorf("security helper: %w", registerprofile.ErrTimeout)
	want := registerprofile.Profile{ID: legacyAlice, Revision: revision, Name: "Desk", HasDefault: true, DefaultAuthID: "alice"}
	for name, stage := range map[string]struct {
		stall   func(*fixture)
		recover func(*fixture)
		first   int
	}{
		"listing users":  {func(f *fixture) { f.legacy.listErr = timeout }, func(f *fixture) { f.legacy.listErr = nil }, 0},
		"reading entry":  {func(f *fixture) { f.legacy.getErr = timeout }, func(f *fixture) { f.legacy.getErr = nil }, 0},
		"creating key":   {func(f *fixture) { f.keys.failure = timeout }, func(f *fixture) { f.keys.failure = nil }, 0},
		"deleting entry": {func(f *fixture) { f.legacy.deleteErr = timeout }, func(f *fixture) { f.legacy.deleteErr = nil }, 1},
	} {
		f := newFixture(t)
		f.legacy.values[f.active] = map[string]string{legacyAlice: legacyEntry(revision, "Desk", "alice", 120, "pw-alice")}
		catalog := f.catalog(f.repo)
		stage.stall(f)
		listed, err := catalog.List(f.active)
		if err != nil || len(listed) != stage.first {
			t.Fatalf("%s: List() during the timeout = %+v, %v; want %d stored profiles and no error", name, listed, err, stage.first)
		}
		if len(f.legacy.values[f.active]) != 1 {
			t.Fatalf("%s: keyring entry lost during the timeout", name)
		}
		stage.recover(f)
		listed, err = catalog.List(f.active)
		if err != nil || len(listed) != 1 || listed[0] != want {
			t.Fatalf("%s: later List() on the same catalog = %+v, %v; want the absorbed %+v", name, listed, err, want)
		}
		if len(f.legacy.values[f.active]) != 0 {
			t.Fatalf("%s: keyring entry kept after the retry", name)
		}
		if overlay := mustResolve(t, catalog, f.active, want, "0200"); overlay.Accounts["0200"] != (domain.DNAccount{AuthID: "alice", Password: "pw-alice"}) {
			t.Fatalf("%s: absorbed credentials = %+v", name, overlay)
		}
	}
}

func TestRegisterOverlayAbsorptionDropsTheV1Interval(t *testing.T) {
	f := newFixture(t)
	const aliceRevision = "11111111-2222-4333-8444-555555555555"
	const bobRevision = "66666666-7777-4888-9999-aaaaaaaaaaaa"
	f.legacy.values[f.active] = map[string]string{
		legacyAlice: legacyEntry(aliceRevision, "Desk", "alice", -1, "pw-alice"),
		legacyBob:   `{"revision":"` + bobRevision + `","name":"Lobby","authId":"","interval":"every hour","password":"pw-bob"}`,
	}
	f.legacy.deleteErr = errors.New("keychain write denied")
	want := []registerprofile.Profile{
		{ID: legacyAlice, Revision: aliceRevision, Name: "Desk", HasDefault: true, DefaultAuthID: "alice"},
		{ID: legacyBob, Revision: bobRevision, Name: "Lobby", HasDefault: true},
	}
	catalog := f.catalog(f.repo)
	if listed, err := catalog.List(f.active); err != nil || !slices.Equal(listed, want) {
		t.Fatalf("List() = %+v, %v; want both v1 entries whatever their interval says", listed, err)
	}
	if overlay := mustResolve(t, catalog, f.active, want[1], "0200"); overlay.Accounts["0200"] != (domain.DNAccount{AuthID: "0200", Password: "pw-bob"}) {
		t.Fatalf("absorbed credentials = %+v", overlay)
	}

	f.legacy.values[f.active][legacyAlice] = legacyEntry(aliceRevision, "Desk", "alice", 999999, "pw-alice")
	f.legacy.deleteErr = nil
	if listed, err := f.catalog(f.repo).List(f.active); err != nil || !slices.Equal(listed, want) {
		t.Fatalf("second List() = %+v, %v", listed, err)
	}
	if len(f.legacy.values[f.active]) != 0 {
		t.Fatalf("keyring entries kept although the stored accounts equal them: %v", f.legacy.values[f.active])
	}
}
