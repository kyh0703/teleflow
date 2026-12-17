package domain

import "testing"

func TestLocalOnlyGraphRejectsHiddenExternalRoutes(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*ExecutionGraph)
	}{
		{"extra external endpoint", func(g *ExecutionGraph) {
			g.Instances["external"] = &InstanceChain{Config: SipInstanceConfig{PBXHost: "pbx.example", PBXTransport: "UDP"}}
		}},
		{"receiver attempts a new call without a declared peer", func(g *ExecutionGraph) { g.Nodes["dial"].InstanceID = "receiver" }},
		{"dial string shaped like a URI", func(g *ExecutionGraph) { g.Nodes["dial"].Number = "sip:200@pbx.example" }},
		{"legacy direct URI", func(g *ExecutionGraph) {
			g.Nodes["dial"].TargetURI, g.Nodes["dial"].Number = "sip:200@pbx.example", ""
		}},
		{"unapproved transfer command", func(g *ExecutionGraph) { g.Nodes["dial"].Command = string(SIPCommandMuteTransfer) }},
		{"receiver has secondary route", func(g *ExecutionGraph) {
			g.Instances["receiver"].Config.SecondaryHost = "other.test"
			g.Instances["receiver"].Config.SecondaryPort = 5060
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			g := &ExecutionGraph{
				Instances: map[string]*InstanceChain{
					"caller":   {Config: SipInstanceConfig{PBXHost: "127.0.0.1", PBXTransport: "UDP", LoopbackPeerID: "receiver"}},
					"receiver": {Config: SipInstanceConfig{PBXHost: "127.0.0.1", PBXTransport: "UDP"}},
				},
				Nodes: map[string]*GraphNode{"dial": {ID: "dial", InstanceID: "caller", Command: string(SIPCommandMakeCall), Number: "200"}},
			}
			tc.edit(g)
			if err := g.ValidateLocalOnly(); err == nil {
				t.Fatal("unsafe edited graph was accepted for local-only execution")
			}
		})
	}
}
