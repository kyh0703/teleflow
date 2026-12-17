package cibundle

import (
	"bytes"
	"strings"
	"testing"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/scenario/domain"
)

func TestIndependentPhoneControlsBundle(t *testing.T) {
	const flow = `{"nodes":[
		{"id":"p","type":"phone","data":{"dn":"100","pbxHost":"primary.test","pbxPort":"5060","registrationPolicy":"independent","secondaryHost":"secondary.test","secondaryPort":5070,"monitorEnabled":true,"monitorIntervalSeconds":15,"monitorFailureLimit":4,"sessionRefreshMethod":"OPTIONS","sessionRefreshIntervalSeconds":300}},
		{"id":"d","type":"command","data":{"command":"MakeCall","number":"200","sessionRefreshMethod":"UPDATE","sessionExpires":120}}
	],"edges":[{"source":"p","target":"d"}]}`
	b, err := Export(domain.Scenario{ID: "test", Name: "Call", FlowData: flow}, []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := b.Write(&buf); err != nil {
		t.Fatal(err)
	}
	data := buf.String()
	if strings.Contains(data, "primary.test") || strings.Contains(data, "secondary.test") {
		t.Fatal("registrar addresses were not moved to runner inputs")
	}
	decoded, err := Decode(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"PBX_HOST": "a.test", "PBX_PORT": "5080", "SECONDARY_HOST": "b.test", "SECONDARY_PORT": "5090"}
	scenario, err := decoded.Resolve(func(name string) (string, bool) {
		v, ok := env[strings.TrimPrefix(name, "TELEFLOW_NODE_1_")]
		return v, ok
	})
	if err != nil {
		t.Fatal(err)
	}
	g, err := compiler.ParseScenario(scenario.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	c := g.Instances["p"].Config
	if c.PBXHost != "a.test" || c.SecondaryHost != "b.test" || c.RegistrationPolicy != "independent" || c.ManualFailback ||
		!c.MonitorEnabled || c.MonitorIntervalSeconds != 15 || c.MonitorFailureLimit != 4 || c.SessionRefreshMethod != "OPTIONS" ||
		c.SessionRefreshIntervalSeconds != 300 || g.Nodes["d"].Data["sessionRefreshMethod"] != "UPDATE" {
		t.Fatal("runner lost independent phone settings or changed the explicit command timer")
	}
	for _, change := range [][2]string{
		{`"monitorEnabled": true`, `"manualFailback": true`},
		{`"monitorEnabled": true`, `"monitorEnabled": "true"`},
		{`"monitorFailureLimit": 4`, `"monitorFailureLimit": 101`},
		{`"monitorIntervalSeconds": 15`, `"monitorIntervalSeconds": 0.5`},
		{`"sessionRefreshMethod": "OPTIONS"`, `"sessionRefreshMethod": "BYE"`},
		{`"sessionRefreshIntervalSeconds": 300`, `"sessionRefreshIntervalSeconds": 0`},
	} {
		if _, err := Decode(strings.NewReader(strings.Replace(data, change[0], change[1], 1))); err == nil {
			t.Errorf("accepted invalid phone control: %s", change[1])
		}
	}
}

func TestRedundantRegistrationBundle(t *testing.T) {
	const flow = `{"nodes":[
		{"id":"p","type":"phone","data":{"dn":"100","pbxHost":"office.test","pbxPort":"15606","pbxTransport":"WSS","wsPath":"/sip","tlsServerName":"office.test","tlsCertFile":"desktop-cert.pem","tlsKeyFile":"desktop-key.pem","registerAuth":true,"authId":"desktop-id","authPassword":"desktop-secret","registrationPolicy":"dual","secondaryHost":"backup.test","secondaryPort":15607,"secondaryRegisterIntervalSeconds":480,"manualFailback":true}},
		{"id":"d","type":"command","data":{"command":"MakeCall","number":"200"}}
	],"edges":[{"source":"p","target":"d"}]}`
	b, err := Export(domain.Scenario{ID: "test", Name: "Call", FlowData: flow}, []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := b.Write(&buf); err != nil {
		t.Fatal(err)
	}
	data := buf.String()
	for _, secret := range []string{"desktop-", "office.test", "backup.test", "15606", "15607"} {
		if strings.Contains(data, secret) {
			t.Error("portable data contains desktop credentials or registrar addresses")
		}
	}
	decoded, err := Decode(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	env := map[string]string{
		"PBX_HOST": "primary.runner.test", "PBX_PORT": "443", "SECONDARY_HOST": "backup.runner.test", "SECONDARY_PORT": "8443",
		"TLS_SERVER_NAME": "common.runner.test", "TLS_CERT_FILE": "runner-cert.pem", "TLS_KEY_FILE": "runner-key.pem",
		"AUTH_USERNAME": "runner-id", "AUTH_PASSWORD": "runner-secret",
	}
	lookup := func(name string) (string, bool) {
		v, ok := env[strings.TrimPrefix(name, "TELEFLOW_NODE_1_")]
		return v, ok
	}
	scenario, err := decoded.Resolve(lookup)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(scenario.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	c := graph.Instances["p"].Config
	if c.PBXHost != "primary.runner.test" || c.PBXPort != "443" || c.SecondaryHost != "backup.runner.test" || c.SecondaryPort != 8443 ||
		c.TLSServerName != "common.runner.test" || c.WSPath != "/sip" || c.AuthPassword != "runner-secret" || c.RegistrationPolicy != "dual" || !c.ManualFailback || c.SecondaryRegisterIntervalSeconds != 480 {
		t.Fatal("runner did not restore the protected registrar pair")
	}
	for _, malformed := range []string{
		strings.Replace(data, `"registrationPolicy": "dual"`, `"registrationPolicy": "single"`, 1),
		strings.Replace(data, `"secondaryRegisterIntervalSeconds": 480`, `"secondaryRegisterIntervalSeconds": 0.5`, 1),
		strings.Replace(data, `"TELEFLOW_NODE_1_SECONDARY_HOST"`, `"TELEFLOW_NODE_1_PBX_HOST"`, 1),
	} {
		if _, err := Decode(strings.NewReader(malformed)); err == nil {
			t.Error("accepted tampered secondary registration contract")
		}
	}
	local := strings.Replace(data, `"scenario": {`, `"scenario": {"localOnly":true,`, 1)
	localBundle, err := Decode(strings.NewReader(local))
	if err == nil {
		if _, err := localBundle.Resolve(lookup); err == nil {
			t.Error("local-only scenario accepted external registrars")
		}
	}
	for _, field := range []string{"pbxHost", "pbxPort", "secondaryHost", "secondaryPort"} {
		bad := strings.Replace(data, `"registrationPolicy":`, `"`+field+`":"private","registrationPolicy":`, 1)
		if _, err := Decode(strings.NewReader(bad)); err == nil || strings.Contains(err.Error(), "private") {
			t.Fatalf("inline %s was not safely rejected: %v", field, err)
		}
	}
	for _, tc := range [][2]string{{"SECONDARY_HOST", "private@bad"}, {"SECONDARY_HOST", ""}, {"SECONDARY_PORT", "-1"}, {"SECONDARY_PORT", "65536"}, {"PBX_PORT", "0"}} {
		saved := env[tc[0]]
		env[tc[0]] = tc[1]
		if _, err := decoded.Resolve(lookup); err == nil || strings.Contains(err.Error(), "private") {
			t.Errorf("unsafe %s input: %v", tc[0], err)
		}
		env[tc[0]] = saved
	}
	env["SECONDARY_HOST"], env["SECONDARY_PORT"] = "PRIMARY.RUNNER.TEST.", "443"
	if _, err := decoded.Resolve(lookup); err == nil {
		t.Fatal("runner accepted duplicate registrars")
	}
}
