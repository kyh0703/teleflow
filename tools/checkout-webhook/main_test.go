package main

import (
	"strings"
	"testing"
)

func TestRunSelectsCredentialsOnlyFromTheRequestedMode(t *testing.T) {
	for _, tc := range []struct {
		name, testSecret, testKey, liveSecret, liveKey, wantErr string
		live                                                  bool
	}{
		{"live mode does not use test signing secret", "whsec_test_fixture", "rk_test_fixture", "", "rk_live_fixture", "STRIPE_LIVE_WEBHOOK_SECRET", true},
		{"live mode does not use test key", "whsec_test_fixture", "rk_test_fixture", "whsec_live_fixture", "", "STRIPE_LIVE_API_KEY", true},
		{"test mode does not use live signing secret", "", "rk_test_fixture", "whsec_live_fixture", "rk_live_fixture", "STRIPE_WEBHOOK_SECRET", false},
		{"test mode does not use live key", "whsec_test_fixture", "", "whsec_live_fixture", "rk_live_fixture", "STRIPE_API_KEY", false},
		{"live credentials reach private store validation", "", "rk_test_fixture", "whsec_live_fixture", "sk_live_fixture", "receipts directory", true},
		{"test credentials reach private store validation", "whsec_test_fixture", "sk_test_fixture", "", "rk_live_fixture", "receipts directory", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("STRIPE_WEBHOOK_SECRET", tc.testSecret)
			t.Setenv("STRIPE_API_KEY", tc.testKey)
			t.Setenv("STRIPE_LIVE_WEBHOOK_SECRET", tc.liveSecret)
			t.Setenv("STRIPE_LIVE_API_KEY", tc.liveKey)
			args := []string{"--payment-link-id=plink_fixture", "--price-id=price_fixture"}
			if tc.live {
				args = append(args, "--live")
			}
			if err := run(args); err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("run() = %v; want startup error containing %q", err, tc.wantErr)
			}
		})
	}
}

func TestLoopbackAddressRejectsNonLoopbackTargets(t *testing.T) {
	for _, addr := range []string{"0.0.0.0:4242", "[::]:4242", ":4242", "192.0.2.1:4242", "example.com:4242"} {
		t.Run(addr, func(t *testing.T) {
			if _, err := loopbackAddress(addr); err == nil {
				t.Fatal("non-loopback bind accepted")
			}
		})
	}
	for _, addr := range []string{"127.0.0.1:4242", "[::1]:4242"} {
		t.Run(addr, func(t *testing.T) {
			if got, err := loopbackAddress(addr); err != nil || got != addr {
				t.Fatalf("loopback bind = %q, %v", got, err)
			}
		})
	}
}
