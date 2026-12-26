package compiler

import (
	"strings"
	"testing"
)

func TestPoolRegistrationRejectsInvalidSettings(t *testing.T) {
	const row = `{"dn":"0007","authId":"private-id","password":"private-pass"}`
	for _, tc := range []struct{ name, settings string }{
		{"disabled registration", `"register":false,"registerCps":5`},
		{"malformed registration", `"register":"false","registerCps":5`},
		{"malformed auth", `"registerAuth":"false","authPassword":"private-pass"`},
		{"invalid rate type", `"registerCps":"10"`},
		{"fractional rate", `"registerCps":1.5`},
		{"zero rate", `"registerCps":0`},
		{"excessive rate", `"registerCps":1001`},
		{"blank shared password", `"registerAuth":true,"authPassword":""`},
		{"whitespace shared password", `"registerAuth":true,"authPassword":"  "`},
		{"non-string shared password", `"registerAuth":true,"authPassword":7`},
		{"null shared password", `"registerAuth":true,"authPassword":null`},
		{"shared password controls", `"registerAuth":true,"authPassword":"private-pass\r\n"`},
		{"disabled authentication", `"registerAuth":false,"dnAccounts":[` + row + `]`},
		{"null accounts", `"registerAuth":true,"dnAccounts":null`},
		{"empty accounts", `"registerAuth":true,"dnAccounts":[]`},
		{"missing DN", `"registerAuth":true,"dnAccounts":[` + row + `]`},
		{"duplicate DN", `"registerAuth":true,"dnAccounts":[` + row + `,` + row + `]`},
		{"unpadded DN", `"registerAuth":true,"dnAccounts":[` + row + `,{"dn":"8","authId":"bob","password":"pass"}]`},
		{"outside range", `"registerAuth":true,"dnAccounts":[` + row + `,{"dn":"0009","authId":"bob","password":"pass"}]`},
		{"control character", `"registerAuth":true,"dnAccounts":[` + row + `,{"dn":"0008","authId":"bob\r\nX-Header: injected","password":"pass"}]`},
		{"quoted username", `"registerAuth":true,"dnAccounts":[` + row + `,{"dn":"0008","authId":"bob\"","password":"pass"}]`},
		{"missing username", `"registerAuth":true,"dnAccounts":[` + row + `,{"dn":"0008","password":"pass"}]`},
		{"non-string password", `"registerAuth":true,"dnAccounts":[` + row + `,{"dn":"0008","authId":"bob","password":123}]`},
		{"control in password", `"registerAuth":true,"dnAccounts":[` + row + `,{"dn":"0008","authId":"bob","password":"private-pass\u0000"}]`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			flow := `{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"0007","endDn":"0008","cps":1,"maxCall":2,"concurrencyCall":1,` + tc.settings + `}}],"edges":[]}`
			_, err := ParseScenario(flow)
			if err == nil || strings.Contains(err.Error(), "private-") || strings.Contains(err.Error(), "injected") {
				t.Fatal("invalid pool settings must be rejected without echoing credentials")
			}
		})
	}
}

func TestRegisterOverlayPoolWithoutInlineCredentialsRequiresProfile(t *testing.T) {
	const pool = `{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"0007","endDn":"0008","cps":1,"maxCall":2,"concurrencyCall":1,%s}}],"edges":[]}`
	for _, tc := range []struct {
		name, settings string
		auth, required bool
		password       string
		accounts       int
	}{
		{"profile", `"registerAuth":true`, false, true, "", 0},
		{"profile with rate", `"register":true,"registerAuth":true,"registerCps":5`, false, true, "", 0},
		{"profile with stray auth id", `"registerAuth":true,"authId":"stray"`, false, true, "", 0},
		{"shared inline", `"registerAuth":true,"authPassword":"shared-pass"`, true, false, "shared-pass", 0},
		{"shared inline with stray auth id", `"registerAuth":true,"authId":"stray","authPassword":"shared-pass"`, true, false, "shared-pass", 0},
		{"per DN inline", `"registerAuth":true,"dnAccounts":[{"dn":"0007","authId":"alice","password":"a"},{"dn":"0008","authId":"bob","password":"b"}]`, true, false, "", 2},
		{"no authentication", `"registerAuth":false`, false, false, "", 0},
		{"unregistered", `"register":false`, false, false, "", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			graph, err := ParseScenario(strings.Replace(pool, "%s", tc.settings, 1))
			if err != nil {
				t.Fatal(err)
			}
			config := graph.Instances["pool"].Config
			if config.RegisterAuth != tc.auth || config.RequiresRegisterProfile != tc.required || config.AuthPassword != tc.password || len(config.DNAccounts) != tc.accounts {
				t.Fatalf("registerAuth=%v requiresProfile=%v accounts=%d, want %v %v %d", config.RegisterAuth, config.RequiresRegisterProfile, len(config.DNAccounts), tc.auth, tc.required, tc.accounts)
			}
			if config.AuthID != "" {
				t.Fatalf("pool kept a shared auth ID %q", config.AuthID)
			}
		})
	}
}

