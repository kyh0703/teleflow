package cibundle

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"strconv"
	"strings"
	"unicode"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/domain"
)

type portableFlow struct {
	Nodes []portableNode `json:"nodes"`
	Edges []portableEdge `json:"edges"`
}

type portableNode struct {
	ID           string         `json:"id"`
	Type         string         `json:"type"`
	Data         map[string]any `json:"data"`
	RunnerInputs []string       `json:"runnerInputs,omitempty"`
}

type portableEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
	Branch string `json:"branch,omitempty"`
}

func projectTopology(source domain.FlowData) portableFlow {
	flow := portableFlow{Nodes: make([]portableNode, len(source.Nodes)), Edges: make([]portableEdge, len(source.Edges))}
	for i, node := range source.Nodes {
		flow.Nodes[i] = portableNode{ID: node.ID, Type: node.Type}
	}
	for i, edge := range source.Edges {
		flow.Edges[i] = portableEdge{Source: edge.Source, Target: edge.Target}
		if edge.SourceHandle == "failure" || edge.Data["branchType"] == "failure" {
			flow.Edges[i].Branch = "failure"
		}
	}
	return flow
}

func (f portableFlow) compilerFlow(inputs []input) domain.FlowData {
	flow := domain.FlowData{Nodes: make([]domain.FlowNode, len(f.Nodes)), Edges: make([]domain.FlowEdge, len(f.Edges))}
	for i, node := range f.Nodes {
		flow.Nodes[i] = domain.FlowNode{ID: node.ID, Type: node.Type, Data: node.Data}
	}
	for i, edge := range f.Edges {
		flow.Edges[i] = domain.FlowEdge{ID: strconv.Itoa(i + 1), Source: edge.Source, Target: edge.Target, SourceHandle: edge.Branch}
	}
	var cloned []bool
	if len(inputs) != 0 {
		cloned = make([]bool, len(f.Nodes))
	}
	for _, input := range inputs {
		i := input.Node - 1
		if !cloned[i] {
			flow.Nodes[i].Data = maps.Clone(flow.Nodes[i].Data)
			if flow.Nodes[i].Data == nil {
				flow.Nodes[i].Data = make(map[string]any)
			}
			cloned[i] = true
		}
	}
	return flow
}

func (f portableFlow) validateTopology() error {
	index := make(map[string]int, len(f.Nodes))
	starts := make([]int, 0)
	for i, node := range f.Nodes {
		if strings.TrimSpace(node.ID) == "" || index[node.ID] != 0 || (node.Type != "command" && node.Type != "event" && !node.isInstance()) {
			return fmt.Errorf("CI bundle node %d has an invalid, duplicate, or unsupported identity", i+1)
		}
		index[node.ID] = i + 1
		if node.isInstance() {
			starts = append(starts, i+1)
		}
	}
	if len(starts) == 0 {
		return errors.New("CI bundle requires at least one runnable SIP instance")
	}
	outgoing := make([][]int, len(f.Nodes)+1)
	next := make([][2]int, len(f.Nodes)+1)
	var walk []int
	for i, edge := range f.Edges {
		from, to := index[edge.Source], index[edge.Target]
		if from == 0 || to == 0 || f.Nodes[to-1].isInstance() || (edge.Branch != "" && edge.Branch != "failure") {
			return fmt.Errorf("CI bundle edge %d has an invalid endpoint or branch", i+1)
		}
		outgoing[from] = append(outgoing[from], to)
		if f.Nodes[from-1].isInstance() {
			walk = append(walk, to)
			continue
		}
		branch := 0
		if edge.Branch == "failure" {
			branch = 1
		}
		next[from][branch] = to
	}
	seen := make([]bool, len(f.Nodes)+1)
	for _, start := range starts {
		seen[start] = true
	}
	for i := 0; i < len(starts); i++ {
		for _, target := range outgoing[starts[i]] {
			if !seen[target] {
				seen[target] = true
				starts = append(starts, target)
			}
		}
	}
	if len(starts) != len(f.Nodes) {
		return errors.New("CI bundle contains nodes outside the runnable scenario")
	}
	const maxCompilerWalk = 100_000
	for i := 0; i < len(walk); i++ {
		if len(walk) > maxCompilerWalk {
			return errors.New("CI bundle graph contains a cycle or too many branching paths")
		}
		for _, target := range next[walk[i]] {
			if target != 0 {
				walk = append(walk, target)
			}
		}
	}
	return nil
}

