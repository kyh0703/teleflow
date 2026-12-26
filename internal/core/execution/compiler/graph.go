package compiler

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"teleflow/internal/core/execution/domain"
)

type FlowData = domain.FlowData
type FlowNode = domain.FlowNode
type FlowEdge = domain.FlowEdge
type GraphNode = domain.GraphNode
type SipInstanceConfig = domain.SipInstanceConfig
type StartPoolConfig = domain.StartPoolConfig
type InstanceChain = domain.InstanceChain
type ExecutionGraph = domain.ExecutionGraph

const defaultCallID = domain.DefaultCallID
const maxStartPoolDNRange = domain.MaxStartPoolDNRange
const maxStartPoolCalls = domain.MaxStartPoolCalls
const maxStartPoolConcurrency = domain.MaxStartPoolConcurrency

var supportedCommands = domain.SupportedCommands()
var supportedEvents = domain.SupportedEvents()

func normalizeSIPCommandAlias(command string) string {
	return domain.NormalizeSIPCommandAlias(command)
}

func normalizeSIPEventAlias(event string) string {
	return domain.NormalizeSIPEventAlias(event)
}

// ParseScenario는 FlowData JSON 문자열을 ExecutionGraph로 변환한다
func ParseScenario(flowData string) (*ExecutionGraph, error) {
	flow, err := executableFlow(flowData)
	if err != nil {
		return nil, err
	}

	graph := &ExecutionGraph{
		Instances: make(map[string]*InstanceChain),
		Nodes:     make(map[string]*GraphNode),
	}

	// 1. start source 노드를 SipInstanceConfig로 변환
	nodeTypeMap := make(map[string]string) // nodeID -> canonical type
	dnToInstanceID := make(map[string]string)
	for _, node := range flow.Nodes {
		if err := validateRegistrationFields(node); err != nil {
			return nil, fmt.Errorf("node %s: %w", node.ID, err)
		}
		_, server := node.Data["wsPeerDn"]
		_, media := node.Data["wsWebRTC"]
		if server && node.Type != "phone" || media && !server {
			return nil, fmt.Errorf("node %s: wsPeerDn and wsWebRTC require a WebSocket server phone", node.ID)
		}
		if _, present := node.Data["sipHeaders"]; present && node.Type != "command" {
			return nil, fmt.Errorf("node %s: custom SIP headers require a command", node.ID)
		}
		if _, present := node.Data["playbackMode"]; present && (node.Type != "command" || node.Data["command"] != string(domain.SIPCommandPlayAudio)) {
			return nil, fmt.Errorf("node %s: playbackMode requires PlayAudio", node.ID)
		}
		if _, present := node.Data["builtinAudio"]; present && node.Type != "command" {
			return nil, fmt.Errorf("node %s: builtinAudio requires PlayAudio or Ringing", node.ID)
		}
		canonicalType := normalizeStartSourceNodeType(node.Type)
		if canonicalType == "" {
			canonicalType = node.Type
		}
		if _, duplicate := nodeTypeMap[node.ID]; duplicate {
			return nil, fmt.Errorf("duplicate node ID %q", node.ID)
		}
		nodeTypeMap[node.ID] = canonicalType
		if _, present := node.Data["loadPlan"]; present && !isPoolNodeType(canonicalType) {
			return nil, fmt.Errorf("node %s: loadPlan requires a pool", node.ID)
		}

		if isStartSourceNodeType(canonicalType) {
			instanceKind := instanceKindForNodeType(canonicalType)
			config := SipInstanceConfig{
				ID:                      node.ID,
				Label:                   getStringField(node.Data, "label", ""),
				Kind:                    instanceKind,
				Register:                getBoolField(node.Data, "register", true),
				RegisterAuth:            getBoolField(node.Data, "registerAuth", false),
				AuthID:                  getStringField(node.Data, "authId", ""),
				AuthPassword:            getStringField(node.Data, "authPassword", ""),
				ANI:                     getStringField(node.Data, "ani", ""),
				Color:                   getStringField(node.Data, "color", ""),
				Codecs:                  getStringArrayField(node.Data, "codecs", []string{"PCMU", "PCMA"}),
				PBXHost:                 getStringField(node.Data, "pbxHost", ""),
				PBXPort:                 getStringField(node.Data, "pbxPort", ""),
				PBXTransport:            getStringField(node.Data, "pbxTransport", "UDP"),
				TLSServerName:           getStringField(node.Data, "tlsServerName", ""),
				TLSCAFile:               getStringField(node.Data, "tlsCaFile", ""),
				TLSCertFile:             getStringField(node.Data, "tlsCertFile", ""),
				TLSKeyFile:              getStringField(node.Data, "tlsKeyFile", ""),
				SRTP:                    getBoolField(node.Data, "srtp", false),
				RegisterIntervalSeconds: int(getFloatField(node.Data, "registerIntervalSeconds", 300)),
				UseCustomLocalEndpoint:  getBoolField(node.Data, "useCustomLocalEndpoint", false),
			}
			if err := configurePoolRegistration(&config, canonicalType, node.Data); err != nil {
				return nil, fmt.Errorf("%s %s: %w", canonicalType, node.ID, err)
			}
			if raw, exists := node.Data["wsPath"]; exists {
				path, ok := raw.(string)
				if !ok {
					return nil, fmt.Errorf("instance %q wsPath must be a string", node.ID)
				}
				config.WSPath = path
			}
			if domain.IsWebSocketTransport(config.PBXTransport) {
				path, err := domain.NormalizeWebSocketPath(config.WSPath)
				if err != nil {
					return nil, fmt.Errorf("instance %q: %w", node.ID, err)
				}
				config.WSPath = path
				if !server && strings.TrimSpace(config.PBXPort) == "" {
					config.PBXPort = strconv.Itoa(domain.WebSocketPort(config.PBXTransport))
				}
			} else if config.WSPath != "" {
				return nil, fmt.Errorf("instance %q wsPath requires WS or WSS", node.ID)
			}
			if value, exists := node.Data["loopbackPeerId"]; exists {
				peerID, ok := value.(string)
				if !ok || strings.TrimSpace(peerID) == "" {
					return nil, fmt.Errorf("instance %q loopbackPeerId must be a nonempty string", node.ID)
				}
				config.LoopbackPeerID = peerID
			}
			if err := applyNATProfile(&config, node.Data); err != nil {
				return nil, fmt.Errorf("%s %s NAT settings: %w", node.Type, node.ID, err)
			}
			if config.UseCustomLocalEndpoint {
				if !hasNonEmptyField(node.Data, "localPort") {
					config.UseCustomLocalEndpoint = false
				} else {
					config.LocalIP = getStringField(node.Data, "localIp", "")
					localPort, err := getRequiredIntField(node.Data, "localPort")
					if err != nil {
						return nil, fmt.Errorf("%s %s requires valid localPort: %w", node.Type, node.ID, err)
					}
					if localPort < 1 || localPort > 65535 {
						return nil, fmt.Errorf("%s %s localPort must be between 1 and 65535", node.Type, node.ID)
					}
					config.LocalPort = localPort
				}
			}

			if config.Kind == "trunk" {
				config.Register = false
			}
			if server {
				if err := configureWebSocketServer(&config, node.Data); err != nil {
					return nil, fmt.Errorf("phone %s: %w", node.ID, err)
				}
			} else if node.Type == "phone" {
				config.Register = true
				if err := config.ParsePhoneControls(node.Data); err != nil {
					return nil, fmt.Errorf("phone %s: %w", node.ID, err)
				}
			}

			_, hasAuthID := node.Data["authId"]
			_, hasAuthPassword := node.Data["authPassword"]
			if config.Kind == "phone" && config.Register && !server && config.LoopbackPeerID == "" && !isPoolNodeType(canonicalType) && config.RegisterAuth && !hasAuthID && !hasAuthPassword {
				config.RequiresRegisterProfile = true
				config.RegisterAuth = false
			}

			var poolConfig *StartPoolConfig
			if isPoolNodeType(canonicalType) {
				poolConfig = &StartPoolConfig{Kind: canonicalType}
				if err := poolConfig.ParseRole(node.Data); err != nil {
					return nil, fmt.Errorf("%s %s: %w", canonicalType, node.ID, err)
				}
				if canonicalType == "trunkPool" {
					config.Register = false
				} else {
					startDN := strings.TrimSpace(getStringField(node.Data, "startDn", ""))
					endDN := strings.TrimSpace(getStringField(node.Data, "endDn", ""))
					if startDN == "" || endDN == "" {
						return nil, fmt.Errorf("phonePool %s requires startDn and endDn", node.ID)
					}
					if err := validateDNRange(startDN, endDN); err != nil {
						return nil, fmt.Errorf("phonePool %s: %w", node.ID, err)
					}
					config.DN = startDN
					poolConfig.StartDN = startDN
					poolConfig.EndDN = endDN
				}
				if err := configurePoolLoad(poolConfig, node.Data); err != nil {
					return nil, fmt.Errorf("%s %s %w", canonicalType, node.ID, err)
				}
			} else {
				if config.Kind != "trunk" {
					config.DN = getStringField(node.Data, "dn", "")
					if strings.TrimSpace(config.DN) == "" {
						return nil, fmt.Errorf("phone %s requires dn", node.ID)
					}
				}
			}

			if _, present := node.Data["registrationPolicy"]; present {
				config.RegistrationPolicy = getStringField(node.Data, "registrationPolicy", "")
				config.SecondaryHost = getStringField(node.Data, "secondaryHost", "")
				config.SecondaryPort = int(getFloatField(node.Data, "secondaryPort", 0))
				config.SecondaryRegisterIntervalSeconds = int(getFloatField(node.Data, "secondaryRegisterIntervalSeconds", 0))
				config.ManualFailback = getBoolField(node.Data, "manualFailback", false)
				if config.HasRedundantRegistration() && !dialString.MatchString(config.DN) {
					return nil, fmt.Errorf("phone %s: redundant registration requires a dial string for dn", node.ID)
				}
				if err := config.NormalizeRegistration(); err != nil {
					return nil, fmt.Errorf("phone %s: %w", node.ID, err)
				}
			}

			if config.Kind == "phone" {
				if err := claimInstanceDNs(dnToInstanceID, node.ID, config.DN, poolConfig); err != nil {
					return nil, err
				}
			}

			graph.Instances[node.ID] = &InstanceChain{
				Config:     config,
				Pool:       poolConfig,
				StartNodes: []*GraphNode{},
			}
		}
	}

	// 2. command/event 노드를 GraphNode로 변환
	for _, node := range flow.Nodes {
		if node.Type == "command" || node.Type == "event" {
			sipInstanceID := getStringField(node.Data, "sipInstanceId", "")
			incomingNumber := ""
			if node.Type == "event" && normalizeSIPEventAlias(getStringField(node.Data, "event", "")) == string(domain.SIPEventIncoming) {
				incomingNumber = getStringField(node.Data, "number", "")
			}
			if sipInstanceID != "" {
				if _, exists := graph.Instances[sipInstanceID]; !exists {
					return nil, fmt.Errorf("node %s references unknown instance %s", node.ID, sipInstanceID)
				}
			}

			gnode := &GraphNode{
				ID:         node.ID,
				Type:       node.Type,
				InstanceID: sipInstanceID,
				CallID:     getStringField(node.Data, "callId", defaultCallID),
				Data:       node.Data, // 원본 데이터 저장
			}

			if node.Type == "command" {
				gnode.Command = normalizeSIPCommandAlias(getStringField(node.Data, "command", ""))
				if gnode.Command != "" && !slices.Contains(supportedCommands, gnode.Command) {
					return nil, fmt.Errorf("node %s uses unsupported command %s", node.ID, gnode.Command)
				}
				if raw, exists := node.Data["sipHeaders"]; exists {
					headers, err := domain.ParseSIPHeaders(gnode.Command, raw)
					if err != nil {
						return nil, fmt.Errorf("node %s: %w", node.ID, err)
					}
					gnode.SIPHeaders = headers
				}
				if gnode.Command == string(domain.SIPCommandAnswer) {
					switch value := node.Data["answerTrigger"]; value {
					case nil, "":
						gnode.AnswerTrigger = "auto"
					case "immediate", "notify-talk", "auto-answer-header":
						gnode.AnswerTrigger = value.(string)
					default:
						return nil, fmt.Errorf("node %s has invalid answerTrigger: expected empty, immediate, notify-talk, or auto-answer-header", node.ID)
					}
				}
				gnode.Number = getStringField(node.Data, "number", "")
				gnode.ReferRecipient = getStringField(node.Data, "referRecipient", "")
				gnode.ResponseCode = int(getFloatField(node.Data, "responseCode", 0))
				gnode.TargetURI = getStringField(node.Data, "targetUri", "")
				if err := parseAudioSource(gnode); err != nil {
					return nil, fmt.Errorf("node %s: %w", node.ID, err)
				}
				gnode.Digits = getStringField(node.Data, "digits", "")
				gnode.IntervalMs = getFloatField(node.Data, "intervalMs", 100)
				gnode.TransferTarget = getStringField(node.Data, "transferTarget", "")
				gnode.TargetUser = getStringField(node.Data, "targetUser", "")
				gnode.TargetHost = getStringField(node.Data, "targetHost", "")
				gnode.PrimaryCallID = getStringField(node.Data, "primaryCallId", "")
				gnode.ConsultCallID = getStringField(node.Data, "consultCallId", "")
				timeoutMs := getFloatField(node.Data, "timeout", 10000)
				if gnode.Command == string(domain.SIPCommandPlayAudio) {
					mode, specified := node.Data["playbackMode"]
					switch {
					case !specified, mode == domain.PlaybackOnce, mode == "input_timeout":
						timeoutMs = 0
						if specified {
							gnode.Data["playbackMode"] = domain.PlaybackOnce
						}
					case mode == domain.PlaybackUntilBYE:
						timeoutMs = 0
					case mode == domain.PlaybackLoop:
						if raw, exists := node.Data["timeout"]; exists {
							ms, ok := raw.(float64)
							if !ok || ms < 1 || ms > 86400000 || ms != float64(int(ms)) {
								return nil, fmt.Errorf("node %s PlayAudio loop timeout must be 1–86400000 whole milliseconds", node.ID)
							}
							timeoutMs = ms
						}
					default:
						return nil, fmt.Errorf("node %s: invalid PlayAudio playbackMode", node.ID)
					}
				}
				if gnode.Command == string(domain.SIPCommandCancel) {
					timeoutMs = 5000
					if raw, exists := node.Data["timeout"]; exists {
						ms, ok := raw.(float64)
						if !ok || ms < 1 || ms > 60000 || ms != float64(int(ms)) {
							return nil, fmt.Errorf("node %s Cancel timeout must be 1–60000 whole milliseconds", node.ID)
						}
						timeoutMs = ms
					}
				}
				gnode.Timeout = time.Duration(timeoutMs) * time.Millisecond
			} else if node.Type == "event" {
				gnode.Event = normalizeSIPEventAlias(getStringField(node.Data, "event", ""))
				if gnode.Event != "" && !slices.Contains(supportedEvents, gnode.Event) {
					return nil, fmt.Errorf("node %s uses unsupported event %s", node.ID, gnode.Event)
				}
				if gnode.Event == string(domain.SIPEventReInviteReceived) {
					if raw, exists := node.Data["callId"]; exists {
						if _, ok := raw.(string); !ok {
							return nil, fmt.Errorf("node %s ReInviteReceived callId must be a string", node.ID)
						}
					}
					if raw, exists := node.Data["timeout"]; exists {
						ms, ok := raw.(float64)
						if !ok || ms < 1 || ms > 86400000 || ms != float64(int(ms)) {
							return nil, fmt.Errorf("node %s ReInviteReceived timeout must be 1–86400000 whole milliseconds", node.ID)
						}
					}
				}
				if raw, exists := node.Data["requireRinging"]; exists {
					if _, ok := raw.(bool); !ok || gnode.Event != string(domain.SIPEventAlerted) {
						return nil, fmt.Errorf("node %s requireRinging requires an Alerted event and a boolean value", node.ID)
					}
				}
				if raw, exists := node.Data["expectedRejectCode"]; exists {
					code, ok := raw.(float64)
					if !ok || code < 400 || code > 699 || code != float64(int(code)) || gnode.Event != string(domain.SIPEventDisconnected) || node.Data["requireCancel"] == true {
						return nil, fmt.Errorf("node %s expectedRejectCode requires a Disconnected event without requireCancel and an integer SIP status from 400 to 699", node.ID)
					}
					gnode.ResponseCode = int(code)
				}
				gnode.ExpectedDigit = getStringField(node.Data, "expectedDigit", "")
				gnode.IncomingNumber = incomingNumber
				if gnode.Event == string(domain.SIPEventIncoming) {
					gnode.CalledNumber = strings.TrimSpace(getStringField(node.Data, "calledNumber", ""))
					gnode.AfterSignalNodeID = strings.TrimSpace(getStringField(node.Data, "afterSignalNodeId", ""))
					if gnode.AfterSignalNodeID == "" {
						gnode.AfterSignalNodeID = strings.TrimSpace(getStringField(node.Data, "afterDtmfNodeId", ""))
					}
					if delay, exists := node.Data["minSignalDelayMs"]; exists {
						ms, ok := delay.(float64)
						if !ok || ms < 0 || ms > 60000 || gnode.AfterSignalNodeID == "" {
							return nil, fmt.Errorf("node %s minSignalDelayMs must be 0–60000 with a linked signal", node.ID)
						}
						gnode.MinSignalDelay = time.Duration(ms * float64(time.Millisecond))
					}
				}
				if raw, exists := node.Data["waitForPeerHangup"]; exists {
					_, timed := node.Data["timeout"]
					if raw != true || gnode.Event != string(domain.SIPEventDisconnected) || node.Data["requireCancel"] == true || gnode.ResponseCode != 0 || timed {
						return nil, fmt.Errorf("node %s waitForPeerHangup requires a Disconnected event without timeout, CANCEL or rejection", node.ID)
					}
				} else {
					timeoutMs := getFloatField(node.Data, "timeout", 10000)
					gnode.Timeout = time.Duration(timeoutMs) * time.Millisecond
				}
			}
			if gnode.Command == string(domain.SIPCommandSendDTMF) || gnode.Event == string(domain.SIPEventDTMFReceived) {
				switch value := node.Data["dtmfMode"]; value {
				case nil, "", string(domain.DTMFRTP):
					gnode.DTMFMode = domain.DTMFRTP
				case string(domain.DTMFInband):
					gnode.DTMFMode = domain.DTMFInband
				case string(domain.DTMFSIPInfo):
					gnode.DTMFMode = domain.DTMFSIPInfo
				default:
					return nil, fmt.Errorf("node %s has invalid dtmfMode: expected rtp, inband, or sip-info", node.ID)
				}
			}

			graph.Nodes[node.ID] = gnode
		}
	}

	// 3. 엣지를 순회하여 SuccessNext/FailureNext 설정 및 StartNodes 구축
	for _, edge := range flow.Edges {
		sourceType := nodeTypeMap[edge.Source]
		targetNode, targetExists := graph.Nodes[edge.Target]

		// failure 분기 판단
		isFailure := edge.SourceHandle == "failure"
		if !isFailure {
			// edge.Data의 branchType도 확인
			branchType := getStringField(edge.Data, "branchType", "")
			isFailure = branchType == "failure"
		}

		if isStartSourceNodeType(sourceType) {
			// Start source -> command/event: StartNodes에 추가
			if targetExists {
				instance := graph.Instances[edge.Source]
				instance.StartNodes = append(instance.StartNodes, targetNode)
				if targetNode.InstanceID == "" {
					targetNode.InstanceID = edge.Source
				}
			}
		} else if sourceType == "command" || sourceType == "event" {
			// command/event -> command/event: SuccessNext/FailureNext 설정
			sourceNode, sourceExists := graph.Nodes[edge.Source]
			if sourceExists && targetExists {
				if isFailure {
					sourceNode.FailureNext = targetNode
				} else {
					sourceNode.SuccessNext = targetNode
				}
			}
		}
	}

	if err := propagateInstanceIDs(graph); err != nil {
		return nil, err
	}
	if err := configureDispatch(graph, flow.Nodes, dnToInstanceID); err != nil {
		return nil, err
	}
	applyTrunkIncomingANIDefaults(graph)

	// 4. 검증: 모든 command/event 노드는 최종적으로 인스턴스가 결정되어야 함
	for _, node := range graph.Nodes {
		if node.InstanceID == "" {
			return nil, fmt.Errorf("node %s is missing sipInstanceId", node.ID)
		}
		chain := graph.Instances[node.InstanceID]
		if chain == nil {
			return nil, fmt.Errorf("node %s references unknown instance %s", node.ID, node.InstanceID)
		}
		if chain.Pool != nil && chain.Pool.PoolRole != "" {
			if err := validatePoolRoleStep(chain, node); err != nil {
				return nil, fmt.Errorf("node %s: %w", node.ID, err)
			}
		}
		switch node.Command {
		case string(domain.SIPCommandUpdateWANIP):
			if chain.Pool != nil {
				return nil, fmt.Errorf("node %s UpdateWANIP cannot update a Start Pool", node.ID)
			}
			ip, err := domain.ValidateWANIPUpdate(chain.Config, getStringField(node.Data, "wanIp", ""))
			if err != nil {
				return nil, fmt.Errorf("node %s UpdateWANIP: %w", node.ID, err)
			}
			node.Data["wanIp"] = ip.String()
		case string(domain.SIPCommandReferCall), string(domain.SIPCommandAcceptRefer):
			if chain.Pool != nil || chain.Config.LoopbackPeerID != "" || strings.TrimSpace(chain.Config.PBXHost) == "" {
				return nil, fmt.Errorf("node %s %s requires a single instance with a configured PBX", node.ID, node.Command)
			}
			node.Number = strings.TrimSpace(node.Number)
			if !dialString.MatchString(node.Number) {
				return nil, fmt.Errorf("node %s %s requires a dial string for the destination", node.ID, node.Command)
			}
			if node.Command == string(domain.SIPCommandReferCall) {
				node.ReferRecipient = strings.TrimSpace(node.ReferRecipient)
				if !dialString.MatchString(node.ReferRecipient) {
					return nil, fmt.Errorf("node %s ReferCall requires dial strings for the REFER recipient and destination", node.ID)
				}
			} else if chain.Config.Kind != "phone" || !chain.Config.RequiresRegisterProfile && (!chain.Config.RegisterAuth || strings.TrimSpace(chain.Config.AuthPassword) == "") {
				return nil, fmt.Errorf("node %s AcceptRefer requires a phone with SIP Digest credentials", node.ID)
			}
			if node.Timeout <= 0 {
				return nil, fmt.Errorf("node %s %s requires a positive timeout", node.ID, node.Command)
			}
		}
	}
	for _, chain := range graph.Instances {
		if chain.Config.WSPeerDN != "" {
			if err := validateWebSocketCall(graph, chain); err != nil {
				return nil, err
			}
		}
	}
	if err := validateValuePlaceholders(graph); err != nil {
		return nil, err
	}
	if _, err := graph.LoopbackEndpoints(); err != nil {
		return nil, err
	}
	for _, node := range graph.Nodes {
		if node.AfterSignalNodeID == "" {
			continue
		}
		send := graph.Nodes[node.AfterSignalNodeID]
		key := "afterSignalNodeId"
		valid := send != nil && (send.Command == string(domain.SIPCommandRinging) || send.Command == string(domain.SIPCommandReject))
		if strings.TrimSpace(getStringField(node.Data, key, "")) == "" {
			key = "afterDtmfNodeId"
			valid = send != nil && send.Command == string(domain.SIPCommandSendDTMF)
		}
		if !valid || send.InstanceID == node.InstanceID ||
			graph.Instances[send.InstanceID].Pool != nil || graph.Instances[node.InstanceID].Pool != nil {
			return nil, fmt.Errorf("node %s %s must reference a valid signal on a separate non-pool instance", node.ID, key)
		}
		send.TrackSignalStart = true
	}

	// 5. 검증: 인스턴스가 0개이면 에러
	if len(graph.Instances) == 0 {
		return nil, fmt.Errorf("no sipInstance nodes found")
	}

	return graph, nil
}

