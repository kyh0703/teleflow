package templates_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/scenario/templates"
)

func TestWebSocketServerTemplates(t *testing.T) {
	for _, kind := range []string{"ws-incoming", "ws-outgoing"} {
		var req templates.Request
		if err := json.Unmarshal([]byte(`{"name":"device","transport":"WSS","wsPath":"/sip","extension":"100","wsPeerDn":"200","wsWebRTC":true,"localPort":8443,"tlsCertFile":"cert.pem","tlsKeyFile":"key.pem"}`), &req); err != nil {
			t.Fatal(err)
		}
		req.Kind = kind
		g := compileTemplate(t, req, 0)
		for _, chain := range g.Instances {
			cfg := chain.Config
			if len(g.Instances) != 1 || cfg.Register || cfg.PBXHost != "" || cfg.PBXPort != "" || cfg.LocalPort != 8443 || cfg.LocalIP != "127.0.0.1" || cfg.DN != "100" || cfg.WSPath != "/sip" || cfg.TLSKeyFile != "key.pem" {
				t.Fatalf("wrong listener: %+v", cfg)
			}
			node := chain.StartNodes[0]
			if kind == "ws-incoming" {
				if node.Event != "Incoming" || node.Timeout != 30*time.Second || node.SuccessNext.Command != "Ringing" || node.SuccessNext.SuccessNext.Command != "Answer" {
					t.Fatal("wrong answer flow")
				}
				node = node.SuccessNext.SuccessNext.SuccessNext
			} else {
				if node.Command != "MakeCall" || node.Number != "200" || node.SuccessNext.Event != "Connected" || node.SuccessNext.Timeout != 30*time.Second {
					t.Fatal("wrong outgoing call")
				}
				node = node.SuccessNext.SuccessNext
			}
			if node.Event != "Timeout" || node.Timeout != time.Second || node.SuccessNext.Command != "Release" {
				t.Fatal("wrong hangup flow")
			}
		}
		req.TLSKeyFile = "-----BEGIN PRIVATE KEY-----"
		if _, err := templates.Build(req, 0); err == nil {
			t.Fatal("accepted inline private key")
		}
	}
}

func TestWebSocketTemplates(t *testing.T) {
	for _, kind := range []string{templates.IVRHandoff, templates.BusyFailover, templates.NoAnswerFailover, templates.TrunkLoad} {
		t.Run(kind, func(t *testing.T) {
			req := templates.Request{Kind: kind, Name: "SIP WebSocket", Transport: "WS", PBXHost: "gateway.test", CallerNumber: "100", TargetNumber: "200", Digit: "1", Extension: "300", PrimaryExtension: "400", WSPath: "/sip/ws"}
			for _, inst := range compileTemplate(t, req, 0).Instances {
				if inst.Config.PBXPort != "80" || inst.Config.PBXTransport != "WS" || inst.Config.WSPath != "/sip/ws" {
					t.Fatal("WS path or default port was lost")
				}
			}
			req.Transport, req.TLSServerName, req.TLSCertFile, req.TLSKeyFile, req.TLSCAFile, req.SRTP = "wss", "gateway.test", "/lab/cert.pem", "/lab/key.pem", "/lab/ca.pem", true
			for _, inst := range compileTemplate(t, req, 0).Instances {
				c := inst.Config
				if c.PBXPort != "443" || c.PBXTransport != "WSS" || c.WSPath != "/sip/ws" || c.TLSServerName != req.TLSServerName || c.TLSCertFile != req.TLSCertFile || c.TLSKeyFile != req.TLSKeyFile || c.TLSCAFile != req.TLSCAFile || !c.SRTP {
					t.Fatal("template lost WebSocket routing or certificate settings")
				}
			}
			req.TLSKeyFile = "-----BEGIN PRIVATE KEY-----"
			if _, err := templates.Build(req, 0); err == nil || strings.Contains(err.Error(), "PRIVATE KEY") {
				t.Fatalf("expected redacted certificate path error, got %v", err)
			}
		})
	}
}
