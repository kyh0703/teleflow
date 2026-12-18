package trial

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"strings"
	"time"

	trialapp "teleflow/internal/app/trial"
	"teleflow/internal/core/trial/domain"
)

const trialEndpoint = "/api/v1/trials"

type handler struct {
	service *trialapp.Service
}

func New(service *trialapp.Service) http.Handler {
	h := &handler{service: service}
	return http.HandlerFunc(h.serveHTTP)
}

func (h *handler) serveHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	status, response := h.handle(w, r)
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(response)
}

type trialResponse struct {
	Status    string `json:"status"`
	Token     string `json:"token,omitempty"`
	ExpiresAt string `json:"expiresAt,omitempty"`
}

func (h *handler) handle(w http.ResponseWriter, r *http.Request) (int, trialResponse) {
	invalid := trialResponse{Status: string(domain.StateInvalid)}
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
		normalized, ok := domain.NormalizeEmail(email)
		if !ok {
			return http.StatusBadRequest, invalid
		}
		peer, _ := netip.ParseAddrPort(r.RemoteAddr)
		result, err := h.service.RequestCode(r.Context(), normalized, peer.Addr().Unmap().String())
		if err != nil {
			return http.StatusServiceUnavailable, trialResponse{Status: string(domain.StateUnavailable)}
		}
		if result.State == domain.StateLimited {
			return http.StatusTooManyRequests, trialResponse{Status: string(domain.StateLimited)}
		}
		return http.StatusAccepted, trialResponse{Status: string(domain.StateSent)}
	case trialEndpoint + "/activate":
		code, status := trialField(w, r, "code")
		if status != 0 {
			return status, invalid
		}
		if len(code) != domain.SecretLength {
			return http.StatusUnauthorized, invalid
		}
		result, err := h.service.Activate(r.Context(), code)
		if err != nil {
			return http.StatusServiceUnavailable, trialResponse{Status: string(domain.StateUnavailable)}
		}
		return responseFor(result)
	case trialEndpoint + "/verify":
		var probe [1]byte
		if _, err := io.ReadFull(r.Body, probe[:]); err != io.EOF {
			return http.StatusBadRequest, invalid
		}
		scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		if len(r.Header.Values("Authorization")) != 1 || !strings.EqualFold(scheme, "Bearer") || len(token) != domain.SecretLength {
			w.Header().Set("WWW-Authenticate", "Bearer")
			return http.StatusUnauthorized, invalid
		}
		result, err := h.service.Verify(r.Context(), token)
		if err != nil {
			return http.StatusServiceUnavailable, trialResponse{Status: string(domain.StateUnavailable)}
		}
		status, response := responseFor(result)
		if status == http.StatusUnauthorized {
			w.Header().Set("WWW-Authenticate", "Bearer")
		}
		return status, response
	default:
		return http.StatusNotFound, invalid
	}
}

func responseFor(result domain.Result) (int, trialResponse) {
	var status int
	switch result.State {
	case domain.StateTrial:
		status = http.StatusOK
	case domain.StateExpired:
		status = http.StatusGone
	case domain.StateInvalid:
		status = http.StatusUnauthorized
	default:
		status = http.StatusServiceUnavailable
	}
	response := trialResponse{Status: string(result.State), Token: result.Token}
	if result.State == domain.StateTrial || result.State == domain.StateExpired {
		response.ExpiresAt = result.ExpiresAt.UTC().Format(time.RFC3339Nano)
	}
	return status, response
}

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