var (
	dialString = regexp.MustCompile(`^[0-9A-Za-z+*#._-]+$`)
	dtmfString = regexp.MustCompile(`^[0-9*#A-Da-d]+$`)
	singleDTMF = regexp.MustCompile(`^[0-9*#A-Da-d]$`)
)

func configureWebSocketServer(cfg *SipInstanceConfig, data map[string]any) error {
	for key, v := range data {
		switch key {
		case "label", "color", "dn", "wsPeerDn", "wsWebRTC", "register", "useCustomLocalEndpoint", "localIp", "localPort", "pbxTransport", "wsPath", "codecs":
		case "tlsCertFile", "tlsKeyFile":
			if !strings.EqualFold(cfg.PBXTransport, "wss") {
				return fmt.Errorf("TLS settings require WSS")
			}
		case "registerAuth", "srtp":
			if v != false {
				return fmt.Errorf("server cannot use %s", key)
			}
		default:
			return fmt.Errorf("unsupported WebSocket phone field %q", key)
		}
	}
	cfg.WSPeerDN, _ = data["wsPeerDn"].(string)
	if !isDigitsOnly(cfg.WSPeerDN) || !isDigitsOnly(getStringField(data, "dn", "")) {
		return fmt.Errorf("dn and wsPeerDn must be digit strings")
	}
	if data["register"] != false || data["useCustomLocalEndpoint"] != true || cfg.LocalIP != "127.0.0.1" || cfg.LocalPort == 0 {
		return fmt.Errorf("server requires register=false and a fixed 127.0.0.1 listener port")
	}
	cfg.PBXTransport = strings.ToUpper(strings.TrimSpace(cfg.PBXTransport))
	if !domain.IsWebSocketTransport(cfg.PBXTransport) {
		return fmt.Errorf("wsPeerDn requires WS or WSS")
	}
	if cfg.PBXTransport == "WSS" {
		for _, path := range []string{cfg.TLSCertFile, cfg.TLSKeyFile} {
			if strings.TrimSpace(path) == "" || strings.ContainsAny(path, "\r\n\x00") || strings.Contains(path, "-----BEGIN ") || strings.Contains(path, "://") {
				return fmt.Errorf("WSS requires local PEM certificate and key paths")
			}
		}
	}
	if value, exists := data["wsWebRTC"]; exists {
		var ok bool
		cfg.WSWebRTC, ok = value.(bool)
		if !ok {
			return fmt.Errorf("wsWebRTC must be a boolean")
		}
		if cfg.WSWebRTC {
			cfg.Codecs = []string{"PCMU"}
		}
	}
	return nil
}

