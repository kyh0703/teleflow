package templates

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
)

const (
	LocalDTMF         = "local-dtmf"
	LocalTransfer     = "local-transfer"
	LocalHoldResume   = "local-hold-resume"
	LocalPRACK        = "local-prack"
	LocalSessionTimer = "local-session-timer"
	IVRHandoff        = "ivr-handoff"
	TrunkLoad         = "trunk-load"
	BusyFailover      = "busy-failover"
	NoAnswerFailover  = "no-answer-failover"
	WSIncoming        = "ws-incoming"
	WSOutgoing        = "ws-outgoing"
	PBXIncoming       = "pbx-incoming"
	PBXOutgoing       = "pbx-outgoing"

	loopbackHost = "127.0.0.1"
	localAudio   = "local-audio"
	sendDTMFID   = "send-dtmf"
)

var (
	digitsOnly = regexp.MustCompile(`^[0-9]+$`)
	dialNumber = regexp.MustCompile(`^[0-9A-Za-z*#+._-]+$`)
)

type Request struct {
	Kind                string `json:"kind"`
	Name                string `json:"name"`
	PBXHost             string `json:"pbxHost,omitempty"`
	PBXPort             int    `json:"pbxPort,omitempty"`
	Transport           string `json:"transport,omitempty"`
	WSPath              string `json:"wsPath,omitempty"`
	LocalPort           int    `json:"localPort,omitempty"`
	WSPeerDN            string `json:"wsPeerDn,omitempty"`
	WSWebRTC            bool   `json:"wsWebRTC,omitempty"`
	TLSServerName       string `json:"tlsServerName,omitempty"`
	TLSCAFile           string `json:"tlsCaFile,omitempty"`
	TLSCertFile         string `json:"tlsCertFile,omitempty"`
	TLSKeyFile          string `json:"tlsKeyFile,omitempty"`
	SRTP                bool   `json:"srtp,omitempty"`
	TargetNumber        string `json:"targetNumber,omitempty"`
	Extension           string `json:"extension,omitempty"`
	CallerNumber        string `json:"callerNumber,omitempty"`
	Digit               string `json:"digit,omitempty"`
	DTMFMode            string `json:"dtmfMode,omitempty"`
	AuthID              string `json:"authId,omitempty"`
	AuthPassword        string `json:"authPassword,omitempty"`
	RegisterAuth        bool   `json:"registerAuth,omitempty"`
	PrimaryExtension    string `json:"primaryExtension,omitempty"`
	PrimaryRegisterAuth bool   `json:"primaryRegisterAuth,omitempty"`
	RingSeconds         *int   `json:"ringSeconds,omitempty"`
	CPS                 int    `json:"cps,omitempty"`
	Concurrency         int    `json:"concurrency,omitempty"`
	TotalCalls          int    `json:"totalCalls,omitempty"`
	AudioPath           string `json:"audioPath,omitempty"`
	BuiltinAudio        string `json:"builtinAudio,omitempty"`
	RecordAudio         bool   `json:"recordAudio,omitempty"`
	TransferTargetPort  int    `json:"-"`
	SessionExpires      int    `json:"sessionExpires,omitempty"`
	SessionMinSE        int    `json:"sessionMinSE,omitempty"`
	SkipSessionRefresh  bool   `json:"skipSessionRefresh,omitempty"`

	PBXInstanceID           string `json:"pbxInstanceId,omitempty"`
	RegisterIntervalSeconds int    `json:"registerIntervalSeconds,omitempty"`
	CallDurationSeconds     *int   `json:"callDurationSeconds,omitempty"`
	WaitForPeerHangup       bool   `json:"waitForPeerHangup,omitempty"`
	MeasureRTP              *bool  `json:"measureRtp,omitempty"`
	WarnRTP                 *bool  `json:"warnRtp,omitempty"`
	NATBindIP               string `json:"natBindIp,omitempty"`
	NATSIPIP                string `json:"natSipIp,omitempty"`
	NATSIPPort              string `json:"natSipPort,omitempty"`
	NATMediaIP              string `json:"natMediaIp,omitempty"`
	NATSymmetricRTP         bool   `json:"natSymmetricRtp,omitempty"`

	RegistrationPolicy               string `json:"registrationPolicy,omitempty"`
	SecondaryHost                    string `json:"secondaryHost,omitempty"`
	SecondaryPort                    int    `json:"secondaryPort,omitempty"`
	SecondaryRegisterIntervalSeconds int    `json:"secondaryRegisterIntervalSeconds,omitempty"`
	ManualFailback                   bool   `json:"manualFailback,omitempty"`

	MonitorEnabled                bool   `json:"monitorEnabled,omitempty"`
	MonitorIntervalSeconds        int    `json:"monitorIntervalSeconds,omitempty"`
	MonitorFailureLimit           int    `json:"monitorFailureLimit,omitempty"`
	SessionRefreshMethod          string `json:"sessionRefreshMethod,omitempty"`
	SessionRefreshIntervalSeconds int    `json:"sessionRefreshIntervalSeconds,omitempty"`

	localPeers bool
}

