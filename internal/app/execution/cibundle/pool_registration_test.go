package cibundle

import (
	"bytes"
	"strings"
	"testing"

	scenariodomain "teleflow/internal/core/scenario/domain"
)

func TestPoolRegistrationBundle(t *testing.T) {
	const start = `{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"001","endDn":"001","register":true,"cps":1,"maxCall":1,"concurrencyCall":1,`
	const end = `}}],"edges":[]}`
	for _, tc := range []struct{ key, value string }{
		{"dnAccounts", `[{"dn":"001","authId":"private-id","password":"private-pass"}]`},
		{"dispatch", `{"mode":"external","target":"1234","cooldownMs":10}`},
		{"managedReceiver", `true`},
		{"registerCps", `5`},
	} {
		t.Run(tc.key, func(t *testing.T) {
			flow := start + `"registerAuth":true,"authPassword":"private-pass","` + tc.key + `":` + tc.value + end
			_, err := Export(scenariodomain.Scenario{FlowData: flow}, []string{"REGISTER=200"}, "")
			if err == nil || !strings.Contains(err.Error(), tc.key) || strings.Contains(err.Error(), "private-") {
				t.Fatal("export must identify unsupported settings without leaking values")
			}
		})
	}
	flow := start + `"registerAuth":true,"authPassword":"private-pass"` + end
	b, err := Export(scenariodomain.Scenario{FlowData: flow}, []string{"REGISTER=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := b.Write(&out); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), "private-pass") || !strings.Contains(out.String(), "TELEFLOW_NODE_1_AUTH_PASSWORD") {
		t.Fatal("shared pool password must be supplied by the runner, not the desktop")
	}
}
