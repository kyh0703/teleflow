package templates

import (
	"testing"
	"time"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/domain"
)

func TestSoakHoldsOneDialogForFullDuration(t *testing.T) {
	for _, seconds := range []int{3, 86400, 86401, 259200} {
		for _, mode := range []string{"registration", "call", "loopback"} {
			request := SoakRequest{Mode: mode, DurationSeconds: seconds}
			if mode != "loopback" {
				request.Phone = &Request{PBXInstanceID: "lab", PBXHost: "127.0.0.1", Extension: "300", RegisterIntervalSeconds: 180}
				if mode == "call" {
					request.Phone.TargetNumber = "400"
				}
			}
			scenario, err := BuildSoak(request)
			if err != nil {
				t.Fatalf("%s %ds: %v", mode, seconds, err)
			}
			graph, err := compiler.ParseScenario(scenario.FlowData)
			if err != nil {
				t.Fatal(err)
			}
			line := graph.Instances["pbx-phone"]
			if mode == "loopback" {
				if err := graph.ValidateLocalOnly(); err != nil {
					t.Fatal(err)
				}
				line = graph.Instances["caller"]
			} else if line == nil || !line.Config.Register || line.Config.DN != "300" || line.Config.RegisterIntervalSeconds != 180 {
				t.Fatalf("missing PBX registration snapshot: %+v", line)
			}
			if line == nil || len(line.StartNodes) != 1 {
				t.Fatalf("expected a single timed chain: %+v", line)
			}
			step := line.StartNodes[0]
			if mode == "registration" {
				if step.Event != "Timeout" || step.Timeout != time.Duration(seconds)*time.Second || step.SuccessNext != nil {
					t.Fatalf("registration attempted a call or did not hold: %+v", step)
				}
				continue
			}
			if step.Command != "MakeCall" || step.Data["sessionRefresher"] != "uac" || step.Data["sessionExpires"] == nil || step.SuccessNext.Event != "Connected" {
				t.Fatalf("missing refresh negotiation or answer barrier: %+v", step)
			}
			if mode == "call" && step.Number != "400" {
				t.Fatalf("wrong destination: %q", step.Number)
			}
			var held time.Duration
			step = step.SuccessNext.SuccessNext
			for step != nil && step.Command == "PlayAudio" {
				if step.Data["playbackMode"] != domain.PlaybackLoop || step.BuiltinAudio == "" || step.Data["measureRtp"] != true {
					t.Fatalf("no continuous measured RTP: %+v", step)
				}
				held += step.Timeout
				step = step.SuccessNext
			}
			if held != time.Duration(seconds)*time.Second || step == nil || step.Command != "Release" || step.SuccessNext != nil {
				t.Fatalf("%s %ds held %s then %+v", mode, seconds, held, step)
			}
		}
	}
}

func TestRegisterProfileSoakKeepsInlineCredentialsEphemeral(t *testing.T) {
	built, err := BuildSoak(SoakRequest{
		Mode: SoakRegistration, DurationSeconds: 10,
		Phone: &Request{PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", AuthID: "alice", AuthPassword: " secret "},
	})
	if err != nil {
		t.Fatal(err)
	}
	graph, err := compiler.ParseScenario(built.FlowData)
	if err != nil {
		t.Fatal(err)
	}
	config := graph.Instances["pbx-phone"].Config
	if !config.RegisterAuth || config.AuthID != "alice" || config.AuthPassword != " secret " {
		t.Fatalf("soak inline credentials changed: %+v", config)
	}
}

func TestRegisterProfileSoakRejectsProfileFlagsAndInlineCredentials(t *testing.T) {
	for _, request := range []SoakRequest{
		{Mode: SoakRegistration, DurationSeconds: 5, Phone: &Request{PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", RegisterAuth: true}},
		{Mode: SoakCall, DurationSeconds: 5, Phone: &Request{PBXInstanceID: "lab", PBXHost: "pbx.test", Extension: "100", AuthID: "alice", AuthPassword: "secret", RegisterAuth: true}},
	} {
		if _, err := BuildSoak(request); err == nil {
			t.Errorf("accepted profile flags mixed with soak request: %+v", request)
		}
	}
}

func TestSoakRejectsUnsafeConfiguration(t *testing.T) {
	phone := &Request{PBXInstanceID: "lab", PBXHost: "127.0.0.1", Extension: "300", TargetNumber: "400"}
	for _, cfg := range []SoakRequest{
		{Mode: "call", Phone: phone, DurationSeconds: 259201},
		{Mode: "registration", Phone: phone, DurationSeconds: 20},
		{Mode: "loopback", DurationSeconds: 0},
		{Mode: "loopback", DurationSeconds: -1},
		{Mode: "loopback", DurationSeconds: 2, Phone: phone},
		{Mode: "call", DurationSeconds: 5, Phone: phone, LossPercent: 1},
		{Mode: "call", DurationSeconds: 5, Phone: phone, DelayMS: 25},
		{Mode: "call", DurationSeconds: 5, Phone: phone, JitterMS: 5},
		{Mode: "loopback", DurationSeconds: 1, DelayMS: -1},
		{Mode: "loopback", DurationSeconds: 1, JitterMS: 501},
		{Mode: "loopback", DurationSeconds: 1, LossPercent: 101},
		{Mode: "call", DurationSeconds: 5},
		{Mode: "other", DurationSeconds: 5},
	} {
		if _, err := BuildSoak(cfg); err == nil {
			t.Errorf("accepted %+v", cfg)
		}
	}
}