type Scenario struct {
	Name     string
	FlowData string
}

type flowGraph struct {
	Nodes []flowNode `json:"nodes"`
	Edges []flowEdge `json:"edges"`
}

type flowPosition struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type flowNode struct {
	ID       string         `json:"id"`
	Type     string         `json:"type"`
	Position flowPosition   `json:"position"`
	Data     map[string]any `json:"data"`
}

type flowEdge struct {
	ID           string       `json:"id"`
	Source       string       `json:"source"`
	Target       string       `json:"target"`
	Type         string       `json:"type"`
	SourceHandle string       `json:"sourceHandle"`
	TargetHandle string       `json:"targetHandle"`
	Data         flowEdgeData `json:"data"`
}

type flowEdgeData struct {
	BranchType string `json:"branchType"`
}

func Build(request Request, loopbackPort int) (Scenario, error) {
	if request.AuthID != "" || request.AuthPassword != "" {
		return Scenario{}, fmt.Errorf("saved templates cannot include inline authId or authPassword")
	}
	if (request.RegisterAuth || request.PrimaryRegisterAuth) &&
		request.Kind != PBXIncoming && request.Kind != PBXOutgoing && request.Kind != IVRHandoff &&
		request.Kind != BusyFailover && request.Kind != NoAnswerFailover {
		return Scenario{}, fmt.Errorf("registerAuth is only supported for registered phones")
	}
	if request.PrimaryRegisterAuth && request.Kind != BusyFailover && request.Kind != NoAnswerFailover {
		return Scenario{}, fmt.Errorf("primaryRegisterAuth is only supported for failover templates")
	}
	request.Name = strings.TrimSpace(request.Name)
	if request.Name == "" {
		return Scenario{}, fmt.Errorf("name is required")
	}
	if request.Kind != PBXIncoming && request.Kind != PBXOutgoing &&
		(request.Kind != TrunkLoad && (request.CallDurationSeconds != nil || request.MeasureRTP != nil || request.BuiltinAudio != "") ||
			request.WaitForPeerHangup || request.WarnRTP != nil || request.RecordAudio ||
			request.MonitorEnabled || request.MonitorIntervalSeconds != 0 || request.MonitorFailureLimit != 0 ||
			request.SessionRefreshMethod != "" || request.SessionRefreshIntervalSeconds != 0 ||
			request.RegistrationPolicy != "" || request.SecondaryHost != "" || request.SecondaryPort != 0 || request.SecondaryRegisterIntervalSeconds != 0 || request.ManualFailback) {
		return Scenario{}, fmt.Errorf("registration policy, monitoring, session refresh, call duration, recording, voice and RTP settings require a registered PBX call")
	}

	var graph flowGraph
	var err error
	switch request.Kind {
	case PBXIncoming, PBXOutgoing:
		graph, err = buildRegisteredPBX(request, 0)
	case WSIncoming, WSOutgoing:
		graph, err = buildWebSocketServer(request)
	case localAudio:
		graph, err = buildLocalAudio(request)
	case LocalDTMF:
		graph, err = buildLocalDTMF(request, loopbackPort)
	case LocalTransfer:
		graph, err = buildLocalTransfer(request, loopbackPort)
	case LocalHoldResume:
		graph, err = buildLocalHoldResume(request, loopbackPort)
	case LocalPRACK:
		graph, err = buildLocalPRACK(request, loopbackPort)
	case LocalSessionTimer:
		graph, err = buildLocalSessionTimer(request, loopbackPort)
	case IVRHandoff:
		graph, err = buildIVRHandoff(request)
	case TrunkLoad:
		graph, err = buildTrunkLoad(request)
	case BusyFailover, NoAnswerFailover:
		graph, err = buildFailover(request)
	default:
		return Scenario{}, fmt.Errorf("unknown scenario template kind %q", request.Kind)
	}
	if err != nil {
		return Scenario{}, err
	}

	return compileTemplate(request.Name, graph)
}

