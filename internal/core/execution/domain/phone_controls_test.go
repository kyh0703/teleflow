package domain

import (
	"strings"
	"testing"
)

func TestNormalizeRegistrationPhoneControls(t *testing.T) {
	for _, policy := range []string{"single", "independent"} {
		t.Run(policy, func(t *testing.T) {
			c := SipInstanceConfig{Kind: "phone", Register: true, RegistrationPolicy: policy, DN: "100", PBXHost: "a.test", MonitorEnabled: true}
			if policy == "independent" {
				c.SecondaryHost, c.SecondaryPort = "b.test", 5070
			}
			if err := c.NormalizeRegistration(); err != nil {
				t.Fatal(err)
			}
			if !c.MonitorEnabled || c.MonitorIntervalSeconds != 60 || c.MonitorFailureLimit != 3 || c.SessionRefreshMethod != "NONE" || c.SessionRefreshIntervalSeconds != 1800 {
				t.Fatal("direct registration did not initialize monitoring and refresh controls")
			}
			c.SessionRefreshIntervalSeconds = -1
			if err := c.NormalizeRegistration(); err == nil || !strings.Contains(err.Error(), "sessionRefreshIntervalSeconds") {
				t.Fatalf("invalid refresh interval accepted: %v", err)
			}
		})
	}
}
