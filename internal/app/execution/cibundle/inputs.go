package cibundle

import (
	"fmt"
	"io"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"teleflow/internal/core/execution/domain"
)

type input struct {
	Node int    `json:"node"`
	Role string `json:"role"`
	Env  string `json:"env"`
	Kind string `json:"kind"`
}

type inputSpec struct {
	role   string
	field  string
	suffix string
	kind   string
}

var inputSpecs = [...]inputSpec{
	{role: "pbxHost", field: "pbxHost", suffix: "PBX_HOST", kind: "value"},
	{role: "pbxPort", field: "pbxPort", suffix: "PBX_PORT", kind: "value"},
	{role: "secondaryHost", field: "secondaryHost", suffix: "SECONDARY_HOST", kind: "value"},
	{role: "secondaryPort", field: "secondaryPort", suffix: "SECONDARY_PORT", kind: "value"},
	{role: "tlsServerName", field: "tlsServerName", suffix: "TLS_SERVER_NAME", kind: "value"},
	{role: "authUsername", field: "authId", suffix: "AUTH_USERNAME", kind: "value"},
	{role: "authPassword", field: "authPassword", suffix: "AUTH_PASSWORD", kind: "value"},
	{role: "tlsCAFile", field: "tlsCaFile", suffix: "TLS_CA_FILE", kind: "path"},
	{role: "tlsCertFile", field: "tlsCertFile", suffix: "TLS_CERT_FILE", kind: "path"},
	{role: "tlsKeyFile", field: "tlsKeyFile", suffix: "TLS_KEY_FILE", kind: "path"},
	{role: "audioFile", field: "filePath", suffix: "AUDIO_FILE", kind: "path"},
	{role: "valuesCSVFile", field: "valuesCsv", suffix: "VALUES_CSV_FILE", kind: "csvFile"},
	{role: "localIP", field: "localIp", suffix: "LOCAL_IP", kind: "value"},
	{role: "natBindIP", field: "natBindIp", suffix: "NAT_BIND_IP", kind: "value"},
}

func inputSpecFor(role string) inputSpec {
	for _, spec := range inputSpecs {
		if spec.role == role {
			return spec
		}
	}
	return inputSpec{}
}

func (spec inputSpec) binding(node int) input {
	return input{Node: node, Role: spec.role, Env: fmt.Sprintf("TELEFLOW_NODE_%d_%s", node, spec.suffix), Kind: spec.kind}
}

func (spec inputSpec) mode(node portableNode) (allowed, required bool) {
	if node.isWebSocketServer() {
		switch spec.role {
		case "localIP":
			return true, true
		case "tlsCertFile", "tlsKeyFile":
			transport, _ := node.Data["pbxTransport"].(string)
			wss := strings.EqualFold(strings.TrimSpace(transport), "wss")
			return wss, wss
		}
		return false, false
	}
	switch spec.role {
	case "pbxHost", "pbxPort", "secondaryHost", "secondaryPort":
		enabled := node.redundantPhone()
		return enabled, enabled
	case "authUsername", "authPassword":
		enabled := node.isInstance() && node.Data["registerAuth"] == true
		return enabled, enabled && spec.role == "authPassword"
	case "tlsCAFile", "tlsCertFile", "tlsKeyFile", "tlsServerName":
		transport, _ := node.Data["pbxTransport"].(string)
		transport = strings.TrimSpace(transport)
		enabled := node.isInstance() && (strings.EqualFold(transport, "tls") || strings.EqualFold(transport, "wss"))
		if spec.role == "tlsServerName" {
			return enabled && node.redundantPhone(), false
		}
		return enabled, enabled && spec.role != "tlsCAFile"
	case "audioFile":
		if node.Type == "command" && node.Data["builtinAudio"] == nil {
			switch node.command() {
			case domain.SIPCommandPlayAudio:
				return true, true
			case domain.SIPCommandRinging:
				return true, false
			}
		}
	case "valuesCSVFile":
		enabled := node.isPool() && node.Data["poolRole"] != domain.PoolRoleUAS && node.Data["dispatch"] == nil
		return enabled, enabled && node.Data["valuesEachRowOnce"] == true
	case "localIP":
		port := node.Data["localPort"]
		return node.isInstance() && node.Data["useCustomLocalEndpoint"] == true && (presentString(port) || isNumber(port)), false
	case "natBindIP":
		return node.isInstance(), false
	}
	return false, false
}