func BuildPhone(request Request) (Scenario, error) {
	if request.RegisterAuth || request.PrimaryRegisterAuth {
		return Scenario{}, fmt.Errorf("phone sessions cannot select saved REGISTER profiles")
	}
	if request.Kind != PBXIncoming && request.Kind != PBXOutgoing {
		return Scenario{}, fmt.Errorf("phone sessions require a registered PBX call")
	}
	request.Name = strings.TrimSpace(request.Name)
	if request.Name == "" {
		return Scenario{}, fmt.Errorf("name is required")
	}
	graph, err := buildRegisteredPBX(request, 0)
	if err != nil {
		return Scenario{}, err
	}
	return compileTemplate(request.Name, graph)
}

func compileTemplate(name string, graph flowGraph) (Scenario, error) {
	payload, err := json.Marshal(graph)
	if err != nil {
		return Scenario{}, fmt.Errorf("encode starter scenario: %w", err)
	}
	flowData := string(payload)
	if _, err := compiler.ParseScenario(flowData); err != nil {
		return Scenario{}, fmt.Errorf("compile starter scenario: %w", err)
	}
	return Scenario{Name: name, FlowData: flowData}, nil
}

func buildWebSocketServer(r Request) (flowGraph, error) {
	if r.PBXInstanceID != "" || r.RegisterIntervalSeconds != 0 || r.NATBindIP != "" || r.NATSIPIP != "" || r.NATSIPPort != "" || r.NATMediaIP != "" || r.NATSymmetricRTP ||
		r.PBXHost != "" || r.PBXPort != 0 || r.AuthID != "" || r.AuthPassword != "" || r.SRTP ||
		r.TLSCAFile != "" || r.TLSServerName != "" || r.TargetNumber != "" || r.CallerNumber != "" ||
		r.PrimaryExtension != "" || r.RegisterAuth || r.PrimaryRegisterAuth || r.CPS != 0 || r.TotalCalls != 0 || r.Concurrency != 0 {
		return flowGraph{}, fmt.Errorf("WebSocket handset scenarios cannot use remote PBX, credentials, SDES, or pool settings")
	}
	phone := flowNode{ID: "ws-phone", Type: "phone", Data: map[string]any{
		"label": "WebSocket · " + r.Extension, "color": "#14b8a6", "dn": r.Extension, "register": false,
		"wsPeerDn": r.WSPeerDN, "wsWebRTC": r.WSWebRTC, "codecs": []string{"PCMU"},
		"useCustomLocalEndpoint": true, "localIp": loopbackHost, "localPort": strconv.Itoa(r.LocalPort),
		"pbxTransport": strings.ToUpper(strings.TrimSpace(r.Transport)), "wsPath": r.WSPath,
	}}
	if r.TLSCertFile != "" || r.TLSKeyFile != "" {
		phone.Data["tlsCertFile"], phone.Data["tlsKeyFile"] = r.TLSCertFile, r.TLSKeyFile
	}
	return singlePhoneCall(phone, r.Kind, r.WSPeerDN, phoneCallSettings{durationSeconds: 1}), nil
}

