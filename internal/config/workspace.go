package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/google/uuid"
)

const defaultWorkspaceID = "default"

var (
	workspaceName    = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._-]{0,47}$`)
	workspaceMu      sync.Mutex
	desktopWorkspace *workspaceSession
)

type Workspace struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Production bool   `json:"production"`
}

type WorkspaceState struct {
	ActiveID   string      `json:"activeId"`
	NextID     string      `json:"nextId"`
	Workspaces []Workspace `json:"workspaces"`
}

type workspaceCatalog struct {
	NextID     string      `json:"nextId"`
	Workspaces []Workspace `json:"workspaces"`
}

type workspaceSession struct {
	root   string
	active Workspace
}

func InitializeWorkspace() error {
	workspaceMu.Lock()
	defer workspaceMu.Unlock()
	if desktopWorkspace != nil {
		return nil
	}
	root, err := defaultWorkspaceDir()
	if err != nil {
		return err
	}
	catalog, err := loadCatalog(root)
	if errors.Is(err, os.ErrNotExist) {
		catalog = workspaceCatalog{NextID: defaultWorkspaceID, Workspaces: []Workspace{{ID: defaultWorkspaceID, Name: "Default"}}}
		err = catalog.save(root)
	}
	if err != nil {
		return err
	}
	if _, err := workspaceDirectory(root, catalog.NextID); err != nil {
		return err
	}
	desktopWorkspace = &workspaceSession{root: root, active: *catalog.find(catalog.NextID)}
	return nil
}

func WorkspaceDir() (string, error) {
	workspaceMu.Lock()
	defer workspaceMu.Unlock()
	if desktopWorkspace == nil {
		return defaultWorkspaceDir()
	}
	return workspaceDirectory(desktopWorkspace.root, desktopWorkspace.active.ID)
}

func ProductionWorkspace() bool {
	workspaceMu.Lock()
	defer workspaceMu.Unlock()
	return desktopWorkspace != nil && desktopWorkspace.active.Production
}

func ProductionDatabase(path string) (bool, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return false, err
	}
	realPath, err := filepath.EvalSymlinks(absolute)
	if err != nil {
		return false, err
	}
	root, id := filepath.Dir(realPath), defaultWorkspaceID
	if parent := filepath.Dir(root); strings.EqualFold(filepath.Base(parent), "workspaces") {
		if workspaceID, err := uuid.Parse(filepath.Base(root)); err == nil {
			root, id = filepath.Dir(parent), workspaceID.String()
		}
	}
	catalog, err := loadCatalog(root)
	if errors.Is(err, os.ErrNotExist) && id == defaultWorkspaceID {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	workspace := catalog.find(id)
	if workspace == nil {
		return false, errors.New("unknown workspace database")
	}
	return workspace.Production, nil
}

func GetWorkspaces() (WorkspaceState, error) {
	return workspaceState(nil, false)
}

func CreateWorkspace(name string, production bool) (WorkspaceState, error) {
	return workspaceState(func(c *workspaceCatalog) error {
		c.Workspaces = append(c.Workspaces, Workspace{ID: uuid.NewString(), Name: strings.Trim(name, " "), Production: production})
		return nil
	}, false)
}

func UpdateWorkspace(id, name string, production bool) (WorkspaceState, error) {
	return workspaceState(func(c *workspaceCatalog) error {
		w := c.find(id)
		if w == nil {
			return errors.New("workspace not found")
		}
		w.Name, w.Production = strings.Trim(name, " "), production
		return nil
	}, false)
}

func WorkspaceDatabases(id string) (string, string, error) {
	workspaceMu.Lock()
	defer workspaceMu.Unlock()
	if desktopWorkspace == nil {
		return "", "", errors.New("workspace not initialized")
	}
	catalog, err := loadCatalog(desktopWorkspace.root)
	if err != nil {
		return "", "", err
	}
	if catalog.find(id) == nil {
		return "", "", errors.New("workspace not found")
	}
	dir, err := workspaceDirectory(desktopWorkspace.root, id)
	if err != nil {
		return "", "", err
	}
	scenarios, err := databasePathIn(dir, scenarioDBFileName)
	if err != nil {
		return "", "", err
	}
	logDir, err := logDirectoryIn(dir)
	if err != nil {
		return "", "", err
	}
	logs, err := databasePathIn(logDir, "logs.db")
	return scenarios, logs, err
}

func SelectWorkspace(id string) (WorkspaceState, error) {
	return workspaceState(func(c *workspaceCatalog) error {
		if c.find(id) == nil {
			return errors.New("workspace not found")
		}
		if _, err := workspaceDirectory(desktopWorkspace.root, id); err != nil {
			return err
		}
		c.NextID = id
		return nil
	}, true)
}

func workspaceState(change func(*workspaceCatalog) error, activate bool) (WorkspaceState, error) {
	workspaceMu.Lock()
	defer workspaceMu.Unlock()
	session := desktopWorkspace
	if session == nil {
		return WorkspaceState{}, errors.New("workspace not initialized")
	}
	catalog, err := loadCatalog(session.root)
	if err != nil {
		return WorkspaceState{}, err
	}
	if catalog.find(session.active.ID) == nil {
		return WorkspaceState{}, errors.New("active workspace not found")
	}
	if change != nil {
		if err := change(&catalog); err != nil {
			return WorkspaceState{}, err
		}
		if err := catalog.save(session.root); err != nil {
			return WorkspaceState{}, err
		}
	}
	if activate {
		session.active = *catalog.find(catalog.NextID)
	} else {
		session.active = *catalog.find(session.active.ID)
	}
	return WorkspaceState{ActiveID: session.active.ID, NextID: catalog.NextID, Workspaces: catalog.Workspaces}, nil
}

func (c workspaceCatalog) find(id string) *Workspace {
	for i := range c.Workspaces {
		if c.Workspaces[i].ID == id {
			return &c.Workspaces[i]
		}
	}
	return nil
}

func (c workspaceCatalog) validate() error {
	ids := make(map[string]bool, len(c.Workspaces))
	names := make(map[string]bool, len(c.Workspaces))
	for _, w := range c.Workspaces {
		if w.ID != defaultWorkspaceID {
			id, err := uuid.Parse(w.ID)
			if err != nil || id.String() != w.ID {
				return errors.New("invalid workspace ID")
			}
		}
		if !workspaceName.MatchString(w.Name) || strings.Contains(w.Name, "..") || strings.HasSuffix(w.Name, ".") || strings.HasSuffix(w.Name, " ") {
			return errors.New("invalid workspace name")
		}
		name := strings.ToLower(w.Name)
		if ids[w.ID] || names[name] {
			return errors.New("duplicate workspace")
		}
		ids[w.ID], names[name] = true, true
	}
	if !ids[defaultWorkspaceID] || !ids[c.NextID] {
		return errors.New("invalid workspace selection")
	}
	return nil
}

func loadCatalog(root string) (workspaceCatalog, error) {
	var catalog workspaceCatalog
	path := filepath.Join(root, "workspaces.json")
	info, err := os.Lstat(path)
	if err != nil {
		return catalog, err
	}
	if !info.Mode().IsRegular() {
		return catalog, errors.New("invalid workspace catalog")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return catalog, err
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		return catalog, err
	}
	return catalog, catalog.validate()
}

func (c workspaceCatalog) save(root string) error {
	if err := c.validate(); err != nil {
		return err
	}
	file, err := os.CreateTemp(root, ".workspaces-*")
	if err != nil {
		return err
	}
	err = json.NewEncoder(file).Encode(c)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(file.Name(), filepath.Join(root, "workspaces.json"))
	}
	if err != nil {
		os.Remove(file.Name())
	}
	return err
}
