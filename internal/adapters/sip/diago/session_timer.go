package diago

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

func (inst *ManagedInstance) sessionTimerOptions(data map[string]any) (diago.SessionTimerOptions, error) {
	cfg := diago.SessionTimerOptions{Schedule: inst.sessionTimerSchedule}
	var err error
	if cfg.Expires, err = sessionTimerSeconds(data, "sessionExpires"); err != nil {
		return cfg, err
	}
	if cfg.Minimum, err = sessionTimerSeconds(data, "sessionMinSE"); err != nil {
		return cfg, err
	}
	if value, present := data["sessionRefreshMethod"]; present {
		method, ok := value.(string)
		if !ok {
			return cfg, fmt.Errorf("sessionRefreshMethod must be INVITE or UPDATE")
		}
		switch strings.ToUpper(strings.TrimSpace(method)) {
		case "":
		case "INVITE", "RE-INVITE", "REINVITE":
			cfg.Method = sip.INVITE
		case "UPDATE":
			cfg.Method = sip.UPDATE
		default:
			return cfg, fmt.Errorf("sessionRefreshMethod must be INVITE or UPDATE")
		}
	}
	if value, present := data["sessionRefresher"]; present {
		refresher, ok := value.(string)
		cfg.Refresher = strings.ToLower(strings.TrimSpace(refresher))
		if !ok || cfg.Refresher != "" && cfg.Refresher != "uac" && cfg.Refresher != "uas" {
			return cfg, fmt.Errorf("sessionRefresher must be uac or uas")
		}
	}
	if value, present := data["skipSessionRefresh"]; present {
		var ok bool
		if cfg.SkipRefresh, ok = value.(bool); !ok {
			return cfg, fmt.Errorf("skipSessionRefresh must be a boolean")
		}
	}
	return cfg, nil
}

func sessionTimerSeconds(data map[string]any, key string) (uint32, error) {
	value, present := data[key]
	if !present {
		return 0, nil
	}
	var text string
	switch v := value.(type) {
	case float64:
		text = strconv.FormatFloat(v, 'f', -1, 64)
	default:
		text = fmt.Sprint(value)
	}
	seconds, err := strconv.ParseUint(strings.TrimSpace(text), 10, 32)
	if err != nil || seconds < 90 {
		return 0, fmt.Errorf("%s must be a whole number between 90 and 4294967295 seconds", key)
	}
	return uint32(seconds), nil
}
