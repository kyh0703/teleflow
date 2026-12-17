package domain

import (
	"cmp"
	"errors"
	"fmt"
)

func (c *SipInstanceConfig) NormalizePhoneControls() error {
	c.MonitorIntervalSeconds = cmp.Or(c.MonitorIntervalSeconds, 60)
	c.MonitorFailureLimit = cmp.Or(c.MonitorFailureLimit, 3)
	c.SessionRefreshMethod = cmp.Or(c.SessionRefreshMethod, "NONE")
	c.SessionRefreshIntervalSeconds = cmp.Or(c.SessionRefreshIntervalSeconds, 1800)
	if c.MonitorIntervalSeconds < 1 || c.MonitorIntervalSeconds > 86400 {
		return errors.New("monitorIntervalSeconds must be between 1 and 86400")
	}
	if c.MonitorFailureLimit < 1 || c.MonitorFailureLimit > 100 {
		return errors.New("monitorFailureLimit must be between 1 and 100")
	}
	switch c.SessionRefreshMethod {
	case "NONE", "UPDATE", "OPTIONS", "INVITE":
	default:
		return errors.New("sessionRefreshMethod must be NONE, UPDATE, OPTIONS or INVITE")
	}
	if c.SessionRefreshIntervalSeconds < 90 || c.SessionRefreshIntervalSeconds > 86400 {
		return errors.New("sessionRefreshIntervalSeconds must be between 90 and 86400")
	}
	return nil
}

func (c *SipInstanceConfig) ParsePhoneControls(data map[string]any) error {
	if raw, present := data["monitorEnabled"]; present {
		enabled, ok := raw.(bool)
		if !ok {
			return errors.New("monitorEnabled must be a boolean")
		}
		c.MonitorEnabled = enabled
	}
	if raw, present := data["sessionRefreshMethod"]; present {
		method, ok := raw.(string)
		if !ok || method == "" {
			return errors.New("sessionRefreshMethod must be a nonempty string")
		}
		c.SessionRefreshMethod = method
	}
	for _, field := range [...]struct {
		key  string
		dest *int
	}{
		{"monitorIntervalSeconds", &c.MonitorIntervalSeconds},
		{"monitorFailureLimit", &c.MonitorFailureLimit},
		{"sessionRefreshIntervalSeconds", &c.SessionRefreshIntervalSeconds},
	} {
		if raw, present := data[field.key]; present {
			n, ok := raw.(float64)
			if !ok || n <= 0 || n != float64(int(n)) {
				return fmt.Errorf("%s must be a positive integer", field.key)
			}
			*field.dest = int(n)
		}
	}
	return c.NormalizePhoneControls()
}
