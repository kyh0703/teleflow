package domain

import (
	"errors"
	"regexp"
	"time"
)

var dispatchNumber = regexp.MustCompile(`^\+?[0-9*#]+$`)

func ParseDispatchSettings(fields map[string]any) (*PoolDispatch, error) {
	if fields == nil {
		return nil, errors.New("expected an object")
	}
	for key := range fields {
		switch key {
		case "mode", "peerId", "target", "pairs", "cooldownMs":
		default:
			return nil, errors.New("unknown dispatch field")
		}
	}
	ms, ok := fields["cooldownMs"].(float64)
	if !ok || ms < 0 || ms > 86400000 || ms != float64(int(ms)) {
		return nil, errors.New("cooldownMs must be an integer from 0 to 86400000")
	}
	mode, _ := fields["mode"].(string)
	_, hasPeer := fields["peerId"]
	_, hasTarget := fields["target"]
	_, hasPairs := fields["pairs"]
	var target string
	switch mode {
	case "sequential", "random", "roundRobin", "csv":
		if hasTarget {
			return nil, errors.New("target is only valid for pilot and external modes")
		}
		if !hasPeer {
			return nil, errors.New("dispatch mode requires peerId")
		}
	case "external", "pilot":
		if mode == "external" && hasPeer {
			return nil, errors.New("external mode cannot specify peerId")
		}
		target, _ = fields["target"].(string)
		if !dispatchNumber.MatchString(target) {
			return nil, errors.New("target must be a dialed number")
		}
	default:
		return nil, errors.New("invalid mode")
	}
	if hasPairs && mode != "csv" {
		return nil, errors.New("pairs require csv mode")
	}
	return &PoolDispatch{Mode: mode, Cooldown: time.Duration(ms) * time.Millisecond, Target: target}, nil
}
