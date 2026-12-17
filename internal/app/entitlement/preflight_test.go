package entitlement

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPreflightRunNeverVerifiesTrialOnline(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Error("preflight contacted the license server")
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer server.Close()
	trialBuild(t, server.URL)
	for _, tc := range []struct{ token, want string }{
		{"", "license"}, {"malformed", "license"}, {trialTestToken, "unverified"},
	} {
		t.Setenv("TELEFLOW_TRIAL_TOKEN", tc.token)
		if got := PreflightRun(); got != tc.want {
			t.Errorf("preflight access = %q, want %q", got, tc.want)
		}
	}
}