func parseAudioSource(node *GraphNode) error {
	command := domain.SIPCommandType(node.Command)
	if raw, exists := node.Data["filePath"]; exists {
		var ok bool
		node.FilePath, ok = raw.(string)
		if !ok && (command == domain.SIPCommandPlayAudio || command == domain.SIPCommandRinging) {
			return fmt.Errorf("filePath must be a string")
		}
	}
	if raw, exists := node.Data["builtinAudio"]; exists {
		id, err := domain.ParseBuiltinAudio(command, raw)
		if err != nil {
			return err
		}
		if node.FilePath != "" {
			return fmt.Errorf("builtinAudio and filePath cannot be used together")
		}
		node.BuiltinAudio = id
	} else if command == domain.SIPCommandPlayAudio && strings.TrimSpace(node.FilePath) == "" {
		return fmt.Errorf("PlayAudio requires filePath or builtinAudio")
	}
	return nil
}

func validateWebSocketCall(graph *ExecutionGraph, chain *InstanceChain) error {
	if len(graph.Instances) != 1 || len(chain.StartNodes) != 1 {
		return fmt.Errorf("WebSocket server requires one phone and one call chain")
	}
	start := chain.StartNodes[0]
	if start.Command != string(domain.SIPCommandMakeCall) && start.Event != string(domain.SIPEventIncoming) {
		return fmt.Errorf("WebSocket server must start with MakeCall or Incoming")
	}
	for _, node := range graph.Nodes {
		if chain.Config.WSWebRTC {
			switch domain.SIPCommandType(node.Command) {
			case domain.SIPCommandPlayAudio, domain.SIPCommandSendDTMF, domain.SIPCommandHold, domain.SIPCommandRetrieve:
				return fmt.Errorf("node %s: %s requires plain RTP media", node.ID, node.Command)
			}
			if node.FilePath != "" || node.BuiltinAudio != "" || node.Data["measureRtp"] == true || node.Event == string(domain.SIPEventDTMFReceived) || node.Event == string(domain.SIPEventHeld) || node.Event == string(domain.SIPEventRetrieved) {
				return fmt.Errorf("node %s: WebRTC handset does not support plain RTP actions", node.ID)
			}
		}
		if node.TargetURI != "" || node.TransferTarget != "" || node.TargetHost != "" || node.TargetUser != "" || node.ReferRecipient != "" || node.Event == string(domain.SIPEventTransferred) {
			return fmt.Errorf("node %s: WebSocket server cannot redirect calls", node.ID)
		}
		switch domain.SIPCommandType(node.Command) {
		case domain.SIPCommandMakeCall:
			if node != start || node.Number != chain.Config.WSPeerDN {
				return fmt.Errorf("node %s: MakeCall must dial only wsPeerDn", node.ID)
			}
		case domain.SIPCommandBlindTransfer, domain.SIPCommandMuteTransfer, domain.SIPCommandReferCall, domain.SIPCommandAcceptRefer:
			return fmt.Errorf("node %s: WebSocket server cannot transfer calls", node.ID)
		}
		if node != start && node.Event == string(domain.SIPEventIncoming) || node.SuccessNext == start || node.FailureNext == start {
			return fmt.Errorf("node %s: WebSocket server supports one call", node.ID)
		}
	}
	return nil
}

