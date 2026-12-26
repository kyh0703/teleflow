package templates_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
)

func TestPBXRegisteredTemplates(t *testing.T) {
	for _, kind := range []string{"pbx-outgoing", "pbx-incoming"} {
		t.Run(kind, func(t *testing.T) {
			var request templates.Request
			if err := json.Unmarshal([]byte(`{
				"name":"First call", "pbxInstanceId":"office", "pbxHost":"pbx.example.test",
				"registrationPolicy":"dual", "secondaryHost":"backup.example.test", "secondaryPort":8443,
				"secondaryRegisterIntervalSeconds":180, "manualFailback":true,
				"monitorEnabled":true, "monitorIntervalSeconds":12, "monitorFailureLimit":2,
				"sessionRefreshMethod":"INVITE", "sessionRefreshIntervalSeconds":360,
				"extension":" 0100 ", "transport":"WS", "wsPath":"/pbx/sip",
				"natBindIp":"10.0.0.2", "natSipIp":"198.51.100.1", "natSipPort":"5065",
				"natMediaIp":"192.0.2.4", "natSymmetricRtp":true
			}`), &request); err != nil {
				t.Fatal(err)
			}
			request.Kind = kind
			if kind == "pbx-outgoing" {
				if err := json.Unmarshal([]byte(`{
					"targetNumber":" *42# ", "transport":"WSS", "registerIntervalSeconds":720,
					"registerAuth":true, "srtp":true,
					"tlsServerName":"edge.example.test", "tlsCertFile":"cert.pem", "tlsKeyFile":"key.pem", "tlsCaFile":"ca.pem"
				}`), &request); err != nil {
					t.Fatal(err)
				}
			}
			built, err := templates.Build(request, 0)
			if err != nil {
				t.Fatal(err)
			}
			var flow domain.FlowData
			if err := json.Unmarshal([]byte(built.FlowData), &flow); err != nil {
				t.Fatal(err)
			}
			graph, err := compiler.ParseScenario(built.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			if len(graph.Instances) != 1 || graph.ValidateLocalOnly() == nil {
				t.Fatal("expected one real PBX endpoint, not a free local check")
			}
			phone := flow.Nodes[0]
			if phone.Type != "phone" || phone.Data["register"] != true || phone.Data["pbxInstanceId"] != "office" || phone.Data["serverId"] != "office" {
				t.Fatal("registered phone lost its saved PBX profile link")
			}
			if phone.Data["registrationPolicy"] != "dual" || phone.Data["secondaryHost"] != "backup.example.test" ||
				phone.Data["secondaryPort"] != float64(8443) || phone.Data["secondaryRegisterIntervalSeconds"] != float64(180) || phone.Data["manualFailback"] != true {
				t.Fatal("saved phone lost its redundant registration settings")
			}
			if phone.Data["monitorEnabled"] != true || phone.Data["monitorIntervalSeconds"] != float64(12) || phone.Data["monitorFailureLimit"] != float64(2) ||
				phone.Data["sessionRefreshMethod"] != "INVITE" || phone.Data["sessionRefreshIntervalSeconds"] != float64(360) {
				t.Fatal("saved phone lost its active OPTIONS or in-call refresh settings")
			}
			chain := graph.Instances[phone.ID]
			cfg := chain.Config
			if cfg.Kind != "phone" || !cfg.Register || cfg.DN != "0100" || chain.Pool != nil || cfg.UseCustomLocalEndpoint || cfg.PBXHost != "pbx.example.test" || cfg.WSPath != "/pbx/sip" {
				t.Fatal("expected one registered extension with its own PBX snapshot")
			}
			if cfg.NATBindIP != "10.0.0.2" || cfg.NATSIPIP != "198.51.100.1" || cfg.NATSIPPort != 5065 || cfg.NATMediaIP != "192.0.2.4" || !cfg.NATSymmetricRTP {
				t.Fatal("lost NAT profile")
			}
			var steps []*domain.GraphNode
			if kind == "pbx-outgoing" {
				if cfg.PBXTransport != "WSS" || cfg.PBXPort != "443" || !cfg.SRTP || cfg.TLSCertFile != "cert.pem" || cfg.TLSKeyFile != "key.pem" || cfg.TLSCAFile != "ca.pem" || cfg.TLSServerName != "edge.example.test" {
					t.Fatal("lost secure SIP settings")
				}
				if cfg.RegisterAuth || !cfg.RequiresRegisterProfile || cfg.AuthID != "" || cfg.AuthPassword != "" || cfg.RegisterIntervalSeconds != 720 {
					t.Fatal("saved registration profile requirement or interval was not preserved without credentials")
				}
				steps = requireChain(t, chain, "MakeCall", "Connected", "Timeout", "Release")
				if steps[0].Number != "*42#" || steps[0].TargetURI != "" || steps[0].Timeout != 30*time.Second || steps[1].Timeout != 30*time.Second {
					t.Fatal("outgoing call must dial the number through the PBX and wait 30 seconds for answer")
				}
			} else {
				if cfg.PBXTransport != "WS" || cfg.PBXPort != "80" || cfg.RegisterAuth || cfg.RegisterIntervalSeconds != 300 || phone.Data["registerIntervalSeconds"] != float64(300) {
					t.Fatal("wrong WS registration defaults")
				}
				steps = requireChain(t, chain, "Incoming", "Ringing", "Answer", "Timeout", "Release")
				if steps[0].IncomingNumber != "" || steps[0].CalledNumber != "" || steps[0].Data["matchMode"] != "any_caller" || steps[0].Timeout != 30*time.Second || steps[2].AnswerTrigger != "immediate" {
					t.Fatal("incoming call must wait 30 seconds for any caller and answer after ringing")
				}
			}
			if wait := steps[len(steps)-2]; wait.Timeout != 30*time.Second || wait.Data["measureRtp"] != true {
				t.Fatal("registered calls must measure incoming RTP for 30 seconds by default")
			}
			for _, step := range steps {
				if step.Data["warnRtp"] == false {
					t.Fatal("registered calls must warn about missing RTP by default")
				}
			}
		})
	}
}

func TestIndependentPBXPhoneDefaults(t *testing.T) {
	req := templates.Request{
		Kind: templates.PBXIncoming, Name: "Softphone", PBXInstanceID: "lab", PBXHost: "first.test", Extension: "100",
		RegistrationPolicy: "independent", SecondaryHost: "second.test", SecondaryPort: 5070, MonitorEnabled: true,
	}
	g := compileTemplate(t, req, 0)
	c := g.Instances["pbx-phone"].Config
	if c.PBXHost != "first.test" || c.SecondaryHost != "second.test" || c.RegistrationPolicy != "independent" || c.ManualFailback ||
		!c.MonitorEnabled || c.MonitorIntervalSeconds != 60 || c.MonitorFailureLimit != 3 || c.SessionRefreshMethod != "NONE" || c.SessionRefreshIntervalSeconds != 1800 {
		t.Fatalf("incorrect softphone settings after template compilation: %+v", c)
	}
}

func TestPBXCallSettings(t *testing.T) {
	for _, tc := range []struct {
		name, settings string
		duration       time.Duration
		measure, warn  bool
	}{
		{"short call", `{"callDurationSeconds":1}`, time.Second, true, true},
		{"long call without warnings", `{"callDurationSeconds":86400,"warnRtp":false}`, 24 * time.Hour, true, false},
		{"measurement off", `{"measureRtp":false}`, 30 * time.Second, false, false},
		{"both off", `{"callDurationSeconds":75,"measureRtp":false,"warnRtp":false}`, 75 * time.Second, false, false},
	} {
		for _, kind := range []string{templates.PBXIncoming, templates.PBXOutgoing} {
			t.Run(kind+"/"+tc.name, func(t *testing.T) {
				req := templates.Request{Kind: kind, Name: "call", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100"}
				if kind == templates.PBXOutgoing {
					req.TargetNumber = "200"
				}
				if err := json.Unmarshal([]byte(tc.settings), &req); err != nil {
					t.Fatal(err)
				}
				graph := compileTemplate(t, req, 0)
				var start, hold *domain.GraphNode
				for _, node := range graph.Nodes {
					if node.Command == "MakeCall" || node.Command == "Answer" {
						start = node
					}
					if node.Event == "Timeout" {
						hold = node
					}
				}
				if start == nil || hold == nil {
					t.Fatal("missing call setup or hold")
				}
				if hold.Timeout != tc.duration || hold.Data["measureRtp"] != tc.measure {
					t.Fatalf("hold: duration=%s measureRtp=%v, want %s and %t", hold.Timeout, hold.Data["measureRtp"], tc.duration, tc.measure)
				}
				if warn := start.Data["warnRtp"] != false; warn != tc.warn {
					t.Fatalf("%s: RTP warnings enabled=%t, want %t", start.Command, warn, tc.warn)
				}
			})
		}
	}
}

func TestPBXAudioFollowsCallDuration(t *testing.T) {
	for _, kind := range []string{templates.PBXIncoming, templates.PBXOutgoing} {
		req := templates.Request{Kind: kind, Name: "RTP", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", BuiltinAudio: "count-ko"}
		if kind == templates.PBXOutgoing {
			req.TargetNumber = "200"
		}
		duration := 75
		req.CallDurationSeconds = &duration
		req.RecordAudio = true
		graph := compileTemplate(t, req, 0)
		start := graph.Nodes["answer"]
		if kind == templates.PBXOutgoing {
			start = graph.Nodes["dial"]
		}
		if start.Data["recordAudio"] != true {
			t.Fatal("recording consent lost from call setup")
		}
		play := graph.Nodes["hold-call"]
		if play.Command != "PlayAudio" || play.BuiltinAudio != "count-ko" || play.Data["playbackMode"] != "loop" || play.Data["measureRtp"] != true ||
			play.Timeout != 75*time.Second || play.SuccessNext == nil || play.SuccessNext.Command != "Release" {
			t.Fatalf("%s: expected a single measured loop before Release: %+v", kind, play)
		}
		measure := false
		req.CallDurationSeconds, req.WaitForPeerHangup, req.MeasureRTP = nil, true, &measure
		req.RecordAudio = false
		req.BuiltinAudio, req.AudioPath = "", "/tmp/test.MP3"
		graph = compileTemplate(t, req, 0)
		play = graph.Nodes["hold-call"]
		if play.Command != "PlayAudio" || play.FilePath != req.AudioPath || play.Data["playbackMode"] != "until_bye" ||
			play.Data["measureRtp"] != false || play.Timeout != 0 || play.SuccessNext != nil || graph.Nodes["release"] != nil {
			t.Fatalf("%s: expected playback until peer BYE: %+v", kind, play)
		}
	}
}

func TestPBXWaitForPeerHangup(t *testing.T) {
	for _, kind := range []string{templates.PBXIncoming, templates.PBXOutgoing} {
		req := templates.Request{Kind: kind, Name: "peer BYE", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", WaitForPeerHangup: true}
		if kind == templates.PBXOutgoing {
			req.TargetNumber = "200"
		}
		for _, measure := range []bool{true, false} {
			req.MeasureRTP = &measure
			graph := compileTemplate(t, req, 0)
			wait := graph.Nodes["hold-call"]
			if wait == nil || wait.Event != "Disconnected" || wait.Data["waitForPeerHangup"] != true || wait.Data["measureRtp"] != measure ||
				wait.Timeout != 0 || wait.SuccessNext != nil || graph.Nodes["release"] != nil {
				t.Fatalf("%s must end at peer BYE without a local timer or Release: %+v", kind, wait)
			}
		}
	}
}

func TestOtherTemplatesRejectPBXCallSettings(t *testing.T) {
	for _, base := range []templates.Request{
		{Kind: templates.LocalDTMF, Name: "local"},
		{Kind: templates.WSOutgoing, Name: "handset", Extension: "100", WSPeerDN: "200", Transport: "WS", LocalPort: 8080, WSPath: "/sip"},
		{Kind: templates.TrunkLoad, Name: "load", PBXHost: "pbx.test", CallerNumber: "100", TargetNumber: "200"},
	} {
		for _, setting := range []string{`{"callDurationSeconds":10}`, `{"measureRtp":false}`, `{"warnRtp":false}`, `{"waitForPeerHangup":true}`,
			`{"registrationPolicy":"standby","secondaryHost":"other.test","secondaryPort":5060}`, `{"manualFailback":true}`,
			`{"monitorEnabled":true}`, `{"monitorIntervalSeconds":60}`, `{"monitorFailureLimit":3}`,
			`{"sessionRefreshMethod":"OPTIONS"}`, `{"sessionRefreshIntervalSeconds":1800}`} {
			req := base
			if err := json.Unmarshal([]byte(setting), &req); err != nil {
				t.Fatal(err)
			}
			if req.Kind == templates.TrunkLoad && (req.CallDurationSeconds != nil || req.MeasureRTP != nil) {
				graph := compileTemplate(t, req, 0)
				hold := requireChain(t, graph.Instances["trunk-pool"], "MakeCall", "Connected", "Timeout", "Release")[2]
				if req.CallDurationSeconds != nil && hold.Timeout != 10*time.Second || req.MeasureRTP != nil && hold.Data["measureRtp"] != false {
					t.Fatalf("trunk load ignored %s", setting)
				}
				continue
			}
			if built, err := templates.Build(req, 39152); err == nil || built.FlowData != "" {
				t.Errorf("%s accepted PBX setting %s", req.Kind, setting)
			}
		}
	}
}

func TestRegisterProfilePBXTemplateStripsCredentialKeys(t *testing.T) {
	built, err := templates.Build(templates.Request{
		Kind: templates.PBXOutgoing, Name: "Call", PBXInstanceID: "lab", PBXHost: "pbx.test",
		Extension: "100", TargetNumber: "200", RegisterAuth: true,
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(built.FlowData, `"authId"`) || strings.Contains(built.FlowData, `"authPassword"`) || !strings.Contains(built.FlowData, `"registerAuth":true`) {
		t.Fatalf("unexpected saved registration data: %s", built.FlowData)
	}
}

func TestPBXRegisteredTemplateRejectsUnsafeInput(t *testing.T) {
	for _, tc := range []struct{ name, override string }{
		{"missing profile", `{"pbxInstanceId":" "}`},
		{"invalid profile", `{"pbxInstanceId":"office\r\nX-ID: 42"}`},
		{"invalid host", `{"pbxHost":"sip:pbx.lab"}`},
		{"malformed IP", `{"pbxHost":"999.1.1.1"}`},
		{"multicast", `{"pbxHost":"224.0.0.1"}`},
		{"missing DN", `{"extension":""}`},
		{"invalid DN", `{"extension":"100;transport=tcp"}`},
		{"missing target", `{"targetNumber":""}`},
		{"target URI", `{"targetNumber":"sip:100@other.lab"}`},
		{"target injection", `{"targetNumber":"200\r\nContact: attacker"}`},
		{"control suffix", `{"targetNumber":"200\r\n"}`},
		{"control prefix", `{"extension":"\n100"}`},
		{"incoming target", `{"kind":"pbx-incoming"}`},
		{"handset", `{"wsPeerDn":"100"}`},
		{"caller override", `{"callerNumber":"999"}`},
		{"missing auth id", `{"authId":" "}`},
		{"missing password", `{"authPassword":""}`},
		{"header injection", `{"authId":"eve\r\nContact: injected"}`},
		{"digest injection", `{"authId":"eve\",realm=\"example"}`},
		{"password injection", `{"authPassword":"private-test\u0000"}`},
		{"negative expiry", `{"registerIntervalSeconds":-1}`},
		{"missing endpoint", `{"registrationPolicy":"standby"}`},
		{"missing policy", `{"secondaryHost":"other.test","secondaryPort":5070}`},
		{"duplicate endpoint", `{"registrationPolicy":"dual","secondaryHost":"PBX.TEST.","secondaryPort":5060}`},
		{"unsafe secondary", `{"registrationPolicy":"active-active","secondaryHost":"backup.test\r\n","secondaryPort":5060}`},
		{"mixed network", `{"registrationPolicy":"dual","secondaryHost":"127.0.0.1","secondaryPort":5060}`},
		{"invalid interval", `{"registrationPolicy":"dual","secondaryHost":"other.test","secondaryPort":5060,"secondaryRegisterIntervalSeconds":4294967296}`},
		{"manual single", `{"registrationPolicy":"single","manualFailback":true}`},
		{"manual independent", `{"registrationPolicy":"independent","secondaryHost":"other.test","secondaryPort":5060,"manualFailback":true}`},
		{"invalid monitor interval", `{"monitorIntervalSeconds":-1}`},
		{"invalid failure limit", `{"monitorFailureLimit":101}`},
		{"invalid refresh method", `{"sessionRefreshMethod":"private-test"}`},
		{"invalid refresh interval", `{"sessionRefreshIntervalSeconds":89}`},
		{"overflow expiry", `{"registerIntervalSeconds":4294967296}`},
		{"two termination modes", `{"callDurationSeconds":30,"waitForPeerHangup":true}`},
		{"two audio sources", `{"builtinAudio":"hello-ko","audioPath":"tone.pcm"}`},
		{"invalid audio type", `{"audioPath":"tone.txt"}`},
		{"unknown voice", `{"builtinAudio":"missing"}`},
		{"negative duration", `{"callDurationSeconds":-1}`},
		{"zero duration", `{"callDurationSeconds":0}`},
		{"duration over one day", `{"callDurationSeconds":86401}`},
		{"warning without measurement", `{"measureRtp":false,"warnRtp":true}`},
		{"record without receiver", `{"recordAudio":true,"measureRtp":false}`},
		{"unroutable contact", `{"natSipIp":"0.0.0.0"}`},
		{"port without address", `{"natSipPort":"5200"}`},
		{"invalid media", `{"natMediaIp":"host.test"}`},
		{"invalid WS path", `{"transport":"WS","wsPath":"/../sip"}`},
		{"missing WSS key", `{"transport":"WSS","tlsCertFile":"cert.pem"}`},
		{"directory as key", `{"transport":"TLS","tlsCertFile":"cert.pem","tlsKeyFile":"/lab/"}`},
		{"insecure SRTP", `{"srtp":true}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var req templates.Request
			if err := json.Unmarshal([]byte(`{"kind":"pbx-outgoing","name":"call","pbxInstanceId":"lab","pbxHost":"pbx.test","extension":"100","targetNumber":"200","authId":"alice","authPassword":"private-test"}`), &req); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal([]byte(tc.override), &req); err != nil {
				t.Fatal(err)
			}
			built, err := templates.Build(req, 0)
			if err == nil || strings.Contains(err.Error(), "private-test") || built.FlowData != "" {
				t.Fatal("expected validation failure without credentials or persistable data")
			}
		})
	}
}
