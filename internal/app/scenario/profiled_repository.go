package scenario

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"

	"teleflow/internal/app/registerprofile"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/scenario/domain"
	"teleflow/internal/core/scenario/ports"
)

type profiledRepository struct {
	ports.MigratableRepository
	profiles *registerprofile.Catalog
}

func NewProfiledRepository(repo ports.MigratableRepository, profiles *registerprofile.Catalog) ports.Repository {
	return &profiledRepository{MigratableRepository: repo, profiles: profiles}
}

func (r *profiledRepository) LoadScenario(ctx context.Context, id string) (*domain.Scenario, error) {
	scenario, err := r.MigratableRepository.LoadScenario(ctx, id)
	if err != nil {
		return nil, err
	}
	clean, legacy, err := domain.SplitRegisterAuth(scenario.FlowData)
	if err != nil {
		return nil, err
	}
	if clean == scenario.FlowData {
		return scenario, nil
	}
	if r.profiles == nil || !r.profiles.CanMigrateLegacy() {
		return nil, registerprofile.ErrMigrationRequired
	}
	workspaceID, err := r.profiles.ActiveWorkspaceID()
	if err != nil {
		return nil, registerprofile.ErrMigrationRequired
	}
	firstLayerID := ""
	for index, layer := range legacyLayers(legacy) {
		profileID, err := r.importLayer(workspaceID, scenario, index+1, layer)
		if err != nil {
			return nil, err
		}
		if index == 0 {
			firstLayerID = profileID
		}
	}
	replaceErr := r.MigratableRepository.ReplaceRegisterFlow(ctx, scenario.ID, scenario.FlowData, clean)
	current, err := r.MigratableRepository.LoadScenario(ctx, id)
	if replaceErr == nil {
		if firstLayerID != "" {
			_ = r.profiles.PinIfUnset(workspaceID, scenario.ID, firstLayerID)
		}
		return current, err
	}
	if err != nil {
		return nil, replaceErr
	}
	if settled, _, err := domain.SplitRegisterAuth(current.FlowData); err != nil || settled != current.FlowData {
		return nil, replaceErr
	}
	return current, nil
}

func (r *profiledRepository) DeleteScenario(ctx context.Context, id string) error {
	if err := r.MigratableRepository.DeleteScenario(ctx, id); err != nil {
		return err
	}
	if r.profiles == nil {
		return nil
	}
	if workspaceID, err := r.profiles.ActiveWorkspaceID(); err == nil {
		_ = r.profiles.Pin(workspaceID, id, "")
	}
	return nil
}

func (r *profiledRepository) importLayer(workspaceID string, scenario *domain.Scenario, number int, layer registerprofile.LegacyImport) (string, error) {
	seed := []any{workspaceID, scenario.ID, scenario.UpdatedAt.UTC().Format(time.RFC3339Nano)}
	layer.Name = strings.Map(dropControl, scenario.Name) + " · REGISTER"
	if number > 1 {
		seed = append(seed, number)
		layer.Name += " (" + strconv.Itoa(number) + ")"
	}
	encoded, err := json.Marshal(seed)
	if err != nil {
		return "", err
	}
	layer.ID = uuid.NewSHA1(uuid.NameSpaceURL, encoded).String()
	_, err = r.profiles.ImportLegacy(workspaceID, layer)
	if errors.Is(err, registerprofile.ErrConflict) {
		layer.Name += " (" + layer.ID[:8] + ")"
		_, err = r.profiles.ImportLegacy(workspaceID, layer)
	}
	return layer.ID, err
}

func dropControl(char rune) rune {
	if unicode.IsControl(char) {
		return -1
	}
	return char
}

func legacyLayers(nodes []domain.LegacyRegisterAuth) []registerprofile.LegacyImport {
	var layers registerprofile.LegacyLayers
	for _, node := range nodes {
		switch {
		case !node.Pool:
			layers.AddAccount(registerprofile.AccountInput{DN: node.DN, AuthID: node.AuthID, Password: node.Password})
		case len(node.Accounts) > 0:
			for _, row := range node.Accounts {
				layers.AddAccount(registerprofile.AccountInput{DN: row.DN, AuthID: row.AuthID, Password: row.Password})
			}
		case node.Password != "":
			for _, span := range poolRanges(node.StartDN, node.EndDN) {
				span.Password = node.Password
				layers.AddRange(span)
			}
		}
	}
	return layers.Imports()
}

func poolRanges(startDN, endDN string) []registerprofile.RangeInput {
	dns, err := compiler.ExpandDNRange(startDN, endDN)
	if err != nil {
		return nil
	}
	var ranges []registerprofile.RangeInput
	for first := 0; first < len(dns); {
		last := first
		for last+1 < len(dns) && len(dns[last+1]) == len(dns[first]) {
			last++
		}
		ranges = append(ranges, registerprofile.RangeInput{StartDN: dns[first], EndDN: dns[last]})
		first = last + 1
	}
	return ranges
}
