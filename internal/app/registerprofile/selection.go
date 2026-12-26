package registerprofile

import (
	"context"
	"strings"
	"unicode"

	"github.com/google/uuid"
)

const maxScenarioIDBytes = 128

func (c *Catalog) Selection(workspaceID string) (Selection, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return Selection{}, err
	}
	selection, err := c.store.Selection(context.Background(), scope)
	if err != nil {
		return Selection{}, ErrUnavailable
	}
	if selection.Pins == nil {
		selection.Pins = make(map[string]string)
	}
	return selection, nil
}

func (c *Catalog) SetDefault(workspaceID, profileID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return err
	}
	if !selectable(profileID) {
		return ErrInvalid
	}
	return storeError(c.store.SetDefault(context.Background(), scope, profileID))
}

func (c *Catalog) Pin(workspaceID, scenarioID, profileID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return err
	}
	if !selectable(profileID) || !validScenarioID(scenarioID) {
		return ErrInvalid
	}
	return storeError(c.store.Pin(context.Background(), scope, scenarioID, profileID))
}

func (c *Catalog) PinIfUnset(workspaceID, scenarioID, profileID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	scope, err := c.enter(workspaceID)
	if err != nil {
		return err
	}
	if !selectable(profileID) || !validScenarioID(scenarioID) {
		return ErrInvalid
	}
	if profileID == "" {
		return nil
	}
	return storeError(c.store.PinIfUnset(context.Background(), scope, scenarioID, profileID))
}

func selectable(profileID string) bool {
	if profileID == "" {
		return true
	}
	_, err := uuid.Parse(profileID)
	return err == nil
}

func validScenarioID(scenarioID string) bool {
	return scenarioID != "" && len(scenarioID) <= maxScenarioIDBytes && !strings.ContainsFunc(scenarioID, unicode.IsControl)
}
