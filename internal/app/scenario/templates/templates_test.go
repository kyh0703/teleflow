package templates_test

import (
	"strings"
	"testing"
	"time"

	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
)

func TestLocalDTMFBuildsLoopbackRoundTrip(t *testing.T) {
	graph := compileTemplate(t, templates.Request{
		Kind: "local-dtmf", Name: "Local check", DTMFMode: "sip-info",
		PBXHost: "pbx.lab", PBXPort: 5060, Transport: "tcp",
	}, 39152)
	caller, receiver := graph.Instances["caller-trunk"], graph.Instances["receiver-trunk"]
	if caller == nil || receiver == nil {
		t.Fatal("expected independent caller and receiver trunks")
	}
	if caller.Config.PBXHost != "127.0.0.1" || caller.Config.PBXPort != "39152" || caller.Config.Kind != "trunk" || !receiver.Config.UseCustomLocalEndpoint || receiver.Config.LocalIP != "127.0.0.1" || receiver.Config.LocalPort != 39152 || receiver.Config.Kind != "trunk" {
		t.Fatal("caller must dial the receiver's actual loopback endpoint")
	}
	for _, chain := range []*domain.InstanceChain{caller, receiver} {
		if chain.Config.PBXHost != "127.0.0.1" || !strings.EqualFold(chain.Config.PBXTransport, "udp") {
			t.Errorf("%s must retain an explicit loopback UDP snapshot, even when a PBX is supplied", chain.Config.ID)
		}
	}
	a := requireChain(t, caller, "MakeCall", "Connected", "SendDTMF", "DtmfReceived", "Timeout", "Release")
	b := requireChain(t, receiver, "Incoming", "Answer", "DtmfReceived", "SendDTMF", "Disconnected")
	if a[2].Digits != "1" || b[2].ExpectedDigit != "1" || b[3].Digits != "#" || a[3].ExpectedDigit != "#" {
		t.Fatal("expected 1 from the caller and # in reply")
	}
	for _, step := range []*domain.GraphNode{a[2], a[3], b[2], b[3]} {
		if step.DTMFMode != domain.DTMFSIPInfo {
			t.Errorf("%s uses %q instead of SIP INFO", step.ID, step.DTMFMode)
		}
	}
	if a[4].Timeout < 180*time.Millisecond {
		t.Errorf("release can cut off final media frames after %s", a[4].Timeout)
	}
}

func TestLocalAudioTemplatesKeepMP3Paths(t *testing.T) {
	for _, kind := range []string{templates.LocalTransfer, templates.LocalHoldResume} {
		t.Run(kind, func(t *testing.T) {
			graph := compileTemplate(t, templates.Request{Kind: kind, Name: "Audio", AudioPath: "/tmp/voice.MP3", TransferTargetPort: 39153}, 39152)
			players := 0
			for _, node := range graph.Nodes {
				if node.Command != "PlayAudio" {
					continue
				}
				players++
				if node.FilePath != "/tmp/voice.MP3" || node.Data["measureRtp"] != true {
					t.Fatalf("wrong playback settings: %+v", node.Data)
				}
			}
			if players != 2 {
				t.Fatalf("expected both endpoints to play MP3, got %d", players)
			}
		})
	}
}