func validateValuePlaceholders(graph *ExecutionGraph) error {
	check := func(owner, instanceID, field string, valid *regexp.Regexp, kind string) error {
		names := domain.PlaceholderNames(field)
		if len(names) == 0 {
			return nil
		}
		chain := graph.Instances[instanceID]
		if chain.Pool == nil || chain.Pool.Values == nil {
			return fmt.Errorf("%s uses {{%s}}, but %s has no values file", owner, names[0], instanceID)
		}
		table := chain.Pool.Values
		for _, name := range names {
			if !slices.Contains(table.Columns, name) {
				return fmt.Errorf("%s uses {{%s}}, but the values file has no column %q (columns: %s)",
					owner, name, name, strings.Join(table.Columns, ", "))
			}
		}
		for row := range table.Rows {
			switch expanded := domain.ExpandPlaceholders(field, table.Row(row)); {
			case expanded == "":
				return fmt.Errorf("values file row %d: %s %s is empty", row+1, owner, field)
			case !valid.MatchString(expanded):
				return fmt.Errorf("values file row %d: %s %s gives %q, which is not %s", row+1, owner, field, expanded, kind)
			}
		}
		return nil
	}
	const dial, dtmf = "a dial string", "DTMF (0-9, *, #, A-D)"
	for _, id := range slices.Sorted(maps.Keys(graph.Instances)) {
		if err := check(id+" caller number", id, graph.Instances[id].Config.ANI, dialString, dial); err != nil {
			return err
		}
	}
	for _, id := range slices.Sorted(maps.Keys(graph.Nodes)) {
		node := graph.Nodes[id]
		pool := graph.Instances[node.InstanceID].Pool
		if err := domain.ValidateSIPHeaderValues(node.SIPHeaders, pool); err != nil {
			return fmt.Errorf("node %s: %w", id, err)
		}
		if pool != nil && pool.Values != nil {
			for _, field := range []struct{ name, value string }{
				{"incomingNumber", node.IncomingNumber},
				{"calledNumber", node.CalledNumber},
			} {
				if len(domain.PlaceholderNames(field.value)) != 0 {
					pool.MaxConcurrency = 1
					if pool.ConcurrencyCalls > 1 {
						return fmt.Errorf("node %s %s uses per-row values; incoming matching requires pool %s concurrencyCall to be 1", id, field.name, node.InstanceID)
					}
					if pool.LoadPlan != nil {
						for i, stage := range pool.LoadPlan.Stages {
							if stage.Concurrent > 1 {
								return fmt.Errorf("node %s %s uses per-row values; pool %s loadPlan.stages[%d].concurrent must be 1", id, field.name, node.InstanceID, i)
							}
						}
					}
				}
			}
		}
		for _, field := range []struct {
			value string
			valid *regexp.Regexp
			kind  string
		}{
			{node.Number, dialString, dial}, {node.IncomingNumber, dialString, dial}, {node.CalledNumber, dialString, dial},
			{node.Digits, dtmfString, dtmf}, {node.ExpectedDigit, singleDTMF, "one DTMF digit (0-9, *, #, A-D)"},
		} {
			if err := check("node "+id, node.InstanceID, field.value, field.valid, field.kind); err != nil {
				return err
			}
		}
	}
	return nil
}

