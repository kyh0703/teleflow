package domain

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestNewFlowDefinitionValidatesJSON(t *testing.T) {
	flow, err := NewFlowDefinition(`{"nodes":[],"edges":[]}`)
	if err != nil {
		t.Fatalf("NewFlowDefinition() error = %v", err)
	}
	if flow.String() != `{"nodes":[],"edges":[]}` {
		t.Fatalf("flow string = %q", flow.String())
	}
}

func TestNewFlowDefinitionDefaultsEmptyPayload(t *testing.T) {
	flow, err := NewFlowDefinition(" ")
	if err != nil {
		t.Fatalf("NewFlowDefinition() error = %v", err)
	}
	if flow.String() != "{}" {
		t.Fatalf("flow string = %q, want {}", flow.String())
	}
}

func TestNewFlowDefinitionRejectsInvalidJSON(t *testing.T) {
	if _, err := NewFlowDefinition("{"); err == nil {
		t.Fatal("expected invalid JSON error")
	}
}

func assertSameJSON(t *testing.T, got, want string) {
	t.Helper()
	var gotValue, wantValue any
	if err := json.Unmarshal([]byte(got), &gotValue); err != nil {
		t.Fatalf("clean flow is not JSON: %v", err)
	}
	if err := json.Unmarshal([]byte(want), &wantValue); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(gotValue, wantValue) {
		t.Fatalf("clean flow = %s\nwant %s", got, want)
	}
}

func TestSplitRegisterAuthReturnsOriginalBytesWithoutSecrets(t *testing.T) {
	raw := `{ "nodes": [ { "id": "p", "type": "phone", "data": { "registerAuth": false, "dn": "0200" } }, { "id": "pool", "type": "phonePool", "data": { "registerAuth": true, "startDn": "1000", "endDn": "1099" } } ] }`
	clean, accounts, err := SplitRegisterAuth(raw)
	if err != nil || clean != raw || len(accounts) != 0 {
		t.Fatalf("SplitRegisterAuth() = %q, %#v, %v; want original bytes and no accounts", clean, accounts, err)
	}
}

func TestSplitRegisterAuthPreservesRawJSONAndExtractsSinglePhoneSecrets(t *testing.T) {
	raw := `{"unknown":{"n":1},"nodes":[{"id":"phone-1","type":"phone","position":{"x":2},"data":{"dn":"0200","registerAuth":true,"authId":"alice","authPassword":"secret","registerIntervalSeconds":120,"extra":1.50}},{"id":"trunk","type":"trunk","data":{"ani":"0100","authPassword":"trunk-secret"}}],"edges":[]}`
	clean, accounts, err := SplitRegisterAuth(raw)
	if err != nil {
		t.Fatalf("SplitRegisterAuth() error = %v", err)
	}
	if !strings.Contains(clean, `"extra":1.50`) {
		t.Fatalf("clean flow rewrote an unrelated number: %s", clean)
	}
	assertSameJSON(t, clean, `{"unknown":{"n":1},"nodes":[{"id":"phone-1","type":"phone","position":{"x":2},"data":{"dn":"0200","registerAuth":true,"registerIntervalSeconds":120,"extra":1.50}},{"id":"trunk","type":"trunk","data":{"ani":"0100","authPassword":"trunk-secret"}}],"edges":[]}`)
	want := []LegacyRegisterAuth{{NodeID: "phone-1", Active: true, DN: "0200", AuthID: "alice", Password: "secret"}}
	if !reflect.DeepEqual(accounts, want) {
		t.Fatalf("accounts = %#v, want %#v", accounts, want)
	}
}

func TestSplitRegisterAuthPreservesDisabledAuth(t *testing.T) {
	raw := `{"nodes":[{"id":"legacy","type":"sipInstance","data":{"dn":"0300","registerAuth":false,"authId":"old","authPassword":"secret","authPasswordExtra":1}}]}`
	clean, accounts, err := SplitRegisterAuth(raw)
	if err != nil {
		t.Fatalf("SplitRegisterAuth() error = %v", err)
	}
	assertSameJSON(t, clean, `{"nodes":[{"id":"legacy","type":"sipInstance","data":{"dn":"0300","registerAuth":false,"authPasswordExtra":1}}]}`)
	want := []LegacyRegisterAuth{{NodeID: "legacy", DN: "0300", AuthID: "old", Password: "secret"}}
	if !reflect.DeepEqual(accounts, want) {
		t.Fatalf("accounts = %#v, want %#v", accounts, want)
	}
}

