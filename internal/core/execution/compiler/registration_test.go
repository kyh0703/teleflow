package compiler

import (
	"fmt"
	"strings"
	"testing"
)

const registeredFlow = `{"nodes":[{"id":"p","type":"phone","data":{"dn":"100","pbxHost":"pbx.test","register":true,"registrationPolicy":"dual","secondaryHost":"backup.test","secondaryPort":5070}},{"id":"d","type":"command","data":{"command":"MakeCall","number":"200"}}],"edges":[{"source":"p","target":"d"}]}`

func TestRedundantRegistration(t *testing.T) {
	for _, tc := range []struct {
		policy, fields, port string
		interval             int
	}{
		{"standby", `"pbxTransport":"TCP","registerIntervalSeconds":450`, "5060", 450},
		{"dual", `"pbxTransport":"TLS","tlsCertFile":"cert.pem","tlsKeyFile":"key.pem","secondaryRegisterIntervalSeconds":60`, "5061", 60},
		{"active-active", `"pbxTransport":"WS","wsPath":"/sip"`, "80", 300},
		{"independent", `"pbxTransport":"TCP","secondaryRegisterIntervalSeconds":480,"manualFailback":false`, "5060", 480},
	} {
		t.Run(tc.policy, func(t *testing.T) {
			flow := strings.Replace(registeredFlow, `"dual"`, `"`+tc.policy+`",`+tc.fields, 1)
			g, err := ParseScenario(flow)
			if err != nil {
				t.Fatal(err)
			}
			c := g.Instances["p"].Config
			if len(g.Instances) != 1 || !c.Register || c.DN != "100" || c.RegistrationPolicy != tc.policy || c.PBXPort != tc.port ||
				c.SecondaryHost != "backup.test" || c.SecondaryPort != 5070 || c.SecondaryRegisterIntervalSeconds != tc.interval {
				t.Fatalf("wrong registration endpoints: %+v", c)
			}
		})
	}
}

func TestRejectUnsafeRegistration(t *testing.T) {
	for _, tc := range []struct{ name, old, replacement string }{
		{"unknown policy", `"dual"`, `"custom"`}, {"bad policy type", `"dual"`, `null`},
		{"independent failback", `"dual"`, `"independent","manualFailback":true`},
		{"independent duplicate", `"dual","secondaryHost":"backup.test","secondaryPort":5070`, `"independent","secondaryHost":"PBX.TEST.","secondaryPort":5060`},
		{"missing policy", `"registrationPolicy":"dual",`, ``}, {"single with backup", `"dual"`, `"single"`},
		{"invalid host", `"backup.test"`, `"sip:private@backup.test"`}, {"missing host", `"backup.test"`, `""`},
		{"host type", `"backup.test"`, `null`}, {"port string", `5070`, `"5070"`}, {"fractional port", `5070`, `5070.5`},
		{"missing port", `,"secondaryPort":5070`, ``}, {"invalid port", `5070`, `65536`},
		{"invalid interval", `5070`, `5070,"secondaryRegisterIntervalSeconds":-1`},
		{"interval type", `5070`, `5070,"secondaryRegisterIntervalSeconds":"180"`},
		{"manual type", `5070`, `5070,"manualFailback":null`}, {"transport type", `5070`, `5070,"pbxTransport":false`},
		{"primary port type", `5070`, `5070,"pbxPort":5060`}, {"primary port invalid", `5070`, `5070,"pbxPort":"99999"`},
		{"primary interval", `5070`, `5070,"registerIntervalSeconds":1.5`}, {"auth type", `5070`, `5070,"registerAuth":"true"`},
		{"malformed TLS", `5070`, `5070,"pbxTransport":"WSS"`},
		{"key content", `5070`, `5070,"pbxTransport":"TLS","tlsCertFile":"cert.pem","tlsKeyFile":"-----BEGIN PRIVATE KEY-----"`},
		{"invalid auth fallback", `"100"`, `"100@other.test"`},
		{"separate transport", `5070`, `5070,"secondaryTransport":"TLS"`}, {"separate credentials", `5070`, `5070,"secondaryAuthPassword":"private"`},
		{"implicit loopback bind", `"pbx.test"`, `"localhost"`}, {"explicit loopback bind", `5070`, `5070,"natBindIp":"127.0.0.1"`},
		{"local override", `5070`, `5070,"useCustomLocalEndpoint":true,"localPort":5073,"localIp":"127.0.0.1"`},
		{"trunk", `"phone"`, `"trunk"`}, {"pool", `"phone","data":{`, `"phonePool","data":{"startDn":"100","endDn":"101","cps":1,"maxCall":1,"concurrencyCall":1,`},
		{"disabled", `"register":true`, `"register":false`}, {"misplaced setting", `"number":"200"`, `"number":"200","manualFailback":true`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseScenario(strings.Replace(registeredFlow, tc.old, tc.replacement, 1))
			if err == nil || strings.Contains(err.Error(), "private") {
				t.Fatalf("expected safe registration validation error, got %v", err)
			}
		})
	}
}

