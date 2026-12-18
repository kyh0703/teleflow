package trial_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"

	httptrial "teleflow/internal/adapters/http/trial"
	sqlitetrial "teleflow/internal/adapters/sqlite/trial"
	trialapp "teleflow/internal/app/trial"
)

const trialPath = "/api/v1/trials"

type trialFixture struct {
	http.Handler
	db   *sql.DB
	now  time.Time
	mail string
	code string
	err  error
}

func openTrials(t *testing.T, path string) *trialFixture {
	t.Helper()
	db, err := sql.Open(sqliteshim.ShimName, path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	f := &trialFixture{db: db, now: time.Date(2026, 3, 6, 16, 0, 0, 125000000, time.FixedZone("UTC+9", 9*3600))}
	repo, err := sqlitetrial.New(db)
	if err != nil {
		t.Fatal(err)
	}
	service := trialapp.New(repo, mailerFunc(func(_ context.Context, email, code string) error {
		f.mail, f.code = email, code
		return f.err
	}), func() time.Time { return f.now })
	f.Handler = httptrial.New(service)
	return f
}

type mailerFunc func(context.Context, string, string) error

func (f mailerFunc) Send(ctx context.Context, recipient, code string) error {
	return f(ctx, recipient, code)
}

type trialResult struct {
	Status    string `json:"status"`
	Token     string `json:"token"`
	ExpiresAt string `json:"expiresAt"`
}

func trialPOST(path, body string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, trialPath+path, strings.NewReader(body))
	if body != "" {
		r.Header.Set("Content-Type", "application/json; charset=utf-8")
	}
	return r
}

func (f *trialFixture) call(t *testing.T, r *http.Request, want int, status string) trialResult {
	t.Helper()
	w := httptest.NewRecorder()
	f.ServeHTTP(w, r)
	if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%s: got %d (%s), want %d and no-store", r.URL.Path, w.Code, w.Header().Get("Cache-Control"), want)
	}
	var result trialResult
	dec := json.NewDecoder(w.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&result); err != nil || result.Status != status {
		t.Fatalf("got status %q, err %v; want %q", result.Status, err, status)
	}
	if (want != 200 || r.URL.Path != trialPath+"/activate") && result.Token != "" {
		t.Fatal("token returned outside successful activation")
	}
	if want != 200 && want != 410 && result.ExpiresAt != "" {
		t.Fatal("expiration exposed without valid credential")
	}
	return result
}

func checkTrialSecret(t *testing.T, secret string) {
	t.Helper()
	data, err := base64.RawURLEncoding.Strict().DecodeString(secret)
	if err != nil || len(data) != 32 || len(secret) != 43 {
		t.Fatal("credential is not 32 bytes in unpadded base64url")
	}
}

func (f *trialFixture) requestCode(t *testing.T, email string) string {
	t.Helper()
	f.code = ""
	f.call(t, trialPOST("", fmt.Sprintf(`{"email":%q}`, email)), 202, "sent")
	checkTrialSecret(t, f.code)
	return f.code
}

func activationRequest(code string) *http.Request {
	return trialPOST("/activate", fmt.Sprintf(`{"code":%q}`, code))
}

func verificationRequest(token string) *http.Request {
	r := trialPOST("/verify", "")
	r.Header.Set("Authorization", "Bearer "+token)
	return r
}

func TestTrialSevenDaysFromActivationAcrossReissueAndRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "trials.db")
	f := openTrials(t, path)
	code := f.requestCode(t, " Alice+QA@Example.COM ")
	if f.mail != "alice+qa@example.com" {
		t.Fatal("recipient not normalized")
	}
	other := f.requestCode(t, "alice+qa@example.com")
	f.now = f.now.Add(29 * time.Minute)
	first := f.call(t, activationRequest(code), 200, "trial")
	checkTrialSecret(t, first.Token)
	const expires = "2026-03-13T07:29:00.125Z"
	if first.ExpiresAt != expires || first.Token == code {
		t.Fatalf("incorrect expiry (%q) or reused code as bearer", first.ExpiresAt)
	}
	f.call(t, activationRequest(code), 401, "invalid")
	f.call(t, activationRequest(first.Token), 401, "invalid")
	f.call(t, verificationRequest(other), 401, "invalid")
	if err := f.db.Close(); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{f.mail, code, other, first.Token} {
		if bytes.Contains(raw, []byte(value)) {
			t.Fatal("plaintext recipient or credential in trial database")
		}
	}
	f = openTrials(t, path)
	f.now = f.now.Add(30*time.Minute - time.Nanosecond)
	second := f.call(t, activationRequest(other), 200, "trial")
	if second.Token == first.Token || second.ExpiresAt != expires {
		t.Fatal("second code did not retain original window with distinct token")
	}
	f.now = time.Date(2026, 3, 13, 7, 29, 0, 124999999, time.UTC)
	third := f.call(t, activationRequest(f.requestCode(t, "ALICE+qa@EXAMPLE.COM")), 200, "trial")
	if third.ExpiresAt != expires {
		t.Fatal("reissued code extended trial")
	}
	unrelated := f.call(t, activationRequest(f.requestCode(t, "another@example.com")), 200, "trial")
	for _, token := range []string{first.Token, second.Token, third.Token} {
		if f.call(t, verificationRequest(token), 200, "trial").ExpiresAt != expires {
			t.Fatal("token lost original window")
		}
	}
	f.now = f.now.Add(time.Nanosecond)
	for _, token := range []string{first.Token, second.Token, third.Token} {
		if f.call(t, verificationRequest(token), 410, "expired").ExpiresAt != expires {
			t.Fatal("wrong expiration for expired token")
		}
	}
	f.call(t, verificationRequest(unrelated.Token), 200, "trial")
	reissued := f.requestCode(t, "alice+qa@example.com")
	if f.call(t, activationRequest(reissued), 410, "expired").ExpiresAt != expires {
		t.Fatal("expired mailbox gained a fresh window")
	}
	f.call(t, activationRequest(reissued), 401, "invalid")
}

