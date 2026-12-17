package compiler

import (
	"fmt"
	"strings"
	"testing"
)

func TestReferCallRequiresConfiguredPBXAndDialStrings(t *testing.T) {
	for _, tc := range []struct {
		name, pbx, recipient, number, problem string
	}{
		{"two dial strings", "127.0.0.1", "200", "300", ""},
		{"missing PBX", "", "200", "300", "configured PBX"},
		{"missing recipient", "127.0.0.1", "", "300", "dial strings"},
		{"arbitrary host", "127.0.0.1", "200", "sip:300@elsewhere.test", "dial string"},
		{"header injection", "127.0.0.1", "200\r\nRoute: injected", "300", "dial strings"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			flow := fmt.Sprintf(`{"nodes":[{"id":"phone","type":"phone","data":{"dn":"100","pbxHost":%q}},{"id":"refer","type":"command","data":{"command":"ReferCall","referRecipient":%q,"number":%q}}],"edges":[{"id":"flow","source":"phone","target":"refer"}]}`, tc.pbx, tc.recipient, tc.number)
			g, err := ParseScenario(flow)
			if tc.problem != "" {
				if err == nil || !strings.Contains(err.Error(), tc.problem) {
					t.Fatalf("expected %q rejection, got %v", tc.problem, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if n := g.Nodes["refer"]; n.ReferRecipient != tc.recipient || n.Number != tc.number {
				t.Fatalf("compiled remote dial: recipient=%q destination=%q", n.ReferRecipient, n.Number)
			}
		})
	}
}
