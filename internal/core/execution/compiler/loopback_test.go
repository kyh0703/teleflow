package compiler

import (
	"strings"
	"testing"
)

func TestLoopbackPeerRejectsBrokenImportedRelationships(t *testing.T) {
	const source = `{"id":"caller","type":"trunk","data":{"pbxHost":"127.0.0.1",`
	const peer = `{"id":"receiver","type":"trunk","data":{"pbxHost":"127.0.0.1"`
	for _, tc := range []struct{ name, nodes, detail string }{
		{"missing peer", source + `"loopbackPeerId":"removed"}}`, "removed"},
		{"self", source + `"loopbackPeerId":"caller"}}`, "caller"},
		{"not a string", source + `"loopbackPeerId":42}}`, "string"},
		{"external source", `{"id":"caller","type":"trunk","data":{"pbxHost":"pbx.example","loopbackPeerId":"receiver"}},` + peer + `}}`, "caller"},
		{"missing peer host", source + `"loopbackPeerId":"receiver"}},{"id":"receiver","type":"trunk","data":{}}`, "receiver"},
		{"non UDP peer", source + `"loopbackPeerId":"receiver"}},` + peer + `,"pbxTransport":"TCP"}}`, "receiver"},
		{"registering peer", source + `"loopbackPeerId":"receiver"}},{"id":"receiver","type":"sipInstance","data":{"dn":"200","pbxHost":"127.0.0.1"}}`, "REGISTER"},
		{"nonloopback peer listener", source + `"loopbackPeerId":"receiver"}},` + peer + `,"useCustomLocalEndpoint":true,"localIp":"0.0.0.0","localPort":15061}}`, "localIp"},
		{"advertised NAT address", source + `"loopbackPeerId":"receiver"}},` + peer + `,"natSipIp":"203.0.113.8"}}`, "NAT"},
		{"legacy URI bypass", source + `"loopbackPeerId":"receiver"}},` + peer + `}},{"id":"call","type":"command","data":{"sipInstanceId":"caller","command":"MakeCall","targetUri":"sip:200@example.test"}}`, "number"},
		{"legacy REFER bypass", source + `"loopbackPeerId":"receiver"}},` + peer + `}},{"id":"refer","type":"command","data":{"sipInstanceId":"caller","command":"BlindTransfer","targetUser":"200","targetHost":"example.test"}}`, "number"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseScenario(`{"nodes":[` + tc.nodes + `]}`)
			if err == nil || !strings.Contains(err.Error(), "loopbackPeerId") || !strings.Contains(err.Error(), tc.detail) {
				t.Fatalf("expected loopbackPeerId error mentioning %q, got %v", tc.detail, err)
			}
		})
	}
}
