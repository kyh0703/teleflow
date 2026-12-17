package diago

import (
	"net"
	"strconv"
	"strings"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/domain"
)

type instanceLog struct {
	label string
	route sipTraceRoute
}

type sipTraceRoute struct {
	kind  string
	pbxID string
	pool  bool
}

type tracePBX struct {
	host, transport, path string
	port                  int
}

func tracePBXFor(cfg *SipInstanceConfig) tracePBX {
	transport := normalizeTransport(cfg.PBXTransport)
	host := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(cfg.PBXHost), "."))
	var port int
	if raw := strings.TrimSpace(cfg.PBXPort); raw != "" {
		port, _ = strconv.Atoi(raw)
	} else {
		port = sip.DefaultPort(transport)
	}
	var path string
	if domain.IsWebSocketTransport(transport) {
		path = cfg.WSPath
		if path == "" {
			path = "/"
		}
	}
	return tracePBX{host: host, transport: transport, path: path, port: port}
}

func buildInstanceLogs(graph *ExecutionGraph) map[string]instanceLog {
	listeners := make(map[localEndpointKey]string)
	for id, chain := range graph.Instances {
		cfg := &chain.Config
		if cfg.Register || cfg.WSPeerDN != "" || !cfg.UseCustomLocalEndpoint || cfg.LocalPort <= 0 {
			continue
		}
		host := resolveBindHost(*cfg)
		if net.ParseIP(host).IsLoopback() {
			listeners[localEndpointKey{normalizeTransport(cfg.PBXTransport), host, cfg.LocalPort}] = id
		}
	}

	logs := make(map[string]instanceLog, len(graph.Instances))
	pbxIDs := make(map[tracePBX]string)
	for id, chain := range graph.Instances {
		cfg := &chain.Config
		log := logs[id]
		log.label = preferLogLabel(cfg.DN, preferLogLabel(cfg.Label, id))
		log.route.pool = chain.Pool != nil
		pbx := tracePBXFor(cfg)
		peer := cfg.LoopbackPeerID
		if peer == "" && !cfg.Register {
			peer = listeners[localEndpointKey{pbx.transport, pbx.host, pbx.port}]
		}
		switch {
		case cfg.WSPeerDN != "":
			log.route.kind = "handset"
		case peer != "" && peer != id:
			log.route.kind = "direct"
			other := logs[peer]
			other.route.kind = "direct"
			other.route.pbxID = ""
			logs[peer] = other
		case pbx.host == "" || log.route.kind == "direct":
			log.route.kind = "direct"
		default:
			if pbxIDs[pbx] == "" {
				pbxIDs[pbx] = "pbx-" + strconv.Itoa(len(pbxIDs)+1)
			}
			log.route.kind = "pbx"
			log.route.pbxID = pbxIDs[pbx]
		}
		logs[id] = log
	}
	return logs
}
