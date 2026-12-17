package compiler

import (
	"strings"
	"testing"
)

func TestNATProfileRejectsMalformedScenarioValues(t *testing.T) {
	for _, tc := range []struct{ fields, invalid string }{
		{`"natBindIp":"0.0.0.0"`, "natBindIp"},
		{`"natBindIp":"fe80::1%en0"`, "natBindIp"},
		{`"natSipIp":"sip.example.com"`, "natSipIp"},
		{`"natSipIp":42`, "natSipIp"},
		{`"natMediaIp":"224.0.0.1"`, "natMediaIp"},
		{`"natMediaIp":"::ffff:255.255.255.255"`, "natMediaIp"},
		{`"natSipPort":"5070"`, "natSipIp"},
		{`"natSipIp":"203.0.113.8","natSipPort":"0"`, "natSipPort"},
		{`"natSipIp":"203.0.113.8","natSipPort":65536`, "natSipPort"},
		{`"natSipIp":"203.0.113.8","natSipPort":5060.5`, "natSipPort"},
		{`"natSymmetricRtp":"true"`, "natSymmetricRtp"},
	} {
		t.Run(tc.fields, func(t *testing.T) {
			_, err := ParseScenario(`{"nodes":[{"id":"phone","type":"sipInstance","data":{"dn":"4200",` + tc.fields + `}}]}`)
			if err == nil || !strings.Contains(err.Error(), tc.invalid) {
				t.Fatalf("expected invalid %s, got %v", tc.invalid, err)
			}
		})
	}
}

func TestNATProfileKeepsLocalAndAdvertisedEndpointsIndependent(t *testing.T) {
	graph, err := ParseScenario(`{"nodes":[{"id":"phone","type":"sipInstance","data":{
		"dn":"4200","useCustomLocalEndpoint":true,"localIp":"127.0.0.1","localPort":5081,
		"natBindIp":" 192.0.2.8 ","natSipIp":" 203.0.113.5 ","natSipPort":"15081",
		"natMediaIp":"2001:0db8::5","natSymmetricRtp":true
	}}]}`)
	if err != nil {
		t.Fatal(err)
	}
	cfg := graph.Instances["phone"].Config
	if !cfg.UseCustomLocalEndpoint || cfg.LocalIP != "127.0.0.1" || cfg.LocalPort != 5081 ||
		cfg.NATBindIP != "192.0.2.8" || cfg.NATSIPIP != "203.0.113.5" || cfg.NATSIPPort != 15081 ||
		cfg.NATMediaIP != "2001:db8::5" || !cfg.NATSymmetricRTP {
		t.Fatalf("NAT profile replaced local endpoint settings or lost configured values: %+v", cfg)
	}
}