func TestRegisterProfileRequirementDoesNotChangePhoneIdentity(t *testing.T) {
	for _, tc := range []struct {
		name     string
		nodeType string
		data     string
		register bool
		auth     bool
		required bool
	}{
		{"phone", "phone", `"dn":"100","pbxHost":"pbx.test","registerAuth":true`, true, false, true},
		{"legacy sip instance", "sipInstance", `"dn":"100","pbxHost":"pbx.test","registerAuth":true`, true, false, true},
		{"websocket client", "phone", `"dn":"100","pbxHost":"pbx.test","pbxTransport":"WSS","wsPath":"/sip","registerAuth":true`, true, false, true},
		{"trunk", "trunk", `"register":false`, false, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			flow := fmt.Sprintf(`{"nodes":[{"id":"p","type":%q,"data":{%s}}]}`, tc.nodeType, tc.data)
			graph, err := ParseScenario(flow)
			if err != nil {
				t.Fatal(err)
			}
			config := graph.Instances["p"].Config
			if config.Register != tc.register || config.RegisterAuth != tc.auth || config.RequiresRegisterProfile != tc.required {
				t.Fatalf("got register=%v registerAuth=%v requiresProfile=%v, want register=%v registerAuth=%v requiresProfile=%v", config.Register, config.RegisterAuth, config.RequiresRegisterProfile, tc.register, tc.auth, tc.required)
			}
		})
	}
}

