package compiler

import (
	"fmt"
	"strings"
	"testing"
)

func TestCompileUpdateWANIP(t *testing.T) {
	for _, tc := range []struct {
		name, profile, ip, invalid string
	}{
		{"valid", `"register":true,"natSipIp":"192.0.2.10"`, " 192.0.2.11 ", ""},
		{"disabled registration", `"register":false,"natSipIp":"192.0.2.10"`, "192.0.2.11", "registered SIP"},
		{"missing advertised address", `"register":true`, "192.0.2.11", "natSipIp"},
		{"IP family change", `"register":true,"natSipIp":"192.0.2.10"`, "2001:db8::11", "address family"},
		{"hostname", `"register":true,"natSipIp":"192.0.2.10"`, "nat.example.test", "unicast IP"},
		{"missing address", `"register":true,"natSipIp":"192.0.2.10"`, "", "unicast IP"},
		{"loopback", `"register":true,"natSipIp":"192.0.2.10"`, "127.0.0.1", "unicast IP"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			flow := fmt.Sprintf(`{"nodes":[{"id":"phone","type":"sipInstance","data":{"dn":"4200","pbxHost":"192.0.2.20",%s}},{"id":"move","type":"command","data":{"command":"UpdateWANIP","wanIp":%q}}],"edges":[{"id":"flow","source":"phone","target":"move"}]}`, tc.profile, tc.ip)
			graph, err := ParseScenario(flow)
			if tc.invalid != "" {
				if err == nil || !strings.Contains(err.Error(), tc.invalid) {
					t.Fatalf("expected %q validation error, got %v", tc.invalid, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if got := graph.Nodes["move"].Data["wanIp"]; got != "192.0.2.11" {
				t.Fatalf("compiled WAN IP = %q, want 192.0.2.11", got)
			}
			if graph.Instances["phone"].Config.NATSIPIP != "192.0.2.10" {
				t.Fatal("compiling the command changed the initial address before the update executes")
			}
		})
	}
}
