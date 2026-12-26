package registerprofile

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"

	"github.com/google/uuid"

	"teleflow/internal/core/execution/domain"
)

var (
	ErrInvalid           = errors.New("register_profile_invalid")
	ErrConflict          = errors.New("register_profile_conflict")
	ErrUnavailable       = errors.New("register_profile_unavailable")
	ErrChanged           = errors.New("register_profile_changed")
	ErrRequired          = errors.New("register_profile_required")
	ErrUnmatched         = errors.New("register_profile_unmatched")
	ErrMigrationRequired = errors.New("register_profile_migration_required")
	ErrTimeout           = errors.New("register_profile_timeout")
	ErrVaultNotFound     = errors.New("register profile vault entry not found")
	ErrRowNotFound       = errors.New("register profile row not found")
	ErrRowConflict       = errors.New("register profile row conflict")
)

type Profile struct {
	ID            string `json:"id"`
	Revision      string `json:"revision"`
	Name          string `json:"name"`
	HasDefault    bool   `json:"hasDefault"`
	DefaultAuthID string `json:"defaultAuthId"`
	DNCount       int    `json:"dnCount"`
}

type Detail struct {
	ID                 string    `json:"id"`
	Revision           string    `json:"revision"`
	Name               string    `json:"name"`
	HasDefault         bool      `json:"hasDefault"`
	DefaultAuthID      string    `json:"defaultAuthId"`
	DefaultHasPassword bool      `json:"defaultHasPassword"`
	DNCount            int       `json:"dnCount"`
	Accounts           []Account `json:"accounts"`
	Ranges             []Range   `json:"ranges"`
}

type Account struct {
	DN          string `json:"dn"`
	AuthID      string `json:"authId"`
	HasPassword bool   `json:"hasPassword"`
}

type Range struct {
	StartDN     string `json:"startDn"`
	EndDN       string `json:"endDn"`
	HasPassword bool   `json:"hasPassword"`
}

type Input struct {
	ID       string         `json:"id"`
	Revision string         `json:"revision"`
	Name     string         `json:"name"`
	Default  *DefaultInput  `json:"default"`
	Accounts []AccountInput `json:"accounts"`
	Ranges   []RangeInput   `json:"ranges"`
}

type DefaultInput struct {
	AuthID       string `json:"authId"`
	Password     string `json:"password"`
	KeepPassword bool   `json:"keepPassword,omitempty"`
}

type AccountInput struct {
	DN           string `json:"dn"`
	AuthID       string `json:"authId"`
	Password     string `json:"password"`
	KeepPassword bool   `json:"keepPassword,omitempty"`
}

type RangeInput struct {
	StartDN      string `json:"startDn"`
	EndDN        string `json:"endDn"`
	Password     string `json:"password"`
	KeepPassword bool   `json:"keepPassword,omitempty"`
}

type Selection struct {
	DefaultProfileID string            `json:"defaultProfileId"`
	Pins             map[string]string `json:"pins"`
}

type Record struct {
	Scope         string
	ID            string
	Revision      string
	Name          string
	NameKey       string
	DNCount       int
	HasDefault    bool
	DefaultAuthID string
	Sealed        []byte
}

type Store interface {
	List(ctx context.Context, scope string) ([]Record, error)
	Get(ctx context.Context, scope, id string) (Record, error)
	Insert(ctx context.Context, record Record) error
	Update(ctx context.Context, revision string, record Record) error
	Delete(ctx context.Context, scope, id, revision string) error
	Selection(ctx context.Context, scope string) (Selection, error)
	SetDefault(ctx context.Context, scope, profileID string) error
	Pin(ctx context.Context, scope, scenarioID, profileID string) error
	PinIfUnset(ctx context.Context, scope, scenarioID, profileID string) error
}

type KeyStore interface {
	Scope() (string, error)
	Key(workspaceID string, create bool) ([]byte, error)
}

type LegacyVault interface {
	ListUsers(workspaceID string) ([]string, error)
	Get(workspaceID, user string) (string, error)
	Delete(workspaceID, user string) error
}

type Catalog struct {
	store    Store
	keys     KeyStore
	legacy   LegacyVault
	activeID func() (string, error)
	mu       sync.Mutex
	absorbed bool
}

func New(store Store, keys KeyStore, legacy LegacyVault, activeID func() (string, error)) *Catalog {
	return &Catalog{store: store, keys: keys, legacy: legacy, activeID: activeID}
}

