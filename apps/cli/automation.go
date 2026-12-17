package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode"

	"teleflow/internal/adapters/sip/diago"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/entitlement"
	"teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
)

const automationTimeout = 30 * time.Second

type automationRequest struct {
	ScenarioID      string   `json:"scenarioId"`
	ExpectResponses []string `json:"expectResponses"`
	ExpectCalls     []string `json:"expectCalls"`
	Gate            string   `json:"gate"`
}

func automationHandler(token string, run func(context.Context, automationRequest) (sipcheck.Result, error)) http.Handler {
	authorized := sha256.Sum256([]byte("Bearer " + token))
	active := make(chan struct{}, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /run", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		provided := sha256.Sum256([]byte(r.Header.Get("Authorization")))
		if subtle.ConstantTimeCompare(authorized[:], provided[:]) != 1 {
			w.Header().Set("WWW-Authenticate", "Bearer")
			http.Error(w, "invalid or missing API token", http.StatusUnauthorized)
			return
		}
		mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if mediaType != "application/json" {
			http.Error(w, "expected application/json", http.StatusUnsupportedMediaType)
			return
		}
		var request automationRequest
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16*1024))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&request); err != nil || dec.Decode(new(json.RawMessage)) != io.EOF {
			http.Error(w, "invalid run request", http.StatusBadRequest)
			return
		}
		request.ScenarioID = strings.TrimSpace(request.ScenarioID)
		gates, err := sipcheck.ParseGates(request.Gate)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		for _, value := range request.ExpectCalls {
			request.ExpectResponses = append(request.ExpectResponses, "CALL "+value)
		}
		if request.ScenarioID == "" || len(request.ExpectResponses)+len(gates) == 0 {
			http.Error(w, "scenarioId and at least one SIP check or metric threshold are required", http.StatusBadRequest)
			return
		}
		for _, value := range request.ExpectResponses {
			if _, err := sipcheck.Parse(value); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
		}
		select {
		case active <- struct{}{}:
			defer func() { <-active }()
		default:
			http.Error(w, "a scenario is already running", http.StatusConflict)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), automationTimeout)
		defer cancel()
		result, err := run(ctx, request)
		if ctx.Err() != nil {
			http.Error(w, "scenario did not finish before the request deadline", http.StatusGatewayTimeout)
			return
		}
		if errors.Is(err, entitlement.ErrProLicenseRequired) {
			http.Error(w, entitlement.ErrProLicenseRequired.Error(), http.StatusForbidden)
			return
		}
		if err != nil {
			http.Error(w, "scenario could not start; see the service log", http.StatusUnprocessableEntity)
			return
		}
		result.ProtocolChecks = exportedProtocolChecks(result.ProtocolChecks)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(result)
	})
	return mux
}

func (c *cli) executeServe(dbPath string, port int) int {
	token := os.Getenv("TELEFLOW_API_TOKEN")
	if len(token) < 32 || strings.ContainsFunc(token, unicode.IsSpace) {
		fmt.Fprintln(c.errOut, "set TELEFLOW_API_TOKEN to at least 32 non-whitespace characters")
		return exitUsage
	}
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		fmt.Fprintf(c.errOut, "failed to open database: %v\n", err)
		return exitFailure
	}
	defer repo.Close()
	listener, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		fmt.Fprintln(c.errOut, err)
		return exitFailure
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	server := &http.Server{
		Handler: automationHandler(token, func(ctx context.Context, request automationRequest) (sipcheck.Result, error) {
			service := execution.NewService(diago.NewEngine(repo))
			service.SetContext(ctx)
			result, err := service.RunTest(request.ScenarioID, request.ExpectResponses, request.Gate)
			if err != nil {
				fmt.Fprintf(c.errOut, "failed to start scenario: %v\n", err)
			}
			return result, err
		}),
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    8192,
	}
	fmt.Fprintf(c.out, "Automation API: http://%s/run\n", listener.Addr())
	served := make(chan error, 1)
	go func() { served <- server.Serve(listener) }()
	select {
	case err = <-served:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			fmt.Fprintln(c.errOut, err)
			return exitFailure
		}
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			_ = server.Close()
			fmt.Fprintln(c.errOut, err)
			return exitFailure
		}
	}
	return exitSuccess
}
