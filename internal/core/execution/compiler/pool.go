package compiler

import (
	"fmt"
	"strings"

	"teleflow/internal/core/execution/domain"
)

func configurePoolLoad(pool *StartPoolConfig, data map[string]any) error {
	if pool.PoolRole == domain.PoolRoleUAS {
		return nil
	}
	var err error
	if pool.CPS, err = getRequiredIntField(data, "cps"); err != nil {
		return fmt.Errorf("requires valid cps: %w", err)
	}
	if pool.MaxCalls, err = getRequiredIntField(data, "maxCall"); err != nil {
		return fmt.Errorf("requires valid maxCall: %w", err)
	}
	if pool.ConcurrencyCalls, err = getRequiredIntField(data, "concurrencyCall"); err != nil {
		return fmt.Errorf("requires valid concurrencyCall: %w", err)
	}
	pool.ContinueOnCallFailure = getBoolField(data, "continueOnCallFailure", false)
	if csvText := getStringField(data, "valuesCsv", ""); strings.TrimSpace(csvText) != "" {
		values, err := domain.ParseValuesCSV(csvText)
		if err != nil {
			return fmt.Errorf("values file: %w", err)
		}
		values.EachRowOnce = getBoolField(data, "valuesEachRowOnce", false)
		pool.Values = values
	}
	if pool.CPS <= 0 || pool.MaxCalls <= 0 || pool.ConcurrencyCalls <= 0 {
		return fmt.Errorf("requires positive cps, maxCall, and concurrencyCall")
	}
	if pool.MaxCalls > maxStartPoolCalls {
		return fmt.Errorf("maxCall is too large: maximum %d", maxStartPoolCalls)
	}
	if pool.ConcurrencyCalls > maxStartPoolConcurrency {
		return fmt.Errorf("concurrencyCall is too large: maximum %d", maxStartPoolConcurrency)
	}
	limit := pool.TotalLimit()
	pool.MaxCalls = min(pool.MaxCalls, limit)
	pool.MaxConcurrency = min(limit, maxStartPoolConcurrency)
	if raw, present := data["loadPlan"]; present {
		plan, err := domain.ParseLoadPlan(raw)
		if err != nil {
			return err
		}
		pool.LoadPlan = plan
		if len(plan.Stages) > 0 {
			pool.CPS = plan.Stages[0].CPS
			pool.ConcurrencyCalls = plan.Stages[0].Concurrent
		}
	}
	if pool.PoolRole == domain.PoolRoleUAC {
		pool.MaxConcurrency = min(pool.MaxConcurrency, dispatchSize(pool))
		pool.ConcurrencyCalls = min(pool.ConcurrencyCalls, pool.MaxConcurrency)
	}
	return nil
}

func validatePoolRoleChain(chain *InstanceChain) error {
	if chain.Pool.PoolRole == domain.PoolRoleUAC {
		if len(chain.StartNodes) != 1 || chain.StartNodes[0].Command != string(domain.SIPCommandMakeCall) {
			return fmt.Errorf("uac requires one chain starting with MakeCall")
		}
		start := chain.StartNodes[0]
		if raw, specified := start.Data["targetUri"]; specified && raw != "" {
			return fmt.Errorf("uac MakeCall cannot use targetUri; dial a number through the PBX")
		}
		start.Number = strings.TrimSpace(start.Number)
		if !dialString.MatchString(start.Number) && len(domain.PlaceholderNames(start.Number)) == 0 {
			return fmt.Errorf("uac MakeCall requires a dialed number")
		}
		if d := chain.Pool.Dispatch; d != nil && d.Target != start.Number {
			return fmt.Errorf("external dispatch target must match the MakeCall number")
		}
		if start.SuccessNext == nil {
			return fmt.Errorf("uac requires a call handling step after MakeCall")
		}
		return nil
	}
	if len(chain.StartNodes) != 1 || chain.StartNodes[0].Event != string(domain.SIPEventIncoming) {
		return fmt.Errorf("uas requires one chain starting with Incoming")
	}
	end := chain.StartNodes[0]
	for end.SuccessNext != nil {
		end = end.SuccessNext
	}
	switch domain.SIPCommandType(end.Command) {
	case domain.SIPCommandReject, domain.SIPCommandRelease, domain.SIPCommandBlindTransfer:
		return nil
	case domain.SIPCommandPlayAudio:
		if end.Data["playbackMode"] == domain.PlaybackUntilBYE {
			return nil
		}
	}
	if end.Event == string(domain.SIPEventDisconnected) {
		return nil
	}
	return fmt.Errorf("uas must end with Release, Disconnected, Reject, BlindTransfer or PlayAudio until_bye")
}

func validatePoolRoleStep(chain *InstanceChain, node *GraphNode) error {
	role := chain.Pool.PoolRole
	if node != chain.StartNodes[0] && (node.Command == string(domain.SIPCommandMakeCall) || node.Event == string(domain.SIPEventIncoming)) {
		return fmt.Errorf("%s cannot start another MakeCall or Incoming", role)
	}
	switch domain.SIPCommandType(node.Command) {
	case domain.SIPCommandMuteTransfer:
		return fmt.Errorf("MuteTransfer requires two calls")
	case domain.SIPCommandAnswer, domain.SIPCommandRinging, domain.SIPCommandReject:
		if role == domain.PoolRoleUAC {
			return fmt.Errorf("uac cannot use %s", node.Command)
		}
	case domain.SIPCommandCancel:
		if role == domain.PoolRoleUAS {
			return fmt.Errorf("uas cannot use Cancel")
		}
	}
	if role == domain.PoolRoleUAS && (node.Event == string(domain.SIPEventAlerted) || node.Event == string(domain.SIPEventDisconnected) && node.ResponseCode != 0) {
		return fmt.Errorf("uas cannot expect Alerted or expectedRejectCode")
	}
	if role == domain.PoolRoleUAC && node.Data["requireCancel"] == true {
		return fmt.Errorf("uac cannot use requireCancel")
	}
	return nil
}