func normalizeStartSourceNodeType(nodeType string) string {
	switch nodeType {
	case "sipInstance", "phone":
		return "phone"
	case "startPool", "phonePool":
		return "phonePool"
	case "trunk":
		return "trunk"
	case "trunkPool":
		return "trunkPool"
	default:
		return ""
	}
}

func isStartSourceNodeType(nodeType string) bool {
	return nodeType == "phone" || nodeType == "trunk" || nodeType == "phonePool" || nodeType == "trunkPool"
}

func isPoolNodeType(nodeType string) bool {
	return nodeType == "phonePool" || nodeType == "trunkPool"
}

func instanceKindForNodeType(nodeType string) string {
	if nodeType == "trunk" || nodeType == "trunkPool" {
		return "trunk"
	}
	return "phone"
}

func claimInstanceDNs(dnToInstanceID map[string]string, instanceID string, dn string, poolConfig *StartPoolConfig) error {
	if poolConfig != nil {
		dns, err := expandDNRange(poolConfig.StartDN, poolConfig.EndDN)
		if err != nil {
			return err
		}
		for _, poolDN := range dns {
			if err := claimInstanceDN(dnToInstanceID, instanceID, poolDN); err != nil {
				return err
			}
		}
		return nil
	}

	return claimInstanceDN(dnToInstanceID, instanceID, dn)
}

