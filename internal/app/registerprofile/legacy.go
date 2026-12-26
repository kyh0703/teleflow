package registerprofile

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/google/uuid"
)

type LegacyImport struct {
	ID       string
	Name     string
	Accounts []AccountInput
	Ranges   []RangeInput
}

type LegacyLayers struct {
	layers []*legacyLayer
}

type legacyLayer struct {
	entries
	byDN map[string]AccountInput
}

type keyringProfile struct {
	Revision string `json:"revision"`
	Name     string `json:"name"`
	AuthID   string `json:"authId"`
	Password string `json:"password"`
}

func (l *LegacyLayers) AddAccount(account AccountInput) {
	account.DN, account.AuthID = strings.TrimSpace(account.DN), strings.TrimSpace(account.AuthID)
	if account.DN == "" || account.Password == "" {
		return
	}
	for _, layer := range l.layers {
		stored, taken := layer.byDN[account.DN]
		if stored == account {
			return
		}
		if !taken && len(layer.Accounts) < maxAccounts && layer.rangeFor(account.DN) < 0 {
			layer.addAccount(account)
			return
		}
	}
	l.grow().addAccount(account)
}

func (l *LegacyLayers) AddRange(span RangeInput) {
	span.StartDN, span.EndDN = strings.TrimSpace(span.StartDN), strings.TrimSpace(span.EndDN)
	if _, ok := rangeSize(span.StartDN, span.EndDN); !ok || span.Password == "" {
		return
	}
	for _, layer := range l.layers {
		if slices.Contains(layer.Ranges, span) {
			return
		}
		if len(layer.Ranges) < maxRanges && !layer.blocks(span) {
			layer.Ranges = append(layer.Ranges, span)
			return
		}
	}
	layer := l.grow()
	layer.Ranges = append(layer.Ranges, span)
}

func (l *LegacyLayers) Imports() []LegacyImport {
	imports := make([]LegacyImport, len(l.layers))
	for i, layer := range l.layers {
		imports[i] = LegacyImport{Accounts: layer.Accounts, Ranges: layer.Ranges}
	}
	return imports
}

func (l *LegacyLayers) grow() *legacyLayer {
	layer := &legacyLayer{byDN: make(map[string]AccountInput)}
	l.layers = append(l.layers, layer)
	return layer
}

func (l *legacyLayer) addAccount(account AccountInput) {
	l.byDN[account.DN] = account
	l.Accounts = append(l.Accounts, account)
}

func (l *legacyLayer) blocks(span RangeInput) bool {
	return l.overlaps(span, len(l.Ranges)) ||
		slices.ContainsFunc(l.Accounts, func(account AccountInput) bool { return inRange(span, account.DN) })
}

func (c *Catalog) ImportLegacy(workspaceID string, input LegacyImport) (Profile, error) {
	if serverBuild {
		return Profile{}, ErrMigrationRequired
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return Profile{}, err
	}
	if _, err := uuid.Parse(input.ID); err != nil {
		return Profile{}, ErrInvalid
	}
	name, err := normalizeName(input.Name)
	if err != nil {
		return Profile{}, err
	}
	value, dnCount, err := normalizeEntries(nil, input.Accounts, input.Ranges)
	if err != nil {
		return Profile{}, err
	}
	if dnCount == 0 {
		return Profile{}, ErrInvalid
	}
	ctx := context.Background()
	record, err := c.store.Get(ctx, scope, input.ID)
	if errors.Is(err, ErrRowNotFound) {
		return c.insert(ctx, workspaceID, newRecord(scope, input.ID, uuid.NewString(), name, value, dnCount), value, true)
	}
	if err != nil {
		return Profile{}, ErrUnavailable
	}
	stored, _, err := c.unseal(workspaceID, record)
	if err != nil {
		return Profile{}, err
	}
	if !slices.Equal(stored.Accounts, value.Accounts) || !slices.Equal(stored.Ranges, value.Ranges) {
		return Profile{}, ErrChanged
	}
	return profileOf(record), nil
}

func (c *Catalog) absorbLegacy(ctx context.Context, scope, workspaceID string) bool {
	if c.legacy == nil {
		return false
	}
	users, err := c.legacy.ListUsers(workspaceID)
	if err != nil {
		return errors.Is(err, ErrTimeout)
	}
	for _, user := range users {
		if _, err := uuid.Parse(user); err != nil {
			continue
		}
		err := c.absorbProfile(ctx, scope, workspaceID, user)
		if err == nil {
			err = c.legacy.Delete(workspaceID, user)
		}
		if errors.Is(err, ErrTimeout) {
			return true
		}
	}
	return false
}

func (c *Catalog) absorbProfile(ctx context.Context, scope, workspaceID, id string) error {
	raw, err := c.legacy.Get(workspaceID, id)
	if err != nil {
		return err
	}
	var profile keyringProfile
	if err := json.Unmarshal([]byte(raw), &profile); err != nil {
		return ErrInvalid
	}
	if _, err := uuid.Parse(profile.Revision); err != nil || profile.Password == "" {
		return ErrInvalid
	}
	name, err := normalizeName(profile.Name)
	if err != nil {
		return err
	}
	value, _, err := normalizeEntries(&DefaultInput{AuthID: profile.AuthID, Password: profile.Password}, nil, nil)
	if err != nil {
		return err
	}
	if !value.wellFormed() {
		return ErrInvalid
	}
	existing, err := c.store.Get(ctx, scope, id)
	if err == nil {
		stored, _, err := c.unseal(workspaceID, existing)
		if err != nil {
			return err
		}
		if stored.Default == nil || *stored.Default != *value.Default {
			return ErrChanged
		}
		return nil
	}
	if !errors.Is(err, ErrRowNotFound) {
		return ErrUnavailable
	}
	_, err = c.insert(ctx, workspaceID, newRecord(scope, id, profile.Revision, name, value, 0), value, true)
	if errors.Is(err, ErrConflict) {
		_, err = c.insert(ctx, workspaceID, newRecord(scope, id, profile.Revision, name+" ("+id[:8]+")", value, 0), value, true)
	}
	return err
}