func TestLocalTransferTemplateTargetsOnlyLoopbackAndMeasuresBothDirections(t *testing.T) {
	const audio = "reference.wav"
	graph := compileTemplate(t, templates.Request{
		Kind: "local-transfer", Name: "Transfer", AudioPath: audio, TransferTargetPort: 39153,
		PBXHost: "pbx.lab", PBXPort: 5060, Transport: "tcp",
	}, 39152)
	peer, transferor, target := graph.Instances["peer"], graph.Instances["transferor"], graph.Instances["target"]
	if peer == nil || transferor == nil || target == nil {
		t.Fatal("transfer needs three independent scenario endpoints")
	}
	for _, chain := range []*domain.InstanceChain{peer, transferor, target} {
		if chain.Config.PBXHost != "127.0.0.1" || !strings.EqualFold(chain.Config.PBXTransport, "udp") || chain.Config.Register {
			t.Fatalf("local transfer could leave loopback: %+v", chain.Config)
		}
	}
	p := requireChain(t, peer, "MakeCall", "Connected", "Transferred", "PlayAudio", "Timeout", "Release")
	b := requireChain(t, transferor, "Incoming", "Answer", "Timeout", "BlindTransfer")
	c := requireChain(t, target, "Incoming", "Answer", "PlayAudio", "Disconnected")
	if peer.Config.PBXPort != "39152" || transferor.Config.LocalPort != 39152 || transferor.Config.PBXPort != "39153" ||
		target.Config.LocalPort != 39153 || p[0].Number != "200" || b[3].Number != "300" {
		t.Fatal("dial and transfer must reach their actual loopback listeners")
	}
	if p[3].FilePath != audio || c[2].FilePath != audio || p[3].Data["measureRtp"] != true || c[2].Data["measureRtp"] != true {
		t.Fatal("both sides must measure inbound RTP while playing the reference audio")
	}
}

func TestLocalHoldResumeOnlyMeasuresAfterBothEndpointsResume(t *testing.T) {
	graph := compileTemplate(t, templates.Request{
		Kind: "local-hold-resume", Name: "Hold and resume", AudioPath: "tone.wav", PBXHost: "ignored.invalid",
	}, 39153)
	caller, callee := graph.Instances["caller"], graph.Instances["receiver"]
	if caller == nil || callee == nil || caller.Config.PBXHost != "127.0.0.1" ||
		caller.Config.PBXPort != "39153" || callee.Config.LocalPort != 39153 || callee.Config.Register {
		t.Fatal("the demo must place a call only to its own loopback endpoint")
	}
	a := requireChain(t, caller, "MakeCall", "Connected", "Hold", "Timeout", "Retrieve", "PlayAudio", "Timeout", "Release")
	b := requireChain(t, callee, "Incoming", "Answer", "Held", "Retrieved", "PlayAudio", "Disconnected")
	for _, playback := range []*domain.GraphNode{a[5], b[4]} {
		if playback.FilePath != "tone.wav" || playback.Data["measureRtp"] != true {
			t.Fatalf("no post-resume measurement on %q", playback.InstanceID)
		}
	}
}

func TestLocalPRACKTemplateRunsRingingBeforeAnswerOnLoopback(t *testing.T) {
	graph := compileTemplate(t, templates.Request{Kind: "local-prack", Name: "PRACK check", PBXHost: "ignored.invalid"}, 39154)
	caller, receiver := graph.Instances["caller"], graph.Instances["receiver"]
	if caller == nil || receiver == nil || caller.Config.PBXHost != "127.0.0.1" ||
		caller.Config.PBXPort != "39154" || receiver.Config.LocalPort != 39154 || receiver.Config.Register {
		t.Fatal("the PRACK demo must dial its own UDP listener, without registration or a PBX")
	}
	a := requireChain(t, caller, "MakeCall", "Connected", "Timeout", "Release")
	b := requireChain(t, receiver, "Incoming", "Ringing", "Answer", "Disconnected")
	if a[0].Number != "200" || b[1].FilePath != "" {
		t.Fatal("the raw 180 demo must ring 200 without requiring an early-media file")
	}
}

