package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"teleflow/internal/adapters/sip/diago"
	"teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
)

func TestAutomationRequiresTokenAndRejectsConcurrentRuns(t *testing.T) {
	started, release := make(chan automationRequest, 1), make(chan struct{})
	handler := automationHandler("testing-token", func(_ context.Context, request automationRequest) (sipcheck.Result, error) {
		started <- request
		<-release
		return sipcheck.Result{Execution: "completed", Passed: false}, nil
	})
	request := func(token, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	body := `{"scenarioId":"lab","expectResponses":["INVITE=200","CALL TX INVITE -> RX INVITE=180"],"expectCalls":["TX INVITE -> RX INVITE=200 <= 1500ms"],"gate":"asr>=99"}`
	if got := request("", "/run", body); got.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized request: %d %s", got.Code, got.Body)
	}
	if got := request("testing-token", "/run", `{"scenarioId":"lab","gate":"mos>=5"}`); got.Code != http.StatusBadRequest {
		t.Fatalf("out-of-range MOS gate accepted: %d %s", got.Code, got.Body)
	}
	response := make(chan *httptest.ResponseRecorder, 1)
	go func() { response <- request("testing-token", "/run", body) }()
	var submitted automationRequest
	select {
	case submitted = <-started:
	case got := <-response:
		t.Fatalf("valid request never started: %d %s", got.Code, got.Body)
	}
	if got := request("testing-token", "/run", body); got.Code != http.StatusConflict {
		close(release)
		t.Fatalf("overlapping request: %d %s", got.Code, got.Body)
	}
	close(release)
	got := <-response
	var verdict struct {
		Passed    bool   `json:"passed"`
		Execution string `json:"execution"`
	}
	if err := json.Unmarshal(got.Body.Bytes(), &verdict); err != nil || got.Code != http.StatusOK || verdict.Passed || verdict.Execution != "completed" {
		t.Fatalf("verdict response: %d %s (%v)", got.Code, got.Body, err)
	}
	wantChecks := []string{"INVITE=200", "CALL TX INVITE -> RX INVITE=180", "CALL TX INVITE -> RX INVITE=200 <= 1500ms"}
	if submitted.ScenarioID != "lab" || submitted.Gate != "asr>=99" || !slices.Equal(submitted.ExpectResponses, wantChecks) {
		t.Fatalf("request changed before execution: %+v", submitted)
	}
}

func TestAutomationRunRequiresProLicense(t *testing.T) {
	setTestProBuild(t)
	path := filepath.Join(t.TempDir(), "private-license-path.tfl")
	t.Setenv("TELEFLOW_LICENSE_FILE", path)
	handler := automationHandler("testing-token", func(ctx context.Context, request automationRequest) (sipcheck.Result, error) {
		service := execution.NewService(diago.NewEngine(memoryScenarioRepository(nil)))
		service.SetContext(ctx)
		return service.RunTest(request.ScenarioID, request.ExpectResponses, request.Gate)
	})
	r := httptest.NewRequest(http.MethodPost, "/run", strings.NewReader(`{"scenarioId":"lab","gate":"problems<=0"}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer testing-token")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if body := w.Body.String(); w.Code != http.StatusForbidden || !strings.Contains(body, "TeleFlow Pro license") || strings.Contains(body, path) {
		t.Fatalf("expected redacted license denial: %d %s", w.Code, body)
	}
}

func TestAutomationVerdictOmitsRawSIPMessages(t *testing.T) {
	handler := automationHandler("testing-token", func(context.Context, automationRequest) (sipcheck.Result, error) {
		return sipcheck.Result{Execution: "completed", ProtocolChecks: []sipcheck.ProtocolProblem{{
			Direction: "received", Message: "180 (INVITE)", Problem: "To: no tag", Count: 1, CallID: "call-1",
			Raw: "SIP/2.0 180 Ringing\r\nX-Secret: private-body\r\n\r\n",
		}}}, nil
	})
	r := httptest.NewRequest(http.MethodPost, "/run", strings.NewReader(`{"scenarioId":"lab","gate":"problems<=0"}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer testing-token")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if body := w.Body.String(); w.Code != http.StatusOK || !strings.Contains(body, "call-1") || strings.Contains(body, "private-body") {
		t.Fatalf("HTTP verdict must list the problem without the raw message: %d %s", w.Code, body)
	}
}