func (c *Catalog) CanMigrateLegacy() bool {
	return !serverBuild
}

func (c *Catalog) ActiveWorkspaceID() (string, error) {
	if c.activeID == nil {
		return "", ErrUnavailable
	}
	id, err := c.activeID()
	if err != nil || id == "" {
		return "", ErrUnavailable
	}
	return id, nil
}

func (c *Catalog) List(workspaceID string) ([]Profile, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return nil, err
	}
	ctx := context.Background()
	if !c.absorbed {
		c.absorbed = !c.absorbLegacy(ctx, scope, workspaceID)
	}
	records, err := c.store.List(ctx, scope)
	if err != nil {
		return nil, ErrUnavailable
	}
	slices.SortFunc(records, func(left, right Record) int {
		if order := strings.Compare(left.NameKey, right.NameKey); order != 0 {
			return order
		}
		return strings.Compare(left.ID, right.ID)
	})
	profiles := make([]Profile, len(records))
	for i, record := range records {
		profiles[i] = profileOf(record)
	}
	return profiles, nil
}

func (c *Catalog) Get(workspaceID, id string) (Detail, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return Detail{}, err
	}
	if _, err := uuid.Parse(id); err != nil {
		return Detail{}, ErrInvalid
	}
	record, err := c.find(context.Background(), scope, id, "")
	if err != nil {
		return Detail{}, err
	}
	stored, _, err := c.unseal(workspaceID, record)
	if err != nil {
		return Detail{}, err
	}
	detail := Detail{
		ID: record.ID, Revision: record.Revision, Name: record.Name,
		HasDefault: record.HasDefault, DefaultAuthID: record.DefaultAuthID, DNCount: record.DNCount,
		DefaultHasPassword: stored.Default != nil && stored.Default.Password != "",
		Accounts:           make([]Account, len(stored.Accounts)),
		Ranges:             make([]Range, len(stored.Ranges)),
	}
	for i, account := range stored.Accounts {
		detail.Accounts[i] = Account{DN: account.DN, AuthID: account.AuthID, HasPassword: account.Password != ""}
	}
	for i, span := range stored.Ranges {
		detail.Ranges[i] = Range{StartDN: span.StartDN, EndDN: span.EndDN, HasPassword: span.Password != ""}
	}
	return detail, nil
}

func (c *Catalog) Save(workspaceID string, input Input) (Profile, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return Profile{}, err
	}
	if (input.ID == "") != (input.Revision == "") {
		return Profile{}, ErrInvalid
	}
	name, err := normalizeName(input.Name)
	if err != nil {
		return Profile{}, err
	}
	next, dnCount, err := normalizeEntries(input.Default, input.Accounts, input.Ranges)
	if err != nil {
		return Profile{}, err
	}
	if len(name) > maxNameBytes || !next.wellFormed() || !next.withinLimits() {
		return Profile{}, ErrInvalid
	}
	ctx := context.Background()
	if input.ID == "" {
		if err := next.inherit(entries{}); err != nil {
			return Profile{}, err
		}
		return c.insert(ctx, workspaceID, newRecord(scope, uuid.NewString(), uuid.NewString(), name, next, dnCount), next, false)
	}
	if _, err := uuid.Parse(input.ID); err != nil {
		return Profile{}, ErrInvalid
	}
	if _, err := uuid.Parse(input.Revision); err != nil {
		return Profile{}, ErrInvalid
	}
	current, err := c.find(ctx, scope, input.ID, input.Revision)
	if err != nil {
		return Profile{}, err
	}
	stored, key, err := c.unseal(workspaceID, current)
	if err != nil {
		return Profile{}, err
	}
	if err := next.inherit(stored); err != nil {
		return Profile{}, err
	}
	record := newRecord(scope, input.ID, uuid.NewString(), name, next, dnCount)
	if record.Sealed, err = sealEntries(key, workspaceID, record.ID, record.Revision, next); err != nil {
		return Profile{}, err
	}
	if err := storeError(c.store.Update(ctx, input.Revision, record)); err != nil {
		return Profile{}, err
	}
	return profileOf(record), nil
}

func (c *Catalog) Delete(workspaceID, id, revision string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return err
	}
	if _, err := uuid.Parse(id); err != nil {
		return ErrInvalid
	}
	if _, err := uuid.Parse(revision); err != nil {
		return ErrInvalid
	}
	return storeError(c.store.Delete(context.Background(), scope, id, revision))
}