func TestTrialFailedDeliveryDoesNotIssueOrRevokeCodes(t *testing.T) {
	f := openTrials(t, ":memory:")
	first := f.requestCode(t, "a@example.com")
	f.err = errors.New("SMTP failure for a@example.com")
	f.call(t, trialPOST("", `{"email":"a@example.com"}`), 503, "unavailable")
	checkTrialSecret(t, f.code)
	f.call(t, activationRequest(f.code), 401, "invalid")
	f.call(t, activationRequest(first), 200, "trial")
	f.err = nil
	last := f.requestCode(t, "a@example.com")
	f.now = f.now.Add(30 * time.Minute)
	f.call(t, activationRequest(last), 401, "invalid")
}

func TestTrialDeliveryPublishesOnlyAfterAcceptance(t *testing.T) {
	f := openTrials(t, ":memory:")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	repo, err := sqlitetrial.New(f.db)
	if err != nil {
		t.Fatal(err)
	}
	service := trialapp.New(repo, mailerFunc(func(sendCtx context.Context, _ string, code string) error {
		f.code = code
		probe, stop := context.WithTimeout(t.Context(), time.Second)
		defer stop()
		f.call(t, activationRequest(code).WithContext(probe), 401, "invalid")
		cancel()
		if !errors.Is(sendCtx.Err(), context.Canceled) {
			t.Fatal("SMTP delivery detached from request cancellation")
		}
		return nil
	}), func() time.Time { return f.now })
	f.Handler = httptrial.New(service)
	f.call(t, trialPOST("", `{"email":"a@example.com"}`).WithContext(ctx), 202, "sent")
	f.call(t, activationRequest(f.code), 200, "trial")
}

func TestTrialTokenWriteFailureRollsBackRedemption(t *testing.T) {
	f := openTrials(t, ":memory:")
	code := f.requestCode(t, "a@example.com")
	if _, err := f.db.Exec(`CREATE TEMP TRIGGER fail_token BEFORE INSERT ON trial_tokens BEGIN SELECT RAISE(ABORT, 'token unavailable'); END`); err != nil {
		t.Fatal(err)
	}
	f.call(t, activationRequest(code), 503, "unavailable")
	if _, err := f.db.Exec(`DROP TRIGGER fail_token`); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(time.Minute)
	if f.call(t, activationRequest(code), 200, "trial").ExpiresAt != "2026-03-13T07:01:00.125Z" {
		t.Fatal("failed activation started the trial")
	}
}

func TestTrialConcurrentRedemption(t *testing.T) {
	f := openTrials(t, ":memory:")
	code := f.requestCode(t, "a@example.com")
	var group sync.WaitGroup
	var results [12]*httptest.ResponseRecorder
	for i := range results {
		group.Go(func() {
			results[i] = httptest.NewRecorder()
			f.ServeHTTP(results[i], activationRequest(code))
		})
	}
	group.Wait()
	winners := 0
	for _, result := range results {
		switch result.Code {
		case 200:
			winners++
		case 401:
		default:
			t.Fatalf("unexpected activation status %d", result.Code)
		}
	}
	if winners != 1 {
		t.Fatalf("got %d successful activations, want one", winners)
	}
}