func presentString(v any) bool {
	text, ok := v.(string)
	return ok && strings.TrimSpace(text) != ""
}

func isNumber(v any) bool {
	_, ok := v.(float64)
	return ok
}

func validateInputs(nodes []portableNode, inputs []input) error {
	type slot struct {
		node int
		role string
	}
	seen := make(map[slot]bool, len(inputs))
	for i, item := range inputs {
		spec := inputSpecFor(item.Role)
		if item.Node < 1 || item.Node > len(nodes) || spec.role == "" || item != spec.binding(item.Node) {
			return fmt.Errorf("CI bundle input %d does not match a known runner input", i+1)
		}
		key := slot{node: item.Node, role: item.Role}
		if seen[key] {
			return fmt.Errorf("CI bundle input %d duplicates a runner input", i+1)
		}
		seen[key] = true
	}
	for i, node := range nodes {
		declared := make(map[string]bool, len(node.RunnerInputs))
		for _, role := range node.RunnerInputs {
			spec := inputSpecFor(role)
			allowed, required := spec.mode(node)
			if !allowed || required || declared[role] {
				return fmt.Errorf("CI bundle node %d declares an invalid or duplicate runner input", i+1)
			}
			declared[role] = true
		}
		for _, spec := range inputSpecs {
			_, required := spec.mode(node)
			if seen[slot{node: i + 1, role: spec.role}] != (required || declared[spec.role]) {
				return fmt.Errorf("CI bundle node %d has an incomplete or unexpected manifest entry for %s", i+1, spec.binding(i+1).Env)
			}
		}
	}
	return nil
}

func (input input) resolve(lookup func(string) (string, bool)) (any, error) {
	if lookup == nil {
		return "", fmt.Errorf("CI bundle requires runner input %s", input.Env)
	}
	value, found := lookup(input.Env)
	if !found || strings.TrimSpace(value) == "" {
		return "", fmt.Errorf("CI bundle requires runner input %s", input.Env)
	}
	if !utf8.ValidString(value) || strings.ContainsFunc(value, unicode.IsControl) {
		return "", fmt.Errorf("runner input %s contains invalid characters", input.Env)
	}
	if input.Role == "secondaryPort" {
		port, err := strconv.ParseUint(value, 10, 16)
		if err != nil || port == 0 {
			return nil, fmt.Errorf("runner input %s requires a port between 1 and 65535", input.Env)
		}
		return int(port), nil
	}
	if input.Role == "localIP" || input.Role == "natBindIP" {
		value = strings.TrimSpace(value)
		addr, err := netip.ParseAddr(value)
		ip := addr.Unmap()
		if err != nil || input.Role == "natBindIP" && (addr.Zone() != "" || (!ip.IsGlobalUnicast() && !ip.IsLoopback())) {
			return "", fmt.Errorf("runner input %s requires an IP address", input.Env)
		}
	}
	if (input.Kind == "path" || input.Kind == "csvFile") && strings.Contains(value, "://") {
		return "", fmt.Errorf("runner input %s requires a local file path", input.Env)
	}
	if input.Kind == "csvFile" {
		return readRunnerCSV(input.Env, value)
	}
	return value, nil
}

func readRunnerCSV(env, path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", fmt.Errorf("runner input %s must identify a readable regular CSV file", env)
	}
	if info.Size() > domain.MaxValuesBytes {
		return "", fmt.Errorf("runner CSV input %s exceeds the 1 MiB limit", env)
	}
	file, err := os.Open(path)
	if err != nil {
		return "", fmt.Errorf("runner input %s must identify a readable regular CSV file", env)
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, domain.MaxValuesBytes+1))
	if err != nil {
		return "", fmt.Errorf("could not read runner CSV input %s", env)
	}
	if len(data) > domain.MaxValuesBytes {
		return "", fmt.Errorf("runner CSV input %s exceeds the 1 MiB limit", env)
	}
	content := string(data)
	if !utf8.ValidString(content) || strings.TrimSpace(content) == "" {
		return "", fmt.Errorf("runner CSV input %s must contain nonempty UTF-8 CSV", env)
	}
	return content, nil
}