type phoneCallSettings struct {
	audioPath, builtinAudio string
	recordAudio             bool
	waitForPeerHangup       bool
	durationSeconds         int
	measureRTP              bool
	warnRTP                 bool
}

func singlePhoneCall(phone flowNode, kind, number string, settings phoneCallSettings) flowGraph {
	var graph flowGraph
	var chain []flowNode
	callData := make(map[string]any)
	isPBX := kind == PBXIncoming || kind == PBXOutgoing
	if settings.recordAudio {
		callData["recordAudio"] = true
	}
	if isPBX && !settings.warnRTP {
		callData["warnRtp"] = false
	}
	if kind == WSIncoming || kind == PBXIncoming {
		label := "Wait for handset call"
		var match map[string]any
		if kind == PBXIncoming {
			label = "Wait for incoming call"
			match = map[string]any{"matchMode": "any_caller"}
		}
		callData["answerTrigger"] = "immediate"
		chain = []flowNode{phone,
			event("incoming", domain.SIPEventIncoming, label, 30000, match),
			command("ring", domain.SIPCommandRinging, "Ring", nil),
			command("answer", domain.SIPCommandAnswer, "Answer", callData)}
	} else {
		dial, connected := "Call registered handset", "Wait for handset answer"
		if kind == PBXOutgoing {
			dial, connected = "Dial through PBX", "Wait for answer"
		}
		callData["number"], callData["timeout"] = number, 30000
		chain = []flowNode{phone,
			command("dial", domain.SIPCommandMakeCall, dial, callData),
			event("connected", domain.SIPEventConnected, connected, 30000, nil)}
	}
	if settings.audioPath != "" || settings.builtinAudio != "" {
		data := map[string]any{"measureRtp": settings.measureRTP}
		if settings.builtinAudio != "" {
			data["builtinAudio"] = settings.builtinAudio
		} else {
			data["filePath"] = settings.audioPath
		}
		if settings.waitForPeerHangup {
			data["playbackMode"] = domain.PlaybackUntilBYE
		} else {
			data["playbackMode"], data["timeout"] = domain.PlaybackLoop, settings.durationSeconds*1000
		}
		chain = append(chain, command("hold-call", domain.SIPCommandPlayAudio, "Play audio", data))
	} else if settings.waitForPeerHangup {
		chain = append(chain, flowNode{ID: "hold-call", Type: "event", Data: map[string]any{
			"event": string(domain.SIPEventDisconnected), "label": "Wait for peer BYE",
			"waitForPeerHangup": true, "measureRtp": settings.measureRTP,
		}})
	} else {
		hold := event("hold-call", domain.SIPEventTimeout, "Keep call open", settings.durationSeconds*1000, nil)
		if isPBX {
			hold.Data["measureRtp"] = settings.measureRTP
		}
		chain = append(chain, hold)
	}
	if !settings.waitForPeerHangup {
		chain = append(chain, command("release", domain.SIPCommandRelease, "Hang up", nil))
	}
	graph.addChainWithSpacing(0, 400, chain...)
	return graph
}