func claimInstanceDN(dnToInstanceID map[string]string, instanceID string, dn string) error {
	trimmedDN := strings.TrimSpace(dn)
	if trimmedDN == "" {
		return nil
	}

	if existingID, exists := dnToInstanceID[trimmedDN]; exists && existingID != instanceID {
		return fmt.Errorf("duplicate DN %q for instances %s and %s", trimmedDN, existingID, instanceID)
	}
	dnToInstanceID[trimmedDN] = instanceID
	return nil
}

func FilterRunnableFlowData(flowData string) (string, error) {
	flow, err := executableFlow(flowData)
	if err != nil {
		return "", err
	}

	nodeByID := make(map[string]FlowNode, len(flow.Nodes))
	for _, node := range flow.Nodes {
		nodeByID[node.ID] = node
	}

	outgoingEdges := make(map[string][]FlowEdge)
	for _, edge := range flow.Edges {
		outgoingEdges[edge.Source] = append(outgoingEdges[edge.Source], edge)
	}

	includedNodeIDs := make(map[string]struct{})
	includedEdgeIDs := make(map[string]struct{})
	queue := make([]string, 0)

	for _, node := range flow.Nodes {
		if !isStartSourceNodeType(normalizeStartSourceNodeType(node.Type)) {
			continue
		}

		includedNodeIDs[node.ID] = struct{}{}
		queue = append(queue, node.ID)
	}

	for len(queue) > 0 {
		currentID := queue[0]
		queue = queue[1:]
		currentNode := nodeByID[currentID]

		for _, edge := range outgoingEdges[currentID] {
			targetNode, exists := nodeByID[edge.Target]
			if !exists {
				continue
			}

			allowTarget := false
			switch currentNode.Type {
			case "sipInstance", "startPool", "phone", "trunk", "phonePool", "trunkPool":
				allowTarget = targetNode.Type == "command" || targetNode.Type == "event"
			case "command", "event":
				allowTarget = targetNode.Type == "command" || targetNode.Type == "event"
			}

			if !allowTarget {
				continue
			}

			includedEdgeIDs[edge.ID] = struct{}{}
			if _, seen := includedNodeIDs[targetNode.ID]; seen {
				continue
			}

			includedNodeIDs[targetNode.ID] = struct{}{}
			queue = append(queue, targetNode.ID)
		}
	}

	filtered := FlowData{
		Nodes: make([]FlowNode, 0, len(includedNodeIDs)),
		Edges: make([]FlowEdge, 0, len(includedEdgeIDs)),
	}

	for _, node := range flow.Nodes {
		if _, ok := includedNodeIDs[node.ID]; ok {
			filtered.Nodes = append(filtered.Nodes, node)
		}
	}

	for _, edge := range flow.Edges {
		if _, ok := includedEdgeIDs[edge.ID]; ok {
			filtered.Edges = append(filtered.Edges, edge)
		}
	}

	payload, err := json.Marshal(filtered)
	if err != nil {
		return "", fmt.Errorf("failed to marshal filtered flowData: %w", err)
	}

	return string(payload), nil
}

