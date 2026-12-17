package diago

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func (inst *ManagedInstance) terminalSessionTimerEnabled() bool {
	return inst.Config.SessionRefreshMethod == "INVITE" || inst.Config.SessionRefreshMethod == "UPDATE"
}

func (inst *ManagedInstance) callTimer(ctx context.Context, data map[string]any, role string) (diago.SessionTimerOptions, bool, error) {
	cfg, enabled := inst.terminalTimer(role)
	if !ports.SessionTimerChecks(ctx) || enabled && !hasCommandTimer(data) {
		return cfg, enabled, nil
	}
	cfg, err := inst.sessionTimerOptions(data)
	return cfg, true, err
}

func hasCommandTimer(data map[string]any) bool {
	for _, key := range [...]string{"sessionExpires", "sessionMinSE", "sessionRefreshMethod", "sessionRefresher", "skipSessionRefresh"} {
		if _, present := data[key]; present {
			return true
		}
	}
	return false
}

func (inst *ManagedInstance) terminalTimer(role string) (diago.SessionTimerOptions, bool) {
	if !inst.terminalSessionTimerEnabled() && inst.Config.SessionRefreshMethod != "OPTIONS" {
		return diago.SessionTimerOptions{}, false
	}
	seconds := inst.Config.SessionRefreshIntervalSeconds
	if seconds == 0 {
		seconds = 1800
	}
	return diago.SessionTimerOptions{
		Method:          sip.RequestMethod(inst.Config.SessionRefreshMethod),
		Expires:         uint32(seconds),
		Refresher:       role,
		ProposeOnAnswer: role == "uas",
		Schedule:        inst.sessionTimerSchedule,
	}, true
}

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