func buildLocalDTMF(request Request, loopbackPort int) (flowGraph, error) {
	if !request.localPeers && (loopbackPort < 1 || loopbackPort > 65535) {
		return flowGraph{}, fmt.Errorf("loopback port must be between 1 and 65535")
	}
	mode, err := dtmfMode(request.DTMFMode)
	if err != nil {
		return flowGraph{}, err
	}

	request.PBXHost, request.PBXPort, request.Transport = loopbackHost, loopbackPort, "udp"
	caller := endpoint("caller-trunk", "trunk", "Loopback caller · 100", "#3b82f6", request)
	caller.Data["ani"] = "100"
	receiver := endpoint("receiver-trunk", "trunk", "Loopback receiver · 200", "#14b8a6", request)
	configureLocalEndpoint(caller, request.localPeers, receiver.ID, 0)
	configureLocalEndpoint(receiver, request.localPeers, "", loopbackPort)

	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-receiver", domain.SIPCommandMakeCall, "Dial loopback receiver", map[string]any{"number": "200"}),
		event("caller-connected", domain.SIPEventConnected, "Caller connected", 5000, nil),
		command(sendDTMFID, domain.SIPCommandSendDTMF, "Caller sends 1", map[string]any{"digits": "1", "dtmfMode": mode}),
		event("caller-receives-reply", domain.SIPEventDTMFReceived, "Caller receives #", 5000, map[string]any{"expectedDigit": "#", "dtmfMode": mode}),
		event("finish-dtmf", domain.SIPEventTimeout, "Allow final DTMF frames", 180, nil),
		command("caller-release", domain.SIPCommandRelease, "Caller hangs up", nil),
	)
	graph.addChain(260, receiver,
		event("receiver-incoming", domain.SIPEventIncoming, "Incoming loopback call", 5000, map[string]any{"matchMode": "caller_number", "number": "100"}),
		command("receiver-answer", domain.SIPCommandAnswer, "Receiver answers", nil),
		event("receiver-receives-digit", domain.SIPEventDTMFReceived, "Receiver receives 1", 5000, map[string]any{"expectedDigit": "1", "dtmfMode": mode}),
		command("receiver-sends-reply", domain.SIPCommandSendDTMF, "Receiver replies #", map[string]any{"digits": "#", "dtmfMode": mode}),
		event("receiver-disconnected", domain.SIPEventDisconnected, "Receiver sees caller hang up", 5000, nil),
	)
	return graph, nil
}

func buildIVRHandoff(request Request) (flowGraph, error) {
	if err := validatePBXCall(&request); err != nil {
		return flowGraph{}, err
	}
	request.Extension = strings.TrimSpace(request.Extension)
	if !digitsOnly.MatchString(request.Extension) {
		return flowGraph{}, fmt.Errorf("extension must contain only digits")
	}
	request.Digit = strings.ToUpper(strings.TrimSpace(request.Digit))
	if len(request.Digit) != 1 || !strings.Contains("0123456789ABCD*#", request.Digit) {
		return flowGraph{}, fmt.Errorf("digit must be one DTMF digit (0-9, A-D, *, or #)")
	}
	mode, err := dtmfMode(request.DTMFMode)
	if err != nil {
		return flowGraph{}, err
	}
	caller := endpoint("caller-trunk", "trunk", "IVR caller trunk", "#3b82f6", request)
	caller.Data["ani"] = request.CallerNumber
	receiver := registeredPhone("receiver-phone", "Handoff destination", "#14b8a6", request, request.Extension, request.RegisterAuth)

	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-ivr", domain.SIPCommandMakeCall, "Dial IVR access number", map[string]any{"number": request.TargetNumber}),
		event("caller-connected", domain.SIPEventConnected, "IVR answers", 10000, nil),
		event("wait-for-prompt", domain.SIPEventTimeout, "Allow IVR prompt to start", 1000, nil),
		command(sendDTMFID, domain.SIPCommandSendDTMF, "Select IVR menu option", map[string]any{"digits": request.Digit, "dtmfMode": mode}),
		event("caller-disconnected", domain.SIPEventDisconnected, "Wait for PBX to release the caller", 30000, nil),
	)
	graph.addChain(260, receiver,
		event("handoff-incoming", domain.SIPEventIncoming, "Wait for handoff to extension", 30000, map[string]any{
			"matchMode": "any_caller", "calledNumber": request.Extension, "afterDtmfNodeId": sendDTMFID,
		}),
		command("handoff-answer", domain.SIPCommandAnswer, "Destination answers", nil),
		command("handoff-release", domain.SIPCommandRelease, "Destination hangs up", nil),
	)
	return graph, nil
}