func propagateInstanceIDs(graph *ExecutionGraph) error {
	const (
		visiting = 1
		done     = 2
	)
	state := make(map[*GraphNode]uint8, len(graph.Nodes))
	var visit func(*GraphNode, string) error
	visit = func(node *GraphNode, instanceID string) error {
		if node == nil {
			return nil
		}
		if node.InstanceID != "" && node.InstanceID != instanceID {
			return fmt.Errorf("node %s belongs to multiple sip instances (%s, %s)", node.ID, node.InstanceID, instanceID)
		}
		switch state[node] {
		case visiting:
			return fmt.Errorf("node %s contains a cycle", node.ID)
		case done:
			return nil
		}
		node.InstanceID = instanceID
		state[node] = visiting
		if err := visit(node.SuccessNext, instanceID); err != nil {
			return err
		}
		if err := visit(node.FailureNext, instanceID); err != nil {
			return err
		}
		state[node] = done
		return nil
	}
	for id, chain := range graph.Instances {
		for _, start := range chain.StartNodes {
			if err := visit(start, id); err != nil {
				return err
			}
		}
	}
	return nil
}

func applyTrunkIncomingANIDefaults(graph *ExecutionGraph) {
	if graph == nil {
		return
	}

	for _, node := range graph.Nodes {
		if node == nil || node.Type != "event" || node.Event != string(domain.SIPEventIncoming) {
			continue
		}
		if strings.TrimSpace(node.IncomingNumber) != "" {
			continue
		}
		if getStringField(node.Data, "matchMode", "") == domain.IncomingMatchModeAnyCaller {
			continue
		}

		instance := graph.Instances[node.InstanceID]
		if instance == nil || instance.Config.Kind != "trunk" {
			continue
		}

		ani := strings.TrimSpace(instance.Config.ANI)
		if ani == "" || len(domain.PlaceholderNames(ani)) != 0 {
			continue
		}

		node.IncomingNumber = ani
	}
}