func (node portableNode) isInstance() bool {
	switch node.Type {
	case "phone", "sipInstance", "trunk", "trunkPool", "phonePool", "startPool":
		return true
	default:
		return false
	}
}

func (node portableNode) isPool() bool {
	return node.Type == "startPool" || node.Type == "phonePool" || node.Type == "trunkPool"
}

func (node portableNode) isWebSocketServer() bool {
	if node.Type != "phone" {
		return false
	}
	_, present := node.Data["wsPeerDn"]
	return present
}

func (node portableNode) redundantPhone() bool {
	policy, _ := node.Data["registrationPolicy"].(string)
	return node.Type == "phone" && policy != "" && policy != "single"
}

func (node portableNode) command() domain.SIPCommandType {
	command, _ := node.Data["command"].(string)
	return domain.SIPCommandType(domain.NormalizeSIPCommandAlias(command))
}

type fieldKind uint8

const (
	text fieldKind = iota + 1
	boolean
	number
	integer
	stringList
	loadPlan
	externalDispatch
)

func (node portableNode) field(key string) fieldKind {
	if node.isWebSocketServer() {
		switch key {
		case "label", "color", "dn", "wsPeerDn", "pbxTransport", "wsPath":
			return text
		case "localPort":
			return integer
		case "register", "registerAuth", "srtp", "useCustomLocalEndpoint", "wsWebRTC":
			return boolean
		case "codecs":
			return stringList
		}
		return 0
	}
	if node.isInstance() {
		if node.Type == "phone" && node.Data["register"] != false {
			switch key {
			case "monitorEnabled":
				return boolean
			case "monitorIntervalSeconds", "monitorFailureLimit", "sessionRefreshIntervalSeconds":
				return number
			case "sessionRefreshMethod":
				return text
			}
		}
		switch key {
		case "registrationPolicy":
			if node.Type == "phone" {
				return text
			}
		case "manualFailback":
			if node.redundantPhone() {
				return boolean
			}
		case "secondaryRegisterIntervalSeconds":
			if node.redundantPhone() {
				return number
			}
		case "pbxHost", "pbxPort", "tlsServerName":
			if !node.redundantPhone() {
				return text
			}
		case "label", "ani", "pbxTransport", "wsPath", "loopbackPeerId", "natSipIp", "natMediaIp":
			return text
		case "register", "registerAuth", "srtp", "useCustomLocalEndpoint", "natSymmetricRtp":
			return boolean
		case "registerIntervalSeconds":
			return number
		case "localPort", "natSipPort":
			return integer
		case "codecs":
			return stringList
		case "dn":
			if node.Type == "phone" || node.Type == "sipInstance" {
				return text
			}
		case "poolRole":
			if node.Type == "phonePool" {
				return text
			}
		case "startPaused":
			if node.Type == "phonePool" {
				return boolean
			}
		case "dispatch":
			if node.Type == "phonePool" && node.Data["poolRole"] == domain.PoolRoleUAC {
				return externalDispatch
			}
		case "registerCps":
			if node.Type == "phonePool" && node.Data["poolRole"] != nil {
				return number
			}
		case "startDn", "endDn":
			if node.Type == "phonePool" || node.Type == "startPool" {
				return text
			}
		case "loadPlan":
			if node.isPool() {
				return loadPlan
			}
		case "cps", "maxCall", "concurrencyCall":
			if node.isPool() {
				return integer
			}
		case "continueOnCallFailure", "valuesEachRowOnce":
			if node.isPool() {
				return boolean
			}
		}
		return 0
	}
	switch key {
	case "sipInstanceId", "callId", "dtmfMode", "number":
		return text
	case "timeout":
		return number
	}
	if node.Type == "command" {
		switch key {
		case "command", "playbackMode", "answerTrigger", "referRecipient", "targetUri", "digits", "transferTarget", "targetUser", "targetHost", "primaryCallId", "consultCallId", "wanIp", "sourceDn", "sessionRefreshMethod", "sessionRefresher":
			return text
		case "responseCode", "intervalMs":
			return number
		case "sessionExpires", "sessionMinSE":
			return integer
		case "measureRtp", "warnRtp", "autoRecoverRtp", "skipSessionRefresh":
			return boolean
		}
	}
	if node.Type == "event" {
		switch key {
		case "event", "expectedDigit", "calledNumber", "afterSignalNodeId", "afterDtmfNodeId", "matchMode":
			return text
		case "minSignalDelayMs", "expectedRejectCode":
			return number
		case "measureRtp", "waitForPeerHangup", "requireCancel", "requireRinging":
			return boolean
		}
	}
	return 0
}

