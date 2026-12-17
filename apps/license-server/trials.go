package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"time"
)

const trialEndpoint = "/api/v1/trials"

type trialHandler struct {
	db   *sql.DB
	send func(context.Context, string, string) error
	now  func() time.Time
}

type trialResponse struct {
	Status    string `json:"status"`
	Token     string `json:"token,omitempty"`
	ExpiresAt string `json:"expiresAt,omitempty"`
}

func newTrialHandler(db *sql.DB, send func(context.Context, string, string) error, now func() time.Time) (http.Handler, error) {
	if _, err := db.Exec(trialSchema); err != nil {
		return nil, fmt.Errorf("initialize trial storage: %w", err)
	}
	h := &trialHandler{db: db, send: send, now: now}
	return http.HandlerFunc(h.serveHTTP), nil
}

func (h *trialHandler) serveHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	status, response := h.handle(w, r)
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(response)
}

func (h *trialHandler) handle(w http.ResponseWriter, r *http.Request) (int, trialResponse) {
	invalid := trialResponse{Status: "invalid"}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		return http.StatusMethodNotAllowed, invalid
	}
	if r.URL.RawQuery != "" {
		return http.StatusBadRequest, invalid
	}
	switch r.URL.EscapedPath() {
	case trialEndpoint:
		email, status := trialField(w, r, "email")
		if status != 0 {
			return status, invalid
		}
		email = strings.Trim(email, " ")
		if len(email) > 254 || strings.IndexByte(email, '@') > 64 || !trialMailbox.MatchString(email) {
			return http.StatusBadRequest, invalid
		}
		peer, _ := netip.ParseAddrPort(r.RemoteAddr)
		return h.issue(r.Context(), strings.ToLower(email), peer.Addr().Unmap().String())
	case trialEndpoint + "/activate":
		code, status := trialField(w, r, "code")
		if status != 0 {
			return status, invalid
		}
		if len(code) != 43 {
			return http.StatusUnauthorized, invalid
		}
		return h.activate(r.Context(), code)
	case trialEndpoint + "/verify":
		var probe [1]byte
		if _, err := io.ReadFull(r.Body, probe[:]); err != io.EOF {
			return http.StatusBadRequest, invalid
		}
		scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		if len(r.Header.Values("Authorization")) != 1 || !strings.EqualFold(scheme, "Bearer") || len(token) != 43 {
			w.Header().Set("WWW-Authenticate", "Bearer")
			return http.StatusUnauthorized, invalid
		}
		status, result := h.verify(r.Context(), token)
		if status == http.StatusUnauthorized {
			w.Header().Set("WWW-Authenticate", "Bearer")
		}
		return status, result
	default:
		return http.StatusNotFound, invalid
	}
}

const trialAtom = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+"

var trialMailbox = regexp.MustCompile(`^` + trialAtom + `(\.` + trialAtom + `)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$`)

func trialField(w http.ResponseWriter, r *http.Request, field string) (string, int) {
	media, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" || len(r.Header.Values("Content-Type")) != 1 ||
		(params["charset"] != "" && !strings.EqualFold(params["charset"], "utf-8")) || r.Header.Get("Content-Encoding") != "" {
		return "", http.StatusUnsupportedMediaType
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	if err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			return "", http.StatusRequestEntityTooLarge
		}
		return "", http.StatusBadRequest
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	if token, err := dec.Token(); err != nil || token != json.Delim('{') {
		return "", http.StatusBadRequest
	}
	if name, err := dec.Token(); err != nil || name != field {
		return "", http.StatusBadRequest
	}
	value, err := dec.Token()
	text, ok := value.(string)
	if err != nil || !ok {
		return "", http.StatusBadRequest
	}
	if token, err := dec.Token(); err != nil || token != json.Delim('}') {
		return "", http.StatusBadRequest
	}
	if _, err := dec.Token(); err != io.EOF {
		return "", http.StatusBadRequest
	}
	return text, 0
}
