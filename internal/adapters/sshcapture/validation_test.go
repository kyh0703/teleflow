package sshcapture

import (
	"strings"
	"testing"

	"teleflow/internal/app/livecapture"
)

func captureConfig() livecapture.Config {
	return livecapture.Config{
		Host: "pbx-lab.example.invalid", Port: 2243, User: "capture", Interface: "lo",
		Address: "192.0.2.10", SIPPort: 5082, RTPStart: 12000, RTPEnd: 12099, Duration: 17,
	}
}

func TestCaptureValidationRejectsUnsafeOptions(t *testing.T) {
	for _, tc := range []struct {
		name string
		set  func(*livecapture.Config)
	}{
		{"host option", func(c *livecapture.Config) { c.Host = "-Fconfig" }},
		{"host user", func(c *livecapture.Config) { c.Host = "user@host" }},
		{"malformed IPv4", func(c *livecapture.Config) { c.Host = "192.0.2.999" }},
		{"malformed DNS", func(c *livecapture.Config) { c.Host = "pbx..test" }},
		{"long DNS label", func(c *livecapture.Config) { c.Host = strings.Repeat("x", 64) + ".test" }},
		{"zoned SSH host", func(c *livecapture.Config) { c.Host = "fe80::1%eth0" }},
		{"SSH port", func(c *livecapture.Config) { c.Port = 65536 }},
		{"user option", func(c *livecapture.Config) { c.User = "-v" }},
		{"no user", func(c *livecapture.Config) { c.User = "" }},
		{"user command", func(c *livecapture.Config) { c.User = "test;exit" }},
		{"interface command", func(c *livecapture.Config) { c.Interface = "lo;exit" }},
		{"interface index", func(c *livecapture.Config) { c.Interface = "1" }},
		{"interface stdin", func(c *livecapture.Config) { c.Interface = "-" }},
		{"capture file", func(c *livecapture.Config) { c.Interface = "/tmp/capture" }},
		{"empty scope", func(c *livecapture.Config) { c.Address = "" }},
		{"zoned address", func(c *livecapture.Config) { c.Address = "fe80::1%lo" }},
		{"network scope", func(c *livecapture.Config) { c.Address = "192.0.2.0/24" }},
		{"filter injection", func(c *livecapture.Config) { c.Address = "192.0.2.1 or tcp" }},
		{"SIP port", func(c *livecapture.Config) { c.SIPPort = 0 }},
		{"SIP overlap", func(c *livecapture.Config) { c.SIPPort = c.RTPStart }},
		{"SIP overlap end", func(c *livecapture.Config) { c.SIPPort = c.RTPEnd }},
		{"RTP port", func(c *livecapture.Config) { c.RTPStart = -1 }},
		{"RTP range end", func(c *livecapture.Config) { c.RTPEnd = 65536 }},
		{"reversed RTP range", func(c *livecapture.Config) { c.RTPEnd = c.RTPStart - 1 }},
		{"short duration", func(c *livecapture.Config) { c.Duration = 9 }},
		{"long duration", func(c *livecapture.Config) { c.Duration = 601 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := captureConfig()
			tc.set(&cfg)
			if err := (Source{}).Validate(cfg); err == nil {
				t.Fatal("accepted unsafe capture configuration")
			}
		})
	}
}