func TestTrialRejectsUnsafeRecipients(t *testing.T) {
	f := openTrials(t, ":memory:")
	for _, email := range []string{"", "x@", "x@y", "x@a..org", "x@-a.org", "x@a-.org", "x@y.z.", "x@[127.0.0.1]", "x..y@a.org", "A <x@a.org>", "x@a.org, y@a.org", "x@a.org\r\nBcc: y@a.org", "x@a.org\n", strings.Repeat("a", 65) + "@a.org"} {
		body, err := json.Marshal(map[string]string{"email": email})
		if err != nil {
			t.Fatal(err)
		}
		f.call(t, trialPOST("", string(body)), 400, "invalid")
	}
	if f.code != "" {
		t.Fatal("sent to invalid recipient")
	}
}

func TestTrialRejectsAmbiguousRequests(t *testing.T) {
	f := openTrials(t, ":memory:")
	const valid = `{"email":"x@example.com"}`
	for _, body := range []string{`null`, `{}`, `{"email":null}`, `{"EMAIL":"x@example.com"}`, `{"email":"x@example.com","admin":true}`, `{"email":"x@example.com","email":"y@example.com"}`, valid + `{}`, valid + `!`} {
		f.call(t, trialPOST("", body), 400, "invalid")
	}
	badType := trialPOST("", valid)
	badType.Header.Set("Content-Type", "text/plain")
	f.call(t, badType, 415, "invalid")
	oversized := trialPOST("", valid+strings.Repeat(" ", 8192))
	oversized.ContentLength = -1
	f.call(t, oversized, 413, "invalid")
	for _, path := range []string{"", "/activate", "/verify"} {
		r := trialPOST(path, valid)
		r.Method = http.MethodGet
		f.call(t, r, 405, "invalid")
	}
	f.call(t, trialPOST("/admin", valid), 404, "invalid")
	if f.code != "" {
		t.Fatal("malformed request reached email delivery")
	}
	code := f.requestCode(t, "x@example.com")
	f.call(t, trialPOST("/activate", fmt.Sprintf(`{"code":%q,"email":"x@example.com"}`, code)), 400, "invalid")
	f.call(t, activationRequest("bad"), 401, "invalid")
	token := f.call(t, activationRequest(code), 200, "trial").Token
	body := trialPOST("/verify", `{}`)
	body.Header.Set("Authorization", "Bearer "+token)
	f.call(t, body, 400, "invalid")
	duplicate := verificationRequest(token)
	duplicate.Header.Add("Authorization", "Bearer "+token)
	f.call(t, duplicate, 401, "invalid")
	for _, header := range []string{"", token, "Basic " + token, "Bearer " + token + " extra", "Bearer " + strings.Repeat("A", 43)} {
		r := trialPOST("/verify", "")
		r.Header.Set("Authorization", header)
		f.call(t, r, 401, "invalid")
	}
}

func TestTrialPeerQuotaIgnoresForwardingHeaders(t *testing.T) {
	f := openTrials(t, ":memory:")
	for i := range 11 {
		r := trialPOST("", fmt.Sprintf(`{"email":"person%d@example.com"}`, i))
		r.RemoteAddr = fmt.Sprintf("192.0.2.1:%d", 3000+i)
		r.Header.Set("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", i+1))
		r.Header.Set("X-Real-IP", fmt.Sprintf("203.0.113.%d", i+1))
		if i == 10 {
			f.call(t, r, 429, "limited")
			break
		}
		f.call(t, r, 202, "sent")
	}
	r := trialPOST("", `{"email":"another@example.com"}`)
	r.RemoteAddr = "192.0.2.2:3000"
	f.call(t, r, 202, "sent")
}

func TestTrialThrottlesMailAcrossAddressesAndRestarts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "trials.db")
	f := openTrials(t, path)
	for range 3 {
		f.requestCode(t, "a@example.com")
	}
	if err := f.db.Close(); err != nil {
		t.Fatal(err)
	}
	f = openTrials(t, path)
	f.call(t, trialPOST("", `{"email":" A@EXAMPLE.COM "}`), 429, "limited")
	if f.code != "" {
		t.Fatal("mailbox quota bypassed on restart")
	}
	for i := range 100 {
		r := trialPOST("", fmt.Sprintf(`{"email":"person%d@example.com"}`, i))
		r.RemoteAddr = fmt.Sprintf("192.0.2.%d:5678", i+1)
		r.Header.Set("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", i+1))
		w := httptest.NewRecorder()
		f.code = ""
		f.ServeHTTP(w, r)
		if w.Code == 429 {
			if f.code != "" || i == 0 {
				t.Fatal("global quota affected wrong deliveries")
			}
			f.now = f.now.Add(time.Hour)
			f.requestCode(t, "a@example.com")
			return
		}
		if w.Code != 202 {
			t.Fatalf("unexpected send status %d", w.Code)
		}
	}
	t.Fatal("global delivery volume not bounded")
}