func TestRegisterOverlayTrunkPoolNeverRequiresProfile(t *testing.T) {
	graph, err := ParseScenario(`{"nodes":[{"id":"pool","type":"trunkPool","data":{"startAni":"0007","endAni":"0008","cps":1,"maxCall":2,"concurrencyCall":1,"pbxHost":"pbx.test","registerAuth":true}}],"edges":[]}`)
	if err != nil {
		t.Fatal(err)
	}
	if config := graph.Instances["pool"].Config; config.RequiresRegisterProfile || config.Register {
		t.Fatalf("trunk pool became a REGISTER target: %+v", config)
	}
}

func TestRegisterOverlayFailureLimitIsReadFromRegisteredPools(t *testing.T) {
	const pool = `{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"0007","endDn":"0008","cps":1,"maxCall":2,"concurrencyCall":1%s}}],"edges":[]}`
	for _, tc := range []struct {
		settings string
		want     int
	}{
		{``, 0},
		{`,"registerFailureLimit":1`, 1},
		{`,"registerFailureLimit":3`, 3},
		{`,"register":true,"registerFailureLimit":1000`, 1000},
	} {
		graph, err := ParseScenario(strings.Replace(pool, "%s", tc.settings, 1))
		if err != nil {
			t.Fatalf("%s: %v", tc.settings, err)
		}
		if got := graph.Instances["pool"].Config.RegisterFailureLimit; got != tc.want {
			t.Fatalf("%s: failure limit = %d, want %d", tc.settings, got, tc.want)
		}
	}
}

func TestRegisterOverlayFailureLimitRejectsInvalidValuesAndNodes(t *testing.T) {
	const pool = `"startDn":"0007","endDn":"0008","cps":1,"maxCall":2,"concurrencyCall":1`
	for _, tc := range []struct{ name, nodeType, data, want string }{
		{"zero", "phonePool", pool + `,"registerFailureLimit":0`, "registerFailureLimit must be an integer between 1 and 1000"},
		{"above range", "phonePool", pool + `,"registerFailureLimit":1001`, "registerFailureLimit must be an integer between 1 and 1000"},
		{"negative", "phonePool", pool + `,"registerFailureLimit":-1`, "registerFailureLimit must be an integer between 1 and 1000"},
		{"string", "phonePool", pool + `,"registerFailureLimit":"3"`, "registerFailureLimit must be an integer between 1 and 1000"},
		{"fraction", "phonePool", pool + `,"registerFailureLimit":2.5`, "registerFailureLimit must be an integer between 1 and 1000"},
		{"null", "phonePool", pool + `,"registerFailureLimit":null`, "registerFailureLimit must be an integer between 1 and 1000"},
		{"unregistered pool", "phonePool", pool + `,"register":false,"registerFailureLimit":3`, "registerFailureLimit requires a registered phonePool"},
		{"malformed registration", "phonePool", pool + `,"register":"true","registerFailureLimit":3`, ""},
		{"trunk pool", "trunkPool", `"pbxHost":"pbx.test","cps":1,"maxCall":2,"concurrencyCall":1,"registerFailureLimit":3`, "registerFailureLimit requires a registered phonePool"},
		{"phone", "phone", `"dn":"100","pbxHost":"pbx.test","registerFailureLimit":3`, "registerFailureLimit requires a registered phonePool"},
		{"trunk", "trunk", `"pbxHost":"pbx.test","registerFailureLimit":3`, "registerFailureLimit requires a registered phonePool"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseScenario(`{"nodes":[{"id":"node","type":"` + tc.nodeType + `","data":{` + tc.data + `}}],"edges":[]}`)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want %q", err, tc.want)
			}
		})
	}
}