func (kind fieldKind) accepts(value any) bool {
	if kind == loadPlan {
		_, err := domain.ParseLoadPlan(value)
		return err == nil
	}
	switch v := value.(type) {
	case string:
		return kind == text || kind == integer
	case bool:
		return kind == boolean
	case float64:
		return kind == number || kind == integer
	case map[string]any:
		return kind == externalDispatch
	case []any:
		if kind != stringList {
			return false
		}
		for _, item := range v {
			if _, ok := item.(string); !ok {
				return false
			}
		}
		return true
	}
	return false
}

func projectNodeData(source domain.FlowNode, position int) (map[string]any, error) {
	node := portableNode{Type: source.Type, Data: source.Data}
	server := node.isWebSocketServer()
	data := make(map[string]any)
	for key, value := range source.Data {
		switch key {
		case "managedReceiver":
			if node.Type == "phonePool" && node.Data["poolRole"] != nil && value == false {
				continue
			}
			return nil, fmt.Errorf("CI bundle node %d does not support %s", position, key)
		case "dnAccounts", "dispatch", "registerCps":
			if node.field(key) == 0 {
				return nil, fmt.Errorf("CI bundle node %d does not support %s", position, key)
			}
		case "sipHeaders", "builtinAudio":
			data[key] = value
			continue
		}
		kind := node.field(key)
		if kind == 0 || key == "valuesEachRowOnce" && !presentString(source.Data["valuesCsv"]) {
			continue
		}
		if server {
			data[key] = value
			continue
		}
		if value == nil {
			continue
		}
		if kind == stringList {
			var codecs []any
			if list, ok := value.([]any); ok {
				for _, item := range list {
					if codec, ok := item.(string); ok {
						codecs = append(codecs, codec)
					}
				}
			}
			if len(codecs) != 0 {
				data[key] = codecs
			}
			continue
		}
		if !kind.accepts(value) {
			return nil, fmt.Errorf("CI bundle node %d field %s has an invalid value type", position, key)
		}
		data[key] = value
	}
	node.Data = data
	return data, validateNodeData(node, position)
}

func validateNodeData(node portableNode, position int) error {
	for key, value := range node.Data {
		if key == "builtinAudio" && node.Type == "command" {
			if _, err := domain.ParseBuiltinAudio(node.command(), value); err != nil {
				return fmt.Errorf("CI bundle node %d: %w", position, err)
			}
			continue
		}
		if key == "sipHeaders" && node.Type == "command" {
			headers, err := domain.ParseSIPHeaders(string(node.command()), value)
			if err != nil {
				return fmt.Errorf("CI bundle node %d: %w", position, err)
			}
			if len(headers) == 0 {
				delete(node.Data, key)
			} else {
				node.Data[key] = headers
			}
			continue
		}
		kind := node.field(key)
		if kind == 0 {
			return fmt.Errorf("CI bundle node %d contains an unsupported or inline runner-only field", position)
		}
		if !kind.accepts(value) {
			return fmt.Errorf("CI bundle node %d field %s has an invalid value type", position, key)
		}
		if value, ok := value.(string); ok && !safeTargetField(node.Type, key, value) {
			return fmt.Errorf("CI bundle node %d field %s must not contain credentials, SIP URI headers, or a malformed target", position, key)
		}
	}
	if node.isWebSocketServer() {
		return validateWebSocketServer(node.Data, position)
	}
	if node.Type == "phone" {
		var cfg domain.SipInstanceConfig
		if err := cfg.ParsePhoneControls(node.Data); err != nil {
			return fmt.Errorf("CI bundle node %d: %w", position, err)
		}
	}
	if policy, present := node.Data["registrationPolicy"]; present {
		switch policy {
		case "independent":
			if node.Data["manualFailback"] == true {
				return fmt.Errorf("CI bundle node %d cannot enable manualFailback for independent registration", position)
			}
		case "single", "standby", "dual", "active-active":
		default:
			return fmt.Errorf("CI bundle node %d has an invalid registrationPolicy", position)
		}
		if node.Data["register"] == false || node.Data["loopbackPeerId"] != nil {
			return fmt.Errorf("CI bundle node %d requires a registered PBX phone", position)
		}
		for _, field := range [...]string{"registerIntervalSeconds", "secondaryRegisterIntervalSeconds"} {
			if n, ok := node.Data[field].(float64); ok && (n < 1 || n > math.MaxUint32 || n != math.Trunc(n)) {
				return fmt.Errorf("CI bundle node %d has an invalid %s", position, field)
			}
		}
	}
	if node.Type == "phonePool" {
		var pool domain.StartPoolConfig
		if err := pool.ParseRole(node.Data); err != nil {
			return fmt.Errorf("CI bundle node %d: %w", position, err)
		}
	}
	if node.Type == "phonePool" || node.Type == "startPool" {
		end, _ := node.Data["endDn"].(string)
		if n, err := strconv.Atoi(strings.TrimSpace(end)); err == nil && n == math.MaxInt {
			return fmt.Errorf("CI bundle node %d endDn exceeds the supported range", position)
		}
	}
	return nil
}

