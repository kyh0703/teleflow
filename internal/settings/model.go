package settings

import "time"

type PBXInstance struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	Host             string    `json:"host"`
	Port             string    `json:"port"`
	Transport        string    `json:"transport"`
	RegisterInterval string    `json:"register_interval"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}