func buildTrunkLoad(request Request) (flowGraph, error) {
	if err := validatePBXCall(&request); err != nil {
		return flowGraph{}, err
	}
	if request.CPS < 0 {
		return flowGraph{}, fmt.Errorf("cps must be positive")
	}
	if request.Concurrency < 0 || request.Concurrency > domain.MaxStartPoolConcurrency {
		return flowGraph{}, fmt.Errorf("concurrency must be between 1 and %d", domain.MaxStartPoolConcurrency)
	}
	if request.TotalCalls < 0 || request.TotalCalls > domain.MaxStartPoolCalls {
		return flowGraph{}, fmt.Errorf("totalCalls must be between 1 and %d", domain.MaxStartPoolCalls)
	}
	if request.CPS == 0 {
		request.CPS = 2
	}
	if request.Concurrency == 0 {
		request.Concurrency = 2
	}
	if request.TotalCalls == 0 {
		request.TotalCalls = 10
	}

	pool := endpoint("trunk-pool", "trunkPool", "Lab trunk load", "#3b82f6", request)
	pool.Data["ani"] = request.CallerNumber
	pool.Data["cps"] = request.CPS
	pool.Data["concurrencyCall"] = request.Concurrency
	pool.Data["maxCall"] = request.TotalCalls
	pool.Data["continueOnCallFailure"] = true

	seconds := 1
	if request.CallDurationSeconds != nil {
		seconds = *request.CallDurationSeconds
		if seconds < 1 || seconds > 86400 {
			return flowGraph{}, fmt.Errorf("callDurationSeconds must be between 1 and 86400")
		}
	}
	measure := request.MeasureRTP != nil && *request.MeasureRTP
	hold := event("hold-connected-call", domain.SIPEventTimeout, "Keep call open", seconds*1000, map[string]any{"measureRtp": measure})
	if request.AudioPath != "" || request.BuiltinAudio != "" {
		audio := map[string]any{"measureRtp": measure, "timeout": seconds * 1000, "playbackMode": domain.PlaybackLoop}
		if request.AudioPath != "" {
			if request.BuiltinAudio != "" {
				return flowGraph{}, fmt.Errorf("choose either builtinAudio or audioPath")
			}
			path, err := localTestAudioFile(request.AudioPath)
			if err != nil {
				return flowGraph{}, err
			}
			audio["filePath"] = path
		} else {
			audio["builtinAudio"] = request.BuiltinAudio
		}
		hold = command("hold-connected-call", domain.SIPCommandPlayAudio, "Play audio", audio)
	}
	var graph flowGraph
	graph.addChain(0, pool,
		command("dial-target", domain.SIPCommandMakeCall, "Dial test destination", map[string]any{"number": request.TargetNumber}),
		event("call-connected", domain.SIPEventConnected, "Wait for answer", 10000, nil),
		hold,
		command("release-target", domain.SIPCommandRelease, "Hang up", nil),
	)
	return graph, nil
}

