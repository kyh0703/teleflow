package compiler

import (
	"fmt"
	"strconv"
	"strings"

	"teleflow/internal/core/execution/domain"
)

func configureDispatch(graph *ExecutionGraph, nodes []FlowNode, dnOwner map[string]string) error {
	var senders []FlowNode
	var receivers map[string]bool
	for _, node := range nodes {
		if _, independent := node.Data["poolRole"]; independent {
			if err := validatePoolRoleChain(graph.Instances[node.ID]); err != nil {
				return fmt.Errorf("phonePool %s: %w", node.ID, err)
			}
			continue
		}
		_, sending := node.Data["dispatch"]
		raw, present := node.Data["managedReceiver"]
		if !sending && !present {
			continue
		}
		chain := graph.Instances[node.ID]
		if node.Type != "phonePool" || chain == nil || chain.Pool == nil || chain.Pool.Kind != "phonePool" || strings.TrimSpace(node.ID) == "" {
			return fmt.Errorf("node %s: dispatch and managedReceiver require a phonePool", node.ID)
		}
		managed, ok := raw.(bool)
		if present && !ok || managed && sending {
			return fmt.Errorf("phonePool %s: managedReceiver must be boolean and cannot be enabled with dispatch", node.ID)
		}
		if !managed && !sending {
			continue
		}
		if node.Data["register"] != true || !chain.Config.Register || strings.TrimSpace(chain.Config.PBXHost) == "" {
			return fmt.Errorf("phonePool %s: dispatch and managedReceiver require register:true and a PBX host", node.ID)
		}
		if sending {
			senders = append(senders, node)
			continue
		}
		if err := validateManagedReceiver(chain); err != nil {
			return fmt.Errorf("phonePool %s managedReceiver: %w", node.ID, err)
		}
		chain.Pool.ManagedReceiver = true
		if receivers == nil {
			receivers = make(map[string]bool)
		}
		receivers[node.ID] = false
	}
	for _, node := range senders {
		chain := graph.Instances[node.ID]
		dispatch, err := parseDispatch(node, graph, dnOwner)
		if err != nil {
			return fmt.Errorf("phonePool %s dispatch: %w", node.ID, err)
		}
		if err := validateDispatchSender(chain); err != nil {
			return fmt.Errorf("phonePool %s dispatch: %w", node.ID, err)
		}
		capacity := dispatchSize(chain.Pool)
		if peer := dispatch.Peer; peer != nil {
			if receivers[peer.Config.ID] {
				return fmt.Errorf("phonePool %s dispatch: managedReceiver %s cannot be shared", node.ID, peer.Config.ID)
			}
			receivers[peer.Config.ID] = true
			capacity = min(capacity, dispatchSize(peer.Pool))
		}
		chain.Pool.MaxConcurrency = min(chain.Pool.MaxConcurrency, capacity)
		chain.Pool.ConcurrencyCalls = min(chain.Pool.ConcurrencyCalls, capacity)
		chain.Pool.Dispatch = dispatch
	}
	for id, used := range receivers {
		if !used {
			return fmt.Errorf("phonePool %s: managedReceiver requires a dispatch sender", id)
		}
	}
	return nil
}

func dispatchSize(pool *StartPoolConfig) int {
	start, _ := strconv.Atoi(pool.StartDN)
	end, _ := strconv.Atoi(pool.EndDN)
	return end - start + 1
}

func parseDispatch(node FlowNode, graph *ExecutionGraph, dnOwner map[string]string) (*domain.PoolDispatch, error) {
	fields, _ := node.Data["dispatch"].(map[string]any)
	d, err := domain.ParseDispatchSettings(fields)
	if err != nil {
		return nil, err
	}
	if _, hasPeer := fields["peerId"]; hasPeer {
		peerID := getStringField(fields, "peerId", "")
		d.Peer = graph.Instances[peerID]
		if d.Peer == nil || d.Peer.Pool == nil || !d.Peer.Pool.ManagedReceiver {
			return nil, fmt.Errorf("peerId must identify a managedReceiver phonePool")
		}
		if d.Mode == "sequential" && dispatchSize(graph.Instances[node.ID].Pool) != dispatchSize(d.Peer.Pool) {
			return nil, fmt.Errorf("sequential mode requires equal DN counts")
		}
	}
	if d.Mode != "csv" {
		return d, nil
	}
	rows, ok := fields["pairs"].([]any)
	if !ok || len(rows) == 0 || len(rows) > maxStartPoolCalls {
		return nil, fmt.Errorf("pairs requires 1–%d rows", maxStartPoolCalls)
	}
	d.Pairs = make([]domain.DispatchPair, len(rows))
	for i, raw := range rows {
		row, _ := raw.(map[string]any)
		from, to := getStringField(row, "from", ""), getStringField(row, "to", "")
		if len(row) != 2 || dnOwner[from] != node.ID || dnOwner[to] != d.Peer.Config.ID {
			return nil, fmt.Errorf("pairs[%d] requires from and to DNs in the sender and receiver ranges", i)
		}
		d.Pairs[i] = domain.DispatchPair{From: from, To: to}
	}
	return d, nil
}

func validateDispatchSender(chain *InstanceChain) error {
	if len(chain.StartNodes) != 1 || chain.StartNodes[0].Command != string(domain.SIPCommandMakeCall) {
		return fmt.Errorf("expected one chain starting with MakeCall")
	}
	start := chain.StartNodes[0]
	if _, present := start.Data["targetUri"]; present && start.Data["targetUri"] != "" {
		return fmt.Errorf("MakeCall cannot use targetUri")
	}
	for node := start; node != nil; node = node.SuccessNext {
		if node.FailureNext != nil || node != start && node.Command == string(domain.SIPCommandMakeCall) || node.Event == string(domain.SIPEventIncoming) {
			return fmt.Errorf("expected a single outbound MakeCall without branches")
		}
		switch domain.SIPCommandType(node.Command) {
		case domain.SIPCommandBlindTransfer, domain.SIPCommandMuteTransfer, domain.SIPCommandReferCall, domain.SIPCommandAcceptRefer:
			return fmt.Errorf("dispatch cannot transfer calls")
		}
		if node.SuccessNext == nil && node.Command != string(domain.SIPCommandRelease) && node.Event != string(domain.SIPEventDisconnected) {
			return fmt.Errorf("MakeCall must end with Release or Disconnected")
		}
	}
	return nil
}

func validateManagedReceiver(chain *InstanceChain) error {
	if chain.Pool.LoadPlan != nil || chain.Pool.Values != nil {
		return fmt.Errorf("loadPlan and valuesCsv belong on the sender")
	}
	if len(chain.StartNodes) != 1 || chain.StartNodes[0].Event != string(domain.SIPEventIncoming) {
		return fmt.Errorf("expected one Incoming event")
	}
	incoming := chain.StartNodes[0]
	answer := incoming.SuccessNext
	if incoming.FailureNext != nil || answer == nil || answer.Command != string(domain.SIPCommandAnswer) || answer.FailureNext != nil {
		return fmt.Errorf("Incoming must lead directly to Answer")
	}
	end := answer.SuccessNext
	if end == nil || end.FailureNext != nil || end.SuccessNext != nil ||
		!(end.Command == string(domain.SIPCommandPlayAudio) && end.Data["playbackMode"] == domain.PlaybackUntilBYE ||
			end.Event == string(domain.SIPEventDisconnected) && end.ResponseCode == 0 && end.Data["requireCancel"] != true) {
		return fmt.Errorf("Answer must end with PlayAudio until_bye or Disconnected")
	}
	return nil
}