// getStringField는 map[string]interface{}에서 안전하게 string 값을 추출한다
func getStringField(data map[string]interface{}, key, defaultVal string) string {
	if val, ok := data[key]; ok {
		if str, ok := val.(string); ok {
			return str
		}
	}
	return defaultVal
}

// getBoolField는 map[string]interface{}에서 안전하게 bool 값을 추출한다
func getBoolField(data map[string]interface{}, key string, defaultVal bool) bool {
	if val, ok := data[key]; ok {
		if b, ok := val.(bool); ok {
			return b
		}
	}
	return defaultVal
}

// getFloatField는 map[string]interface{}에서 안전하게 float64 값을 추출한다
func getFloatField(data map[string]interface{}, key string, defaultVal float64) float64 {
	if val, ok := data[key]; ok {
		if f, ok := val.(float64); ok {
			return f
		}
	}
	return defaultVal
}

func hasNonEmptyField(data map[string]interface{}, key string) bool {
	val, ok := data[key]
	if !ok || val == nil {
		return false
	}

	if str, ok := val.(string); ok {
		return strings.TrimSpace(str) != ""
	}

	return true
}

func getRequiredIntField(data map[string]interface{}, key string) (int, error) {
	val, ok := data[key]
	if !ok {
		return 0, fmt.Errorf("missing %s", key)
	}

	switch typed := val.(type) {
	case float64:
		if typed != float64(int(typed)) {
			return 0, fmt.Errorf("%s must be an integer", key)
		}
		return int(typed), nil
	case int:
		return typed, nil
	case string:
		trimmed := strings.TrimSpace(typed)
		if trimmed == "" {
			return 0, fmt.Errorf("%s must be an integer", key)
		}
		parsed, err := strconv.Atoi(trimmed)
		if err != nil {
			return 0, fmt.Errorf("%s must be an integer", key)
		}
		return parsed, nil
	default:
		return 0, fmt.Errorf("%s must be an integer", key)
	}
}

func validateDNRange(startDN, endDN string) error {
	if !isDigitsOnly(startDN) {
		return fmt.Errorf("startDn must be numeric")
	}
	if !isDigitsOnly(endDN) {
		return fmt.Errorf("endDn must be numeric")
	}

	start, err := strconv.Atoi(startDN)
	if err != nil {
		return fmt.Errorf("startDn must be numeric")
	}
	end, err := strconv.Atoi(endDN)
	if err != nil {
		return fmt.Errorf("endDn must be numeric")
	}
	if end == math.MaxInt {
		return fmt.Errorf("endDn exceeds the supported range")
	}
	if end < start {
		return fmt.Errorf("endDn must be greater than or equal to startDn")
	}
	if end-start >= maxStartPoolDNRange {
		return fmt.Errorf("start pool range is too large: maximum %d DNs", maxStartPoolDNRange)
	}
	return nil
}

func ValidateDNRange(startDN, endDN string) error {
	return validateDNRange(startDN, endDN)
}

func isDigitsOnly(value string) bool {
	if value == "" {
		return false
	}
	for _, r := range value {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func expandDNRange(startDN, endDN string) ([]string, error) {
	if err := validateDNRange(startDN, endDN); err != nil {
		return nil, err
	}

	start, _ := strconv.Atoi(startDN)
	end, _ := strconv.Atoi(endDN)
	width := len(startDN)

	dns := make([]string, 0, end-start+1)
	for current := start; current <= end; current++ {
		dns = append(dns, fmt.Sprintf("%0*d", width, current))
	}
	return dns, nil
}

func ExpandDNRange(startDN, endDN string) ([]string, error) {
	return expandDNRange(startDN, endDN)
}

// getStringArrayField는 map[string]interface{}에서 안전하게 []string 값을 추출한다
func getStringArrayField(data map[string]interface{}, key string, defaultVal []string) []string {
	if val, ok := data[key]; ok {
		if arr, ok := val.([]interface{}); ok {
			result := make([]string, 0, len(arr))
			for _, v := range arr {
				if s, ok := v.(string); ok {
					result = append(result, s)
				}
			}
			if len(result) > 0 {
				return result
			}
		}
	}
	return defaultVal
}