func TestRegisterOverlaySplitRegisterAuthExtractsPoolSharedPassword(t *testing.T) {
	raw := `{"nodes":[{"id":"pool","type":"phonePool","position":{"x":7},"data":{"register":true,"registerAuth":true,"startDn":" 0100 ","endDn":"0199","authPassword":"pool-secret","registerCps":20}}]}`
	clean, accounts, err := SplitRegisterAuth(raw)
	if err != nil {
		t.Fatalf("SplitRegisterAuth() error = %v", err)
	}
	assertSameJSON(t, clean, `{"nodes":[{"id":"pool","type":"phonePool","position":{"x":7},"data":{"register":true,"registerAuth":true,"startDn":" 0100 ","endDn":"0199","registerCps":20}}]}`)
	want := []LegacyRegisterAuth{{NodeID: "pool", Active: true, Pool: true, StartDN: "0100", EndDN: "0199", Password: "pool-secret"}}
	if !reflect.DeepEqual(accounts, want) {
		t.Fatalf("accounts = %#v, want %#v", accounts, want)
	}
}

func TestRegisterOverlaySplitRegisterAuthExtractsPoolDNAccounts(t *testing.T) {
	raw := `{"nodes":[{"id":"pool","type":"startPool","data":{"registerAuth":true,"startDn":"0200","endDn":"0201","dnAccounts":[{"dn":"0200","authId":"alice","password":"one"},{"dn":"0201","authId":"bob","password":"two"}]}}]}`
	clean, accounts, err := SplitRegisterAuth(raw)
	if err != nil {
		t.Fatalf("SplitRegisterAuth() error = %v", err)
	}
	assertSameJSON(t, clean, `{"nodes":[{"id":"pool","type":"startPool","data":{"registerAuth":true,"startDn":"0200","endDn":"0201"}}]}`)
	want := []LegacyRegisterAuth{{NodeID: "pool", Active: true, Pool: true, StartDN: "0200", EndDN: "0201", Accounts: []LegacyDNAccount{
		{DN: "0200", AuthID: "alice", Password: "one"},
		{DN: "0201", AuthID: "bob", Password: "two"},
	}}}
	if !reflect.DeepEqual(accounts, want) {
		t.Fatalf("accounts = %#v, want %#v", accounts, want)
	}
}

func TestRegisterOverlaySplitRegisterAuthRemovesEmptyPoolCredentialKeys(t *testing.T) {
	raw := `{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"1","endDn":"2","authPassword":"","dnAccounts":[]}}]}`
	clean, accounts, err := SplitRegisterAuth(raw)
	if err != nil {
		t.Fatalf("SplitRegisterAuth() error = %v", err)
	}
	assertSameJSON(t, clean, `{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"1","endDn":"2"}}]}`)
	if len(accounts) != 1 || accounts[0].Password != "" || len(accounts[0].Accounts) != 0 {
		t.Fatalf("accounts = %#v", accounts)
	}
}

func TestRegisterOverlaySplitRegisterAuthLeavesTrunkPoolsUntouched(t *testing.T) {
	raw := `{"nodes":[{"id":"trunks","type":"trunkPool","data":{"authPassword":"trunk-secret","dnAccounts":[]}}]}`
	clean, accounts, err := SplitRegisterAuth(raw)
	if err != nil || clean != raw || len(accounts) != 0 {
		t.Fatalf("SplitRegisterAuth() = %q, %#v, %v; want the trunk pool untouched", clean, accounts, err)
	}
}

func TestRegisterOverlaySplitRegisterAuthRejectsMalformedCredentials(t *testing.T) {
	for _, raw := range []string{
		`{"nodes":[{"id":"p","type":"phone","data":{"authPassword":7}}]}`,
		`{"nodes":[{"id":"p","type":"phone","data":{"registerAuth":"yes"}}]}`,
		`{"nodes":[{"id":"pool","type":"phonePool","data":{"authPassword":7}}]}`,
		`{"nodes":[{"id":"pool","type":"phonePool","data":{"dnAccounts":"0200,alice,secret"}}]}`,
		`{"nodes":[{"id":"pool","type":"startPool","data":{"dnAccounts":[{"dn":"0200","password":7}]}}]}`,
	} {
		_, _, err := SplitRegisterAuth(raw)
		if err == nil {
			t.Fatalf("SplitRegisterAuth(%s) error = nil", raw)
		}
		if strings.Contains(err.Error(), "secret") {
			t.Fatalf("error exposed a credential: %v", err)
		}
	}
}

func TestSplitRegisterAuthRejectsProfileReferences(t *testing.T) {
	for _, raw := range []string{
		`{"registerApproval":{},"nodes":[]}`,
		`{"registerProfileId":"profile","nodes":[]}`,
		`{"nodes":[{"id":"p","type":"phone","data":{"registerProfileId":"profile"}}]}`,
		`{"nodes":[{"id":"p","type":"trunk","data":{"registerApproval":{}}}]}`,
	} {
		if _, _, err := SplitRegisterAuth(raw); err == nil {
			t.Fatalf("SplitRegisterAuth(%s) error = nil", raw)
		}
	}
}
