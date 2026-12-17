package entitlement

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const trialSecretLength = 43

var trialClient = &http.Client{
	Timeout: 5 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func trialOrigin(raw string) string {
	if raw == "" || strings.ContainsAny(raw, "?#") {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") || u.RawPath != "" || u.Path != "" && u.Path != "/" {
		return ""
	}
	if port := u.Port(); port != "" {
		if n, err := strconv.ParseUint(port, 10, 16); err != nil || n == 0 {
			return ""
		}
	}
	if u.Scheme != "https" {
		ip, err := netip.ParseAddr(u.Hostname())
		if u.Scheme != "http" || err != nil || !ip.IsLoopback() || ip.Zone() != "" {
			return ""
		}
	}
	return strings.TrimSuffix(raw, "/")
}

func ActivateTrial(ctx context.Context, code string) (Status, error) {
	status := localStatus()
	if status.State == "pro" {
		return status, nil
	}
	if status.PortalURL == "" {
		return Status{State: "unavailable"}, nil
	}
	status, token := requestTrial(ctx, status.PortalURL, strings.TrimSpace(code), true)
	if status.State != "trial" {
		return status, nil
	}
	if err := writeCredential("trial.token", []byte(token)); err != nil {
		return Status{State: "unavailable", PortalURL: status.PortalURL}, err
	}
	return status, nil
}

func validTrialSecret(secret string) bool {
	if len(secret) != trialSecretLength {
		return false
	}
	var raw [32]byte
	n, err := base64.RawURLEncoding.Strict().Decode(raw[:], []byte(secret))
	return err == nil && n == len(raw)
}

func requestTrial(ctx context.Context, origin, secret string, activate bool) (Status, string) {
	if !validTrialSecret(secret) {
		return Status{State: "invalid", PortalURL: origin}, ""
	}
	path := "/api/v1/trials/verify"
	var body io.Reader
	if activate {
		path = "/api/v1/trials/activate"
		body = strings.NewReader(`{"code":"` + secret + `"}`)
	}
	unavailable := Status{State: "unavailable", PortalURL: origin}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, origin+path, body)
	if err != nil {
		return unavailable, ""
	}
	if activate {
		req.Header.Set("Content-Type", "application/json")
	} else {
		req.Header.Set("Authorization", "Bearer "+secret)
	}
	resp, err := trialClient.Do(req)
	if err != nil {
		return unavailable, ""
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusUnauthorized:
		return Status{State: "invalid", PortalURL: origin}, ""
	case http.StatusOK, http.StatusGone:
	default:
		return unavailable, ""
	}
	const limit = 4096
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(raw) > limit {
		return unavailable, ""
	}
	var reply struct {
		Status    string `json:"status"`
		Token     string `json:"token"`
		ExpiresAt string `json:"expiresAt"`
	}
	if json.Unmarshal(raw, &reply) != nil {
		return unavailable, ""
	}
	expires, err := time.Parse(time.RFC3339, reply.ExpiresAt)
	if err != nil || !strings.HasSuffix(reply.ExpiresAt, "Z") {
		return unavailable, ""
	}
	status := Status{State: "expired", PortalURL: origin, ExpiresAt: reply.ExpiresAt}
	if resp.StatusCode == http.StatusGone && reply.Status == "expired" {
		return status, ""
	}
	if resp.StatusCode != http.StatusOK || reply.Status != "trial" {
		return unavailable, ""
	}
	if activate && !validTrialSecret(reply.Token) || !activate && reply.Token != "" {
		return unavailable, ""
	}
	if !time.Now().Before(expires) {
		return status, ""
	}
	status.State = "trial"
	return status, reply.Token
}