func TestLocalSessionTimerTemplateKeepsCallOpenForRenewalOrExpiry(t *testing.T) {
	for _, skip := range []bool{false, true} {
		graph := compileTemplate(t, templates.Request{
			Kind: "local-session-timer", Name: "Session timer", SessionExpires: 90, SessionMinSE: 120, SkipSessionRefresh: skip,
		}, 39158)
		caller, receiver := graph.Instances["caller"], graph.Instances["receiver"]
		if caller == nil || receiver == nil || caller.Config.PBXHost != "127.0.0.1" || receiver.Config.LocalPort != 39158 || receiver.Config.Register {
			t.Fatal("local session timer scenario must remain on loopback")
		}
		b := requireChain(t, receiver, "Incoming", "Answer", "Disconnected")
		if b[0].Data["sessionMinSE"] != float64(120) {
			t.Fatal("the receiving endpoint must enforce the selected minimum before answering")
		}
		var a []*domain.GraphNode
		if skip {
			a = requireChain(t, caller, "MakeCall", "Connected", "Disconnected")
			if a[2].Timeout <= 120*time.Second || b[2].Timeout <= 120*time.Second {
				t.Fatal("expiry must not be confused with scenario shutdown before the negotiated deadline")
			}
		} else {
			a = requireChain(t, caller, "MakeCall", "Connected", "Timeout", "Release")
			if a[2].Timeout <= 60*time.Second || b[2].Timeout <= a[2].Timeout {
				t.Fatal("scenario must stay connected past the first refresh after a 422 retry")
			}
		}
		if a[0].Data["sessionExpires"] != float64(90) || a[0].Data["skipSessionRefresh"] != skip {
			t.Fatal("the caller must propose the configured interval and refresh only when enabled")
		}
	}
}

func TestIVRHandoffWaitsForRoutedExtensionAndRemoteRelease(t *testing.T) {
	graph := compileTemplate(t, templates.Request{
		Kind: "ivr-handoff", Name: "Lab IVR", PBXHost: "pbx.lab", PBXPort: 5072, Transport: "tcp",
		CallerNumber: "0100888", TargetNumber: "1000", Extension: "230", Digit: "4", RegisterAuth: true,
	}, 0)
	caller, receiver := graph.Instances["caller-trunk"], graph.Instances["receiver-phone"]
	if caller == nil || receiver == nil {
		t.Fatal("expected an outbound trunk and a registered destination phone")
	}
	for _, chain := range []*domain.InstanceChain{caller, receiver} {
		config := chain.Config
		if config.PBXHost != "pbx.lab" || config.PBXPort != "5072" || !strings.EqualFold(config.PBXTransport, "tcp") {
			t.Errorf("%s does not use the requested PBX endpoint", config.ID)
		}
	}
	if caller.Config.ANI != "0100888" || !receiver.Config.Register || receiver.Config.DN != "230" || receiver.Config.RegisterAuth || !receiver.Config.RequiresRegisterProfile || receiver.Config.AuthID != "" || receiver.Config.AuthPassword != "" {
		t.Error("expected configured caller identity and profile-required registration for the destination")
	}
	a := requireChain(t, caller, "MakeCall", "Connected", "Timeout", "SendDTMF", "Disconnected")
	b := requireChain(t, receiver, "Incoming", "Answer", "Release")
	if a[0].Number != "1000" || a[2].Timeout != time.Second || a[3].Digits != "4" || a[3].DTMFMode != domain.DTMFRTP {
		t.Fatal("caller must dial the IVR, let the prompt start, and send the selected digit")
	}
	if b[0].Data["calledNumber"] != "230" || b[0].Data["afterDtmfNodeId"] != a[3].ID || b[0].Timeout <= 0 || b[0].Timeout > time.Minute {
		t.Errorf("receiver must bound its wait and only accept the post-DTMF handoff to the extension")
	}
}

