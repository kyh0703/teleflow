package domain

import "time"

const (
	TrialDuration = 7 * 24 * time.Hour
	CodeTTL       = 30 * time.Minute
	SecretLength  = 43
)

type State string

const (
	StateSent        State = "sent"
	StateLimited     State = "limited"
	StateInvalid     State = "invalid"
	StateExpired     State = "expired"
	StateTrial       State = "trial"
	StateUnavailable State = "unavailable"
)

type Result struct {
	State     State
	ExpiresAt time.Time
	Token     string
}
