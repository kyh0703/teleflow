package domain

import (
	"encoding/json"
	"fmt"
	"strings"
)

// FlowDefinition is the persisted scenario file payload owned by a Scenario.
type FlowDefinition struct {
	raw string
}

func NewFlowDefinition(raw string) (FlowDefinition, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		trimmed = "{}"
	}

	var decoded map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &decoded); err != nil {
		return FlowDefinition{}, fmt.Errorf("flow definition must be valid JSON: %w", err)
	}

	return FlowDefinition{raw: trimmed}, nil
}

func MustFlowDefinition(raw string) FlowDefinition {
	flow, err := NewFlowDefinition(raw)
	if err != nil {
		panic(err)
	}
	return flow
}

func (f FlowDefinition) String() string {
	if f.raw == "" {
		return "{}"
	}
	return f.raw
}

type LegacyRegisterAuth struct {
	NodeID   string
	Active   bool
	Pool     bool
	DN       string
	StartDN  string
	EndDN    string
	AuthID   string
	Password string
	Accounts []LegacyDNAccount
}

type LegacyDNAccount struct {
	DN       string `json:"dn"`
	AuthID   string `json:"authId"`
	Password string `json:"password"`
}

func SplitRegisterAuth(raw string) (string, []LegacyRegisterAuth, error) {
	var flow map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &flow); err != nil {
		return "", nil, fmt.Errorf("flow definition must be valid JSON: %w", err)
	}
	if err := rejectRegisterReferences(flow); err != nil {
		return "", nil, err
	}
	nodesRaw, ok := flow["nodes"]
	if !ok {
		return raw, nil, nil
	}
	var nodes []json.RawMessage
	if err := json.Unmarshal(nodesRaw, &nodes); err != nil {
		return "", nil, fmt.Errorf("flow nodes must be an array: %w", err)
	}
	var accounts []LegacyRegisterAuth
	for i, rawNode := range nodes {
		var node map[string]json.RawMessage
		if err := json.Unmarshal(rawNode, &node); err != nil {
			continue
		}
		var data map[string]json.RawMessage
		if err := json.Unmarshal(node["data"], &data); err != nil || data == nil {
			continue
		}
		if err := rejectRegisterReferences(data); err != nil {
			return "", nil, err
		}
		account, found, err := takeRegisterAuth(node, data)
		if err != nil {
			return "", nil, err
		}
		if !found {
			continue
		}
		accounts = append(accounts, account)
		if node["data"], err = json.Marshal(data); err != nil {
			return "", nil, err
		}
		if nodes[i], err = json.Marshal(node); err != nil {
			return "", nil, err
		}
	}
	if len(accounts) == 0 {
		return raw, nil, nil
	}
	var err error
	if flow["nodes"], err = json.Marshal(nodes); err != nil {
		return "", nil, err
	}
	clean, err := json.Marshal(flow)
	if err != nil {
		return "", nil, err
	}
	return string(clean), accounts, nil
}

func rejectRegisterReferences(object map[string]json.RawMessage) error {
	for _, key := range [...]string{"registerApproval", "registerProfileId"} {
		if _, ok := object[key]; ok {
			return fmt.Errorf("persisted %s is not allowed", key)
		}
	}
	return nil
}

func takeRegisterAuth(node, data map[string]json.RawMessage) (LegacyRegisterAuth, bool, error) {
	var nodeType string
	_ = json.Unmarshal(node["type"], &nodeType)
	pool := nodeType == "phonePool" || nodeType == "startPool"
	if !pool && nodeType != "phone" && nodeType != "sipInstance" {
		return LegacyRegisterAuth{}, false, nil
	}
	account := LegacyRegisterAuth{Pool: pool}
	_ = json.Unmarshal(node["id"], &account.NodeID)
	if err := decodeRegisterField(data, "registerAuth", &account.Active); err != nil {
		return LegacyRegisterAuth{}, false, fmt.Errorf("invalid registerAuth on node %q", account.NodeID)
	}
	if err := decodeRegisterField(data, "authPassword", &account.Password); err != nil {
		return LegacyRegisterAuth{}, false, fmt.Errorf("invalid authPassword on node %q", account.NodeID)
	}
	_, found := data["authPassword"]
	delete(data, "authPassword")
	identityKey := "authId"
	if pool {
		identityKey = "dnAccounts"
		if err := decodeRegisterField(data, identityKey, &account.Accounts); err != nil {
			return LegacyRegisterAuth{}, false, fmt.Errorf("invalid dnAccounts on node %q", account.NodeID)
		}
		_ = json.Unmarshal(data["startDn"], &account.StartDN)
		_ = json.Unmarshal(data["endDn"], &account.EndDN)
		account.StartDN = strings.TrimSpace(account.StartDN)
		account.EndDN = strings.TrimSpace(account.EndDN)
	} else {
		if err := decodeRegisterField(data, identityKey, &account.AuthID); err != nil {
			return LegacyRegisterAuth{}, false, fmt.Errorf("invalid authId on node %q", account.NodeID)
		}
		_ = json.Unmarshal(data["dn"], &account.DN)
		account.DN = strings.TrimSpace(account.DN)
	}
	if _, ok := data[identityKey]; ok {
		found = true
		delete(data, identityKey)
	}
	return account, found, nil
}

func decodeRegisterField(data map[string]json.RawMessage, key string, target any) error {
	value, ok := data[key]
	if !ok {
		return nil
	}
	return json.Unmarshal(value, target)
}