func validateWebSocketServer(data map[string]any, position int) error {
	transport, _ := data["pbxTransport"].(string)
	port, _ := data["localPort"].(float64)
	if raw, ok := data["localPort"].(string); ok {
		n, _ := strconv.Atoi(strings.TrimSpace(raw))
		port = float64(n)
	}
	if port < 1 || port > 65535 || port != math.Trunc(port) || !domain.IsWebSocketTransport(transport) || data["register"] != false ||
		data["useCustomLocalEndpoint"] != true || data["registerAuth"] == true || data["srtp"] == true {
		return fmt.Errorf("CI bundle node %d requires a fixed, unauthenticated WS or WSS listener", position)
	}
	for _, key := range []string{"dn", "wsPeerDn"} {
		dn, _ := data[key].(string)
		if dn == "" || strings.Trim(dn, "0123456789") != "" {
			return fmt.Errorf("CI bundle node %d field %s requires a digit string", position, key)
		}
	}
	codecs, _ := data["codecs"].([]any)
	for _, codec := range codecs {
		if codec != "PCMU" && codec != "PCMA" {
			return fmt.Errorf("CI bundle node %d contains an unsupported handset codec", position)
		}
	}
	return nil
}

func safeTargetField(nodeType, key, value string) bool {
	if key == "wsPath" {
		_, err := domain.NormalizeWebSocketPath(value)
		return err == nil
	}
	if strings.TrimSpace(value) == "" {
		return true
	}
	switch key {
	case "pbxHost", "targetHost", "tlsServerName":
		return !strings.ContainsAny(value, "@?/\\") && !strings.ContainsFunc(value, unicode.IsControl)
	case "pbxPort":
		_, err := strconv.ParseUint(strings.TrimSpace(value), 10, 16)
		return err == nil
	case "targetUser", "sourceDn", "dn", "ani", "referRecipient":
		return !strings.ContainsAny(value, ":@?") && !strings.ContainsFunc(value, unicode.IsControl)
	case "number":
		if nodeType == "command" {
			return !strings.ContainsAny(value, ":@?") && !strings.ContainsFunc(value, unicode.IsControl)
		}
		return safeURI(value, false)
	case "targetUri":
		return safeURI(value, true)
	case "transferTarget", "calledNumber":
		return safeURI(value, false)
	default:
		return true
	}
}

func safeURI(value string, requireSIP bool) bool {
	value = strings.TrimSpace(value)
	if strings.ContainsRune(value, '?') || strings.ContainsFunc(value, unicode.IsControl) {
		return false
	}
	scheme, address, _ := strings.Cut(value, ":")
	if !strings.EqualFold(scheme, "sip") && !strings.EqualFold(scheme, "sips") {
		userinfo, _, hasUser := strings.Cut(value, "@")
		return !requireSIP && (!hasUser || !strings.ContainsRune(userinfo, ':'))
	}
	if userinfo, host, hasUser := strings.Cut(address, "@"); hasUser && (strings.ContainsRune(userinfo, ':') || strings.ContainsRune(host, '@')) {
		return false
	}
	var uri sip.Uri
	return sip.ParseUri(value, &uri) == nil && uri.Host != "" && !uri.Wildcard && uri.Password == "" && len(uri.Headers) == 0
}
