package domain

import (
	"errors"
	"strings"
)

const (
	PoolRoleUAS = "uas"
	PoolRoleUAC = "uac"
)

func (p *StartPoolConfig) ParseRole(data map[string]any) error {
	if data["template"] == true {
		return errors.New("bind the template to a PBX and DNs in Performance testing before running")
	}
	raw, present := data["poolRole"]
	paused, hasPaused := data["startPaused"]
	if !present {
		if hasPaused {
			if _, ok := data["dispatch"].(map[string]any); !ok || p.Kind != "phonePool" {
				return errors.New("startPaused requires a poolRole or a dispatch sender")
			}
			manual, ok := paused.(bool)
			if !ok {
				return errors.New("startPaused must be a boolean")
			}
			p.StartPaused = manual
		}
		return nil
	}
	role, _ := raw.(string)
	if role != PoolRoleUAS && role != PoolRoleUAC {
		return errors.New("poolRole must be uas or uac")
	}
	startPaused, ok := paused.(bool)
	if hasPaused && !ok {
		return errors.New("startPaused must be a boolean")
	}
	host, _ := data["pbxHost"].(string)
	if register, specified := data["register"]; specified && register != true || strings.TrimSpace(host) == "" {
		return errors.New("poolRole requires registration (register:true) and a PBX host")
	}
	if managed, specified := data["managedReceiver"]; specified && managed != false {
		return errors.New("poolRole cannot be combined with managedReceiver")
	}
	if _, plan := data["loadPlan"]; role == PoolRoleUAS && plan {
		return errors.New("uas does not support loadPlan")
	}
	rawDispatch, dispatch := data["dispatch"]
	if dispatch {
		fields, _ := rawDispatch.(map[string]any)
		if role != PoolRoleUAC || fields["mode"] != "external" {
			return errors.New("independent pools only allow external dispatch on uac")
		}
		settings, err := ParseDispatchSettings(fields)
		if err != nil {
			return err
		}
		p.Dispatch = settings
	}
	if role == PoolRoleUAS || dispatch {
		if csv, exists := data["valuesCsv"]; exists && csv != "" || data["valuesEachRowOnce"] == true {
			return errors.New("uas and external dispatch do not support valuesCsv or valuesEachRowOnce")
		}
	}
	p.PoolRole = role
	p.StartPaused = startPaused
	return nil
}