func TestRegisterProfileRequirementRejectsMalformedAuthFields(t *testing.T) {
	for _, tc := range []struct {
		name         string
		data         string
		registerAuth bool
		required     bool
		wantErr      bool
	}{
		{"missing credentials", `"dn":"100","pbxHost":"pbx.test","registerAuth":true`, false, true, false},
		{"missing redundant credentials", `"dn":"100","pbxHost":"pbx.test","registerAuth":true,"registrationPolicy":"dual","secondaryHost":"backup.test","secondaryPort":5070`, false, true, false},
		{"complete inline credentials", `"dn":"100","pbxHost":"pbx.test","registerAuth":true,"authId":"alice","authPassword":"secret"`, true, false, false},
		{"partial auth id", `"dn":"100","pbxHost":"pbx.test","registerAuth":true,"authId":"alice"`, false, false, true},
		{"partial password", `"dn":"100","pbxHost":"pbx.test","registerAuth":true,"authPassword":"secret"`, false, false, true},
		{"register auth type", `"dn":"100","pbxHost":"pbx.test","registerAuth":"true"`, false, false, true},
		{"auth id type", `"dn":"100","pbxHost":"pbx.test","registerAuth":true,"authId":7,"authPassword":"secret"`, false, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			flow := fmt.Sprintf(`{"nodes":[{"id":"p","type":"phone","data":{%s}}]}`, tc.data)
			graph, err := ParseScenario(flow)
			if tc.wantErr {
				if err == nil {
					t.Fatal("expected malformed registration auth to be rejected")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			config := graph.Instances["p"].Config
			if config.RegisterAuth != tc.registerAuth || config.RequiresRegisterProfile != tc.required {
				t.Fatalf("got registerAuth=%v requiresProfile=%v, want registerAuth=%v requiresProfile=%v", config.RegisterAuth, config.RequiresRegisterProfile, tc.registerAuth, tc.required)
			}
		})
	}
}

func TestAcceptReferAllowsUnresolvedRegisterProfile(t *testing.T) {
	graph, err := ParseScenario(`{"nodes":[{"id":"p","type":"phone","data":{"dn":"100","pbxHost":"pbx.test","registerAuth":true}},{"id":"accept","type":"command","data":{"sipInstanceId":"p","command":"AcceptRefer","number":"200","timeout":100}}]}`)
	if err != nil {
		t.Fatal(err)
	}
	if graph.Instances["p"].Config.RegisterAuth {
		t.Fatal("unresolved profile credentials must not be treated as inline credentials")
	}
}

func TestPhoneControlsRespectCommandTimers(t *testing.T) {
	const flow = `{"nodes":[{"id":"p","type":"phone","data":{"dn":"100","pbxHost":"pbx.test"}},{"id":"d","type":"command","data":{"command":"MakeCall","number":"200","sessionExpires":600,"sessionRefreshMethod":"UPDATE"}}],"edges":[{"source":"p","target":"d"}]}`
	for _, tc := range []struct {
		fields, method           string
		enabled                  bool
		interval, limit, refresh int
	}{
		{"", "NONE", false, 60, 3, 1800},
		{`,"monitorEnabled":true,"monitorIntervalSeconds":1,"monitorFailureLimit":100,"sessionRefreshMethod":"OPTIONS","sessionRefreshIntervalSeconds":90`, "OPTIONS", true, 1, 100, 90},
		{`,"monitorIntervalSeconds":86400,"monitorFailureLimit":1,"sessionRefreshMethod":"INVITE","sessionRefreshIntervalSeconds":86400`, "INVITE", false, 86400, 1, 86400},
		{`,"sessionRefreshMethod":"UPDATE"`, "UPDATE", false, 60, 3, 1800},
	} {
		t.Run(tc.method, func(t *testing.T) {
			g, err := ParseScenario(strings.Replace(flow, `"pbx.test"`, `"pbx.test"`+tc.fields, 1))
			if err != nil {
				t.Fatal(err)
			}
			c := g.Instances["p"].Config
			if c.MonitorEnabled != tc.enabled || c.MonitorIntervalSeconds != tc.interval || c.MonitorFailureLimit != tc.limit ||
				c.SessionRefreshMethod != tc.method || c.SessionRefreshIntervalSeconds != tc.refresh {
				t.Fatalf("unexpected compiled phone controls: %+v", c)
			}
			if data := g.Nodes["d"].Data; data["sessionExpires"] != float64(600) || data["sessionRefreshMethod"] != "UPDATE" {
				t.Fatal("phone controls changed a command's explicit session timer")
			}
		})
	}
}

func TestIncomingSessionTimerIsNotAPhoneControl(t *testing.T) {
	const flow = `{"nodes":[{"id":"t","type":"trunk","data":{"register":false}},{"id":"e","type":"event","data":{"event":"Incoming","sessionMinSE":120,"sessionRefreshMethod":"re-INVITE"}}],"edges":[{"source":"t","target":"e"}]}`
	g, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	if data := g.Nodes["e"].Data; data["sessionRefreshMethod"] != "re-INVITE" || data["sessionMinSE"] != float64(120) {
		t.Fatal("incoming session timer was replaced by a registered phone setting")
	}
}

func TestPhoneControlsRequireRegisteredPhone(t *testing.T) {
	for _, source := range []string{
		`"type":"phone","data":{"dn":"100","register":false,"monitorEnabled":true}`,
		`"type":"phone","data":{"dn":"100","register":"true","monitorFailureLimit":2}`,
		`"type":"trunk","data":{"monitorIntervalSeconds":15}`,
		`"type":"phonePool","data":{"startDn":"100","endDn":"101","cps":1,"maxCall":1,"concurrencyCall":1,"sessionRefreshIntervalSeconds":900}`,
	} {
		flow := `{"nodes":[{"id":"p",` + source + `}],"edges":[]}`
		if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), "registered phone") {
			t.Errorf("expected registered phone error for %s, got %v", source, err)
		}
	}
}

func TestPhoneControlsRejectMalformedValues(t *testing.T) {
	const flow = `{"nodes":[{"id":"p","type":"phone","data":{"dn":"100","pbxHost":"pbx.test",FIELD}},{"id":"d","type":"command","data":{"command":"MakeCall","number":"200"}}],"edges":[{"source":"p","target":"d"}]}`
	for field, values := range map[string][]string{
		"monitorEnabled":                {`null`, `"true"`, `1`},
		"monitorIntervalSeconds":        {`"1"`, `0`, `1.5`, `86401`},
		"monitorFailureLimit":           {`null`, `0`, `false`, `3.5`, `101`},
		"sessionRefreshMethod":          {`null`, `true`, `""`, `"re-INVITE"`, `"private"`},
		"sessionRefreshIntervalSeconds": {`"90"`, `0`, `89`, `90.5`, `86401`},
	} {
		for _, value := range values {
			_, err := ParseScenario(strings.Replace(flow, "FIELD", `"`+field+`":`+value, 1))
			if err == nil || !strings.Contains(err.Error(), field) || strings.Contains(err.Error(), "private") {
				t.Errorf("expected safe %s error for %s, got %v", field, value, err)
			}
		}
	}
}

func TestRedundantRegistrationRejectsWANUpdate(t *testing.T) {
	flow := strings.NewReplacer(`"dual"`, `"dual","natSipIp":"192.0.2.1"`, `"MakeCall"`, `"UpdateWANIP","wanIp":"192.0.2.2"`).Replace(registeredFlow)
	if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), "UpdateWANIP") {
		t.Fatalf("WAN change on shared registration accepted: %v", err)
	}
}