func TestRegisterProfileSavedTemplatesNeverPersistCredentials(t *testing.T) {
	for _, request := range []templates.Request{
		{Kind: templates.PBXOutgoing, Name: "PBX", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", TargetNumber: "200", RegisterAuth: true},
		{Kind: templates.IVRHandoff, Name: "IVR", PBXHost: "pbx.test", CallerNumber: "101", TargetNumber: "200", Extension: "300", Digit: "1", RegisterAuth: true},
	} {
		built, err := templates.Build(request, 0)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(built.FlowData, "private") || strings.Contains(built.FlowData, `"authId"`) || strings.Contains(built.FlowData, `"authPassword"`) {
			t.Fatalf("saved template contains credentials: %s", built.FlowData)
		}
		if !strings.Contains(built.FlowData, `"registerAuth":true`) {
			t.Fatalf("saved template omitted profile-required flag: %s", built.FlowData)
		}
	}
}

func TestRegisterProfileBuildRejectsInlineCredentials(t *testing.T) {
	for _, request := range []templates.Request{
		{Kind: templates.PBXOutgoing, Name: "PBX", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", TargetNumber: "200", AuthID: "alice"},
		{Kind: templates.PBXOutgoing, Name: "PBX", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", TargetNumber: "200", AuthPassword: "secret"},
		{Kind: templates.IVRHandoff, Name: "IVR", PBXHost: "pbx.test", CallerNumber: "101", TargetNumber: "200", Extension: "300", Digit: "1", AuthID: "alice", AuthPassword: "secret"},
		{Kind: templates.LocalDTMF, Name: "Local", RegisterAuth: true},
	} {
		if _, err := templates.Build(request, 0); err == nil {
			t.Errorf("accepted stored inline credentials or unsupported profile flags for %s", request.Kind)
		}
	}
}

func TestRegisterProfileBuildPhonePreservesInlineCredentials(t *testing.T) {
	request := templates.Request{Kind: templates.PBXIncoming, Name: "Phone", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", AuthID: " alice ", AuthPassword: " secret "}
	built, err := templates.BuildPhone(request)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(built.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	config := graph.Instances["pbx-phone"].Config
	if !config.RegisterAuth || config.AuthID != "alice" || config.AuthPassword != " secret " {
		t.Fatalf("ephemeral credentials changed: %+v", config)
	}
	for _, flags := range []templates.Request{
		{Kind: templates.PBXIncoming, Name: "Phone", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", RegisterAuth: true},
		{Kind: templates.PBXIncoming, Name: "Phone", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", RegisterAuth: true, AuthID: "alice", AuthPassword: "secret"},
		{Kind: templates.PBXIncoming, Name: "Phone", PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", AuthID: "alice"},
	} {
		if _, err := templates.BuildPhone(flags); err == nil {
			t.Errorf("accepted profile flag in ephemeral phone request: %+v", flags)
		}
	}
}

func TestTrunkLoadMeasuresLoopedMediaUntilRelease(t *testing.T) {
	seconds, measure := 12, true
	r := templates.Request{Kind: templates.TrunkLoad, Name: "Media", PBXHost: "127.0.0.1", CallerNumber: "100", TargetNumber: "200",
		CallDurationSeconds: &seconds, MeasureRTP: &measure, BuiltinAudio: "count-ko"}
	graph := compileTemplate(t, r, 0)
	play := requireChain(t, graph.Instances["trunk-pool"], "MakeCall", "Connected", "PlayAudio", "Release")[2]
	if play.BuiltinAudio != "count-ko" || play.Data["playbackMode"] != "loop" || play.Timeout != 12*time.Second || play.Data["measureRtp"] != true {
		t.Fatalf("wrong media window: %+v", play)
	}
	r.AudioPath = "other.wav"
	if _, err := templates.Build(r, 0); err == nil {
		t.Fatal("accepted conflicting audio sources")
	}
	r.BuiltinAudio = ""
	seconds = 0
	if _, err := templates.Build(r, 0); err == nil {
		t.Fatal("accepted unbounded load media")
	}
}

func TestTrunkLoadBuildsBoundedPool(t *testing.T) {
	for _, tc := range []struct {
		name                    string
		cps, concurrent, total  int
		wantCPS, wantConcurrent int
		wantTotal               int
	}{
		{name: "defaults", wantCPS: 2, wantConcurrent: 2, wantTotal: 10},
		{name: "explicit", cps: 3, concurrent: 4, total: 6, wantCPS: 3, wantConcurrent: 4, wantTotal: 6},
	} {
		t.Run(tc.name, func(t *testing.T) {
			graph := compileTemplate(t, templates.Request{
				Kind: "trunk-load", Name: "Lab load", PBXHost: "10.1.2.3", CallerNumber: "912", TargetNumber: "4300_1",
				CPS: tc.cps, Concurrency: tc.concurrent, TotalCalls: tc.total,
			}, 0)
			chain := graph.Instances["trunk-pool"]
			if chain == nil || chain.Pool == nil || chain.Pool.Kind != "trunkPool" {
				t.Fatal("expected a runnable trunk pool")
			}
			if got := chain.Pool; got.CPS != tc.wantCPS || got.ConcurrencyCalls != tc.wantConcurrent || got.MaxCalls != tc.wantTotal {
				t.Errorf("unexpected pool limits: %+v", got)
			}
			if !chain.Pool.ContinueOnCallFailure {
				t.Error("the load template must continue after a failed call")
			}
			if chain.Config.PBXPort != "5060" || !strings.EqualFold(chain.Config.PBXTransport, "udp") || chain.Config.ANI != "912" {
				t.Error("pool did not inherit the default PBX endpoint and requested ANI")
			}
			steps := requireChain(t, chain, "MakeCall", "Connected", "Timeout", "Release")
			if steps[0].Number != "4300_1" || steps[2].Timeout <= 0 {
				t.Error("pool must dial the requested number, hold each call briefly, and release")
			}
		})
	}
}

func TestBuildRejectsInvalidInputsWithoutEchoingCredentials(t *testing.T) {
	const password = "do-not-print-this"
	for _, tc := range []struct {
		field  string
		change func(*templates.Request)
	}{
		{"kind", func(r *templates.Request) { r.Kind = "unknown" }},
		{"name", func(r *templates.Request) { r.Name = " " }},
		{"pbxHost", func(r *templates.Request) { r.PBXHost = "sip:pbx.lab" }},
		{"pbxPort", func(r *templates.Request) { r.PBXPort = 65536 }},
		{"transport", func(r *templates.Request) { r.Transport = "tls" }},
		{"targetNumber", func(r *templates.Request) { r.TargetNumber = "1000@other.lab" }},
		{"callerNumber", func(r *templates.Request) { r.CallerNumber = "Anonymous" }},
		{"extension", func(r *templates.Request) { r.Extension = " " }},
		{"digit", func(r *templates.Request) { r.Digit = "12" }},
		{"dtmfMode", func(r *templates.Request) { r.DTMFMode = "INFO" }},
		{"authId", func(r *templates.Request) { r.AuthPassword = password }},
		{"cps", func(r *templates.Request) { r.Kind, r.CPS = "trunk-load", -1 }},
		{"concurrency", func(r *templates.Request) { r.Kind, r.Concurrency = "trunk-load", 1001 }},
		{"totalCalls", func(r *templates.Request) { r.Kind, r.TotalCalls = "trunk-load", 100001 }},
	} {
		t.Run(tc.field, func(t *testing.T) {
			request := templates.Request{
				Kind: "ivr-handoff", Name: "IVR", PBXHost: "pbx.lab", CallerNumber: "100", TargetNumber: "200", Extension: "300", Digit: "1",
			}
			tc.change(&request)
			built, err := templates.Build(request, 0)
			if err == nil || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("expected an error for invalid %s", tc.field)
			}
			if strings.Contains(err.Error(), password) || built.FlowData != "" {
				t.Fatal("validation failure returned sensitive or persistable flow data")
			}
		})
	}
}

func TestFailoverTemplatesVerifyPBXRoute(t *testing.T) {
	for _, tc := range []struct {
		kind           string
		name           string
		primarySteps   []string
		busy           bool
		ringSeconds    int
		wantRingMillis int
	}{
		{kind: "busy-failover", name: "busy", primarySteps: []string{"Incoming", "Reject"}, busy: true},
		{kind: "no-answer-failover", name: "no answer default", primarySteps: []string{"Incoming", "Ringing", "Disconnected"}, wantRingMillis: 5000},
		{kind: "no-answer-failover", name: "no answer at maximum", primarySteps: []string{"Incoming", "Ringing", "Disconnected"}, ringSeconds: 60, wantRingMillis: 60000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := templates.Request{
				Kind: tc.kind, Name: tc.name, PBXHost: "pbx.lab", PBXPort: 5072, Transport: "tcp",
				CallerNumber: "0100888", TargetNumber: "8100", PrimaryExtension: " 230 ", Extension: " 240 ",
			}
			if tc.busy {
				request.RegisterAuth = true
			}
			if tc.ringSeconds != 0 {
				request.RingSeconds = &tc.ringSeconds
			}
			graph := compileTemplate(t, request, 0)
			var caller, primary, backup *domain.InstanceChain
			for _, chain := range graph.Instances {
				config := chain.Config
				if config.PBXHost != "pbx.lab" || config.PBXPort != "5072" || !strings.EqualFold(config.PBXTransport, "tcp") {
					t.Errorf("%s does not use the requested PBX", config.ID)
				}
				switch {
				case config.Kind == "trunk" && config.ANI == "0100888" && !config.Register:
					caller = chain
				case config.Kind == "phone" && config.Register && config.DN == "230":
					primary = chain
				case config.Kind == "phone" && config.Register && config.DN == "240":
					backup = chain
				default:
					t.Errorf("unexpected SIP endpoint %s", config.ID)
				}
			}
			if len(graph.Instances) != 3 || caller == nil || primary == nil || backup == nil {
				t.Fatal("expected one caller trunk and separate registered primary and backup phones")
			}
			if tc.busy {
				if primary.Config.RegisterAuth || !primary.Config.RequiresRegisterProfile || backup.Config.RegisterAuth || !backup.Config.RequiresRegisterProfile ||
					primary.Config.AuthID != "" || primary.Config.AuthPassword != "" || backup.Config.AuthID != "" || backup.Config.AuthPassword != "" {
					t.Error("one registerAuth flag must mark both failover phones for the REGISTER profile")
				}
			} else if primary.Config.RegisterAuth || backup.Config.RegisterAuth || primary.Config.RequiresRegisterProfile || backup.Config.RequiresRegisterProfile {
				t.Error("both phones must support registration without digest credentials")
			}
			callerSteps := requireChain(t, caller, "MakeCall", "Connected", "Disconnected")
			primarySteps := requireChain(t, primary, tc.primarySteps...)
			backupSteps := requireChain(t, backup, "Incoming", "Answer", "Release")
			if callerSteps[0].Number != "8100" {
				t.Error("the trunk must dial the PBX route, not either registered phone directly")
			}
			if primarySteps[0].CalledNumber != "230" || backupSteps[0].CalledNumber != "240" {
				t.Error("both inbound legs must verify the PBX called the expected extension")
			}
			if backupSteps[0].Data["afterSignalNodeId"] != primarySteps[1].ID {
				t.Error("the backup INVITE must follow the primary phone's SIP response")
			}
			if tc.busy {
				if primarySteps[1].ResponseCode != 486 || backupSteps[0].Data["minSignalDelayMs"] != nil {
					t.Error("busy failover must follow a 486 rejection without a minimum delay")
				}
			} else {
				if got := backupSteps[0].Data["minSignalDelayMs"]; got != float64(tc.wantRingMillis) {
					t.Errorf("backup must arrive at least %d ms after ringing, got %v", tc.wantRingMillis, got)
				}
				if primarySteps[2].Timeout <= time.Duration(tc.wantRingMillis)*time.Millisecond {
					t.Error("the ringing primary must wait long enough for a PBX CANCEL")
				}
			}
			if callerSteps[1].Timeout < 10*time.Second+time.Duration(tc.wantRingMillis)*time.Millisecond ||
				backupSteps[0].Timeout <= callerSteps[1].Timeout || callerSteps[2].Timeout <= 0 {
				t.Error("the caller and backup must have bounded waits that allow time for PBX routing")
			}
		})
	}
}

func TestFailoverTemplatesRejectInvalidRouteInputs(t *testing.T) {
	const password = "do-not-print-this"
	for _, tc := range []struct {
		name   string
		field  string
		change func(*templates.Request)
	}{
		{"missing primary", "primaryExtension", func(r *templates.Request) { r.PrimaryExtension = "" }},
		{"nonnumeric primary", "primaryExtension", func(r *templates.Request) { r.PrimaryExtension = "23a" }},
		{"missing backup", "extension", func(r *templates.Request) { r.Extension = " " }},
		{"nonnumeric backup", "extension", func(r *templates.Request) { r.Extension = "abc" }},
		{"same phone", "distinct", func(r *templates.Request) { r.Extension = " 230 " }},
		{"inline auth ID", "authId", func(r *templates.Request) { r.AuthID = "backup-user"; r.AuthPassword = password }},
		{"negative ring interval", "ringSeconds", func(r *templates.Request) { seconds := -1; r.RingSeconds = &seconds }},
		{"zero ring interval", "ringSeconds", func(r *templates.Request) { seconds := 0; r.RingSeconds = &seconds }},
		{"excessive ring interval", "ringSeconds", func(r *templates.Request) { seconds := 61; r.RingSeconds = &seconds }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := templates.Request{
				Kind: "no-answer-failover", Name: "PBX route", PBXHost: "pbx.lab",
				CallerNumber: "100", TargetNumber: "8100", PrimaryExtension: "230", Extension: "240",
			}
			tc.change(&request)
			built, err := templates.Build(request, 0)
			if err == nil || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("expected an error for %s", tc.field)
			}
			if strings.Contains(err.Error(), password) || built.FlowData != "" {
				t.Fatal("validation failure returned sensitive or persistable flow data")
			}
		})
	}
}

func compileTemplate(t *testing.T, request templates.Request, loopbackPort int) *domain.ExecutionGraph {
	t.Helper()
	built, err := templates.Build(request, loopbackPort)
	if err != nil {
		t.Fatal(err)
	}
	filtered, err := compiler.FilterRunnableFlowData(built.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(filtered)
	if err != nil {
		t.Fatal(err)
	}
	return graph
}

func requireChain(t *testing.T, chain *domain.InstanceChain, steps ...string) []*domain.GraphNode {
	t.Helper()
	if len(chain.StartNodes) != 1 {
		t.Fatalf("%s: expected one start node, got %d", chain.Config.ID, len(chain.StartNodes))
	}
	node := chain.StartNodes[0]
	nodes := make([]*domain.GraphNode, 0, len(steps))
	for _, want := range steps {
		if node == nil {
			t.Fatalf("%s: chain ended before %s", chain.Config.ID, want)
		}
		if node.Command != want && node.Event != want {
			t.Fatalf("%s: expected %s, got command=%q event=%q", chain.Config.ID, want, node.Command, node.Event)
		}
		if node.FailureNext != nil || node.InstanceID != chain.Config.ID {
			t.Fatalf("%s: %s can mask failures or run on the wrong SIP endpoint", chain.Config.ID, node.ID)
		}
		nodes = append(nodes, node)
		node = node.SuccessNext
	}
	if node != nil {
		t.Fatalf("%s: unexpected action %s after final step", chain.Config.ID, node.ID)
	}
	return nodes
}