func buildFailover(request Request) (flowGraph, error) {
	if err := validatePBXCall(&request); err != nil {
		return flowGraph{}, err
	}
	request.PrimaryExtension = strings.TrimSpace(request.PrimaryExtension)
	if !digitsOnly.MatchString(request.PrimaryExtension) {
		return flowGraph{}, fmt.Errorf("primaryExtension must contain only digits")
	}
	request.Extension = strings.TrimSpace(request.Extension)
	if !digitsOnly.MatchString(request.Extension) {
		return flowGraph{}, fmt.Errorf("extension must contain only digits")
	}
	if request.PrimaryExtension == request.Extension {
		return flowGraph{}, fmt.Errorf("primaryExtension and extension must be distinct")
	}
	ringSeconds := 5
	if request.RingSeconds != nil {
		ringSeconds = *request.RingSeconds
		if ringSeconds < 1 || ringSeconds > 60 {
			return flowGraph{}, fmt.Errorf("ringSeconds must be between 1 and 60")
		}
	}
	noAnswer := request.Kind == NoAnswerFailover
	ringMillis := 0
	if noAnswer {
		ringMillis = ringSeconds * 1000
	}
	pendingTimeout := 30000 + ringMillis
	const primarySignalID = "primary-signal"

	caller := endpoint("caller-trunk", "trunk", "Failover caller trunk", "#3b82f6", request)
	caller.Data["ani"] = request.CallerNumber
	primary := registeredPhone("primary-phone", "Primary destination", "#f59e0b", request, request.PrimaryExtension, request.PrimaryRegisterAuth)
	backup := registeredPhone("backup-phone", "Backup destination", "#14b8a6", request, request.Extension, request.RegisterAuth)

	var graph flowGraph
	graph.addChain(0, caller,
		command("dial-target", domain.SIPCommandMakeCall, "Dial PBX route", map[string]any{"number": request.TargetNumber}),
		event("caller-connected", domain.SIPEventConnected, "Wait for backup to answer", 10000+ringMillis, nil),
		event("caller-disconnected", domain.SIPEventDisconnected, "Wait for PBX to release the caller", 30000, nil),
	)
	primaryIncoming := event("primary-incoming", domain.SIPEventIncoming, "Wait for PBX to call the primary", pendingTimeout, map[string]any{
		"matchMode": "any_caller", "calledNumber": request.PrimaryExtension,
	})
	backupMatch := map[string]any{
		"matchMode": "any_caller", "calledNumber": request.Extension, "afterSignalNodeId": primarySignalID,
	}
	if noAnswer {
		graph.addChain(260, primary, primaryIncoming,
			command(primarySignalID, domain.SIPCommandRinging, "Primary rings without answering", nil),
			event("primary-cancelled", domain.SIPEventDisconnected, "Wait for PBX SIP CANCEL", pendingTimeout, map[string]any{"requireCancel": true}),
		)
		backupMatch["minSignalDelayMs"] = ringMillis
	} else {
		graph.addChain(260, primary, primaryIncoming,
			command(primarySignalID, domain.SIPCommandReject, "Primary rejects with 486 Busy Here", map[string]any{"responseCode": 486}),
		)
	}
	graph.addChain(520, backup,
		event("backup-incoming", domain.SIPEventIncoming, "Wait for PBX to call the backup", pendingTimeout, backupMatch),
		command("backup-answer", domain.SIPCommandAnswer, "Backup answers", nil),
		command("backup-release", domain.SIPCommandRelease, "Backup hangs up", nil),
	)
	return graph, nil
}

func validatePBXCall(request *Request) error {
	if err := validatePBXConnection(request); err != nil {
		return err
	}
	request.CallerNumber = strings.TrimSpace(request.CallerNumber)
	if !digitsOnly.MatchString(request.CallerNumber) {
		return fmt.Errorf("callerNumber must contain only digits")
	}
	return validateDialTarget(request)
}

func validateDialTarget(request *Request) error {
	request.TargetNumber = strings.TrimSpace(request.TargetNumber)
	if !dialNumber.MatchString(request.TargetNumber) {
		return fmt.Errorf("targetNumber must be a dial number or SIP user without a host or scheme")
	}
	return nil
}

func validatePBXConnection(request *Request) error {
	request.PBXHost = strings.TrimSpace(request.PBXHost)
	if !domain.ValidPBXHost(request.PBXHost) {
		return fmt.Errorf("pbxHost must be an IPv4 address or hostname without a port or scheme")
	}
	request.Transport = strings.ToLower(strings.TrimSpace(request.Transport))
	if request.Transport == "" {
		request.Transport = "udp"
	}
	cfg := domain.SipInstanceConfig{
		PBXTransport: request.Transport, WSPath: request.WSPath, SRTP: request.SRTP,
		TLSCertFile: request.TLSCertFile, TLSKeyFile: request.TLSKeyFile, TLSCAFile: request.TLSCAFile, TLSServerName: request.TLSServerName,
	}
	defaultPort, err := cfg.NormalizePBXTransport()
	if err != nil {
		return err
	}
	request.WSPath = cfg.WSPath
	if request.PBXPort == 0 {
		request.PBXPort = defaultPort
	} else if request.PBXPort < 1 || request.PBXPort > 65535 {
		return fmt.Errorf("pbxPort must be between 1 and 65535")
	}
	return nil
}

