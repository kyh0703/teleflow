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
		{"missing shared password", `"registerAuth":true`},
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
