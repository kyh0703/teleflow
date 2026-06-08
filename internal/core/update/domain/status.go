package domain

type Status string

const (
	StatusIdle      Status = "idle"
	StatusCurrent   Status = "current"
	StatusAvailable Status = "available"
	StatusError     Status = "error"
)