func (c *Catalog) Resolve(ctx context.Context, workspaceID, profileID, revision string, dns []string) (domain.RegisterOverlay, error) {
	if err := ctx.Err(); err != nil {
		return domain.RegisterOverlay{}, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return domain.RegisterOverlay{}, err
	}
	scope, err := c.enter(workspaceID)
	if err != nil {
		return domain.RegisterOverlay{}, err
	}
	if _, err := uuid.Parse(profileID); err != nil {
		return domain.RegisterOverlay{}, ErrChanged
	}
	if _, err := uuid.Parse(revision); err != nil {
		return domain.RegisterOverlay{}, ErrChanged
	}
	record, err := c.find(ctx, scope, profileID, revision)
	var stored entries
	if err == nil {
		stored, _, err = c.unseal(workspaceID, record)
	}
	if cancelled := ctx.Err(); cancelled != nil {
		return domain.RegisterOverlay{}, cancelled
	}
	if err != nil {
		return domain.RegisterOverlay{}, err
	}
	overlay := domain.RegisterOverlay{Accounts: make(map[string]domain.DNAccount, len(dns))}
	if err := stored.match(dns, &overlay); err != nil {
		return domain.RegisterOverlay{}, err
	}
	return overlay, nil
}

func (c *Catalog) enter(workspaceID string) (string, error) {
	if workspaceID == "" {
		return "", ErrInvalid
	}
	if c.store == nil || c.keys == nil || c.activeID == nil {
		return "", ErrUnavailable
	}
	activeID, err := c.activeID()
	if err != nil {
		return "", ErrUnavailable
	}
	if activeID != workspaceID {
		return "", ErrChanged
	}
	scope, err := c.keys.Scope()
	if err != nil || scope == "" {
		return "", ErrUnavailable
	}
	return scope, nil
}

func (c *Catalog) find(ctx context.Context, scope, id, revision string) (Record, error) {
	record, err := c.store.Get(ctx, scope, id)
	if err != nil {
		return Record{}, storeError(err)
	}
	if revision != "" && record.Revision != revision {
		return Record{}, ErrChanged
	}
	return record, nil
}

func (c *Catalog) key(workspaceID string, create bool) ([]byte, error) {
	key, err := c.keys.Key(workspaceID, create)
	if errors.Is(err, ErrTimeout) {
		return nil, ErrTimeout
	}
	if err != nil || len(key) != sealingKeyBytes {
		return nil, ErrUnavailable
	}
	return key, nil
}

func (c *Catalog) unseal(workspaceID string, record Record) (entries, []byte, error) {
	key, err := c.key(workspaceID, false)
	if err != nil {
		return entries{}, nil, err
	}
	stored, err := openEntries(key, workspaceID, record)
	return stored, key, err
}

func (c *Catalog) insert(ctx context.Context, workspaceID string, record Record, value entries, verify bool) (Profile, error) {
	key, err := c.key(workspaceID, true)
	if err != nil {
		return Profile{}, err
	}
	if record.Sealed, err = sealEntries(key, workspaceID, record.ID, record.Revision, value); err != nil {
		return Profile{}, err
	}
	if err := storeError(c.store.Insert(ctx, record)); err != nil {
		return Profile{}, err
	}
	if !verify {
		return profileOf(record), nil
	}
	stored, err := c.store.Get(ctx, record.Scope, record.ID)
	if err != nil {
		return Profile{}, ErrUnavailable
	}
	reopened, err := openEntries(key, workspaceID, stored)
	if err != nil || !reopened.equal(value) || profileOf(stored) != profileOf(record) {
		return Profile{}, ErrUnavailable
	}
	return profileOf(stored), nil
}

func storeError(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, ErrRowNotFound):
		return ErrChanged
	case errors.Is(err, ErrRowConflict):
		return ErrConflict
	default:
		return ErrUnavailable
	}
}

func newRecord(scope, id, revision, name string, value entries, dnCount int) Record {
	record := Record{Scope: scope, ID: id, Revision: revision, Name: name, NameKey: nameKey(name), DNCount: dnCount}
	if value.Default != nil {
		record.HasDefault = true
		record.DefaultAuthID = value.Default.AuthID
	}
	return record
}

func profileOf(record Record) Profile {
	return Profile{
		ID: record.ID, Revision: record.Revision, Name: record.Name,
		HasDefault: record.HasDefault, DefaultAuthID: record.DefaultAuthID, DNCount: record.DNCount,
	}
}