func dtmfMode(input string) (domain.DTMFMode, error) {
	mode := domain.DTMFMode(strings.TrimSpace(input))
	switch mode {
	case "":
		return domain.DTMFRTP, nil
	case domain.DTMFRTP, domain.DTMFInband, domain.DTMFSIPInfo:
		return mode, nil
	default:
		return "", fmt.Errorf("dtmfMode must be rtp, inband, or sip-info")
	}
}

func endpoint(id, kind, label, color string, request Request) flowNode {
	data := map[string]any{
		"label": label, "color": color, "register": kind == "phone",
		"pbxHost": request.PBXHost, "pbxPort": strconv.Itoa(request.PBXPort),
		"pbxTransport": strings.ToUpper(request.Transport),
	}
	if domain.IsWebSocketTransport(request.Transport) {
		data["wsPath"] = request.WSPath
	}
	if request.Transport == "tls" || request.Transport == "wss" {
		data["tlsServerName"] = request.TLSServerName
		data["tlsCaFile"] = request.TLSCAFile
		data["tlsCertFile"] = request.TLSCertFile
		data["tlsKeyFile"] = request.TLSKeyFile
		data["srtp"] = request.SRTP
	}
	return flowNode{ID: id, Type: kind, Data: data}
}

func localTestSIPPair(request Request, port int) (flowNode, flowNode, error) {
	if !request.localPeers && (port < 1 || port > 65535) {
		return flowNode{}, flowNode{}, fmt.Errorf("loopback port must be between 1 and 65535")
	}
	request.PBXHost, request.PBXPort, request.Transport = loopbackHost, port, "udp"
	caller := endpoint("caller", "trunk", "Caller · 100", "#3b82f6", request)
	caller.Data["ani"] = "100"
	caller.Data["codecs"] = []string{"PCMU"}
	receiver := endpoint("receiver", "trunk", "Receiver · 200", "#14b8a6", request)
	configureLocalEndpoint(caller, request.localPeers, receiver.ID, 0)
	configureLocalEndpoint(receiver, request.localPeers, "", port)
	receiver.Data["codecs"] = []string{"PCMU"}
	return caller, receiver, nil
}

func configureLocalEndpoint(node flowNode, dynamic bool, peerID string, port int) {
	if dynamic {
		delete(node.Data, "pbxPort")
		if peerID != "" {
			node.Data["loopbackPeerId"] = peerID
		}
		return
	}
	if port > 0 {
		node.Data["useCustomLocalEndpoint"] = true
		node.Data["localIp"] = loopbackHost
		node.Data["localPort"] = strconv.Itoa(port)
	}
}

func registeredPhone(id, label, color string, request Request, dn string, registerAuth bool) flowNode {
	phone := endpoint(id, "phone", label+" · "+dn, color, request)
	phone.Data["dn"] = dn
	if registerAuth {
		phone.Data["registerAuth"] = true
	}
	return phone
}

func command(id string, command domain.SIPCommandType, label string, data map[string]any) flowNode {
	if data == nil {
		data = make(map[string]any, 2)
	}
	data["label"] = label
	data["command"] = string(command)
	return flowNode{ID: id, Type: "command", Data: data}
}

func event(id string, event domain.SIPEventType, label string, timeout int, data map[string]any) flowNode {
	if data == nil {
		data = make(map[string]any, 3)
	}
	data["label"] = label
	data["event"] = string(event)
	data["timeout"] = timeout
	return flowNode{ID: id, Type: "event", Data: data}
}

func (g *flowGraph) addChain(y int, nodes ...flowNode) {
	g.addChainWithSpacing(y, 320, nodes...)
}

func (g *flowGraph) addChainWithSpacing(y, spacing int, nodes ...flowNode) {
	for i, node := range nodes {
		node.Position = flowPosition{X: i * spacing, Y: y}
		g.Nodes = append(g.Nodes, node)
		if i == 0 {
			continue
		}
		source := nodes[i-1].ID
		g.Edges = append(g.Edges, flowEdge{
			ID: source + "-" + node.ID, Source: source, Target: node.ID,
			Type: "branch", SourceHandle: "source", TargetHandle: "target",
			Data: flowEdgeData{BranchType: "success"},
		})
	}
}
