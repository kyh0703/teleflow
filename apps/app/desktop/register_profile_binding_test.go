package main

import (
	"context"
	"crypto/md5"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/icholy/digest"
	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/app/registerprofile"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/config"
	"teleflow/internal/core/execution/ports"
)

func TestRegisterOverlayBindingSwap(t *testing.T) {
	const launchKey = "TELEFLOW_REGISTER_PROFILE_BINDING_TEST"
	if os.Getenv(launchKey) == "" {
		home := t.TempDir()
		executable, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.CommandContext(t.Context(), executable, "-test.run=^TestRegisterOverlayBindingSwap$")
		cmd.Env = append(os.Environ(), launchKey+"=child", "HOME="+home, "XDG_CONFIG_HOME="+home, "AppData="+home)
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated workspace run: %v\n%s", err, output)
		}
		return
	}
	if err := config.InitializeWorkspace(); err != nil {
		t.Fatal(err)
	}
	dbPath, err := config.ScenarioDBPath()
	if err != nil {
		t.Fatal(err)
	}
	logPath, err := config.LogDBPath()
	if err != nil {
		t.Fatal(err)
	}
	app, err := openWorkspaceWithRegisterKeys(dbPath, logPath, &eventemitter.Recordings{}, newMemoryRegisterKeys(), emptyRegisterLegacy{})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	if err := app.ServiceStartup(ctx, application.ServiceOptions{}); err != nil {
		t.Fatal(err)
	}
	if err := app.engineBinding.ServiceStartup(ctx, application.ServiceOptions{}); err != nil {
		t.Fatal(err)
	}
	if err := app.scenarioBinding.ServiceStartup(ctx, application.ServiceOptions{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := app.ServiceShutdown(); err != nil {
			t.Error(err)
		}
	})

	pbx, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer pbx.Close()
	port := pbx.LocalAddr().(*net.UDPAddr).Port
	scenarioID, err := app.CreateScenarioFromTemplate(templates.Request{
		Kind: templates.PBXIncoming, Name: "REGISTER binding swap", Extension: "0200", PBXInstanceID: "loopback-pbx",
		PBXHost: "127.0.0.1", PBXPort: port, Transport: "UDP", RegisterAuth: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	stored, err := app.scenarioBinding.LoadScenario(scenarioID)
	if err != nil || stored.FlowSHA256 == "" || strings.Contains(stored.FlowData, "authPassword") || strings.Contains(stored.FlowData, "profileId") {
		t.Fatalf("stored scenario contains private auth data or no digest: %+v %v", stored, err)
	}
	profileA, err := app.SaveRegisterProfile("default", registerprofile.Input{
		Name: "A", Interval: 120,
		Accounts: []registerprofile.AccountInput{{DN: "0200", AuthID: "alice", Password: "alice-pass"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	profileB, err := app.SaveRegisterProfile("default", registerprofile.Input{
		Name: "B", Interval: 600,
		Default: &registerprofile.DefaultInput{AuthID: "bob", Password: "bob-pass"},
	})
	if err != nil {
		t.Fatal(err)
	}
	profileC, err := app.SaveRegisterProfile("default", registerprofile.Input{
		Name:     "C",
		Accounts: []registerprofile.AccountInput{{DN: "0999", Password: "other-pass"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := app.engineBinding.StartScenario(scenarioID, nil); !errors.Is(err, registerprofile.ErrRequired) {
		t.Fatalf("run without profile approval = %v", err)
	}
	if app.execution.IsRunning() {
		t.Fatal("unapproved run remained active")
	}
	if err := pbx.SetReadDeadline(time.Now().Add(50 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := pbx.ReadFromUDP(make([]byte, 65535)); err == nil {
		t.Fatal("unapproved run opened a SIP socket")
	} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
		t.Fatalf("unexpected no-approval packet check error: %v", err)
	}
	unmatched := &ports.RegisterApproval{WorkspaceID: "default", FlowSHA256: stored.FlowSHA256, ProfileID: profileC.ID, Revision: profileC.Revision}
	if err := app.engineBinding.StartScenario(scenarioID, unmatched); !errors.Is(err, registerprofile.ErrUnmatched) || !strings.Contains(err.Error(), "0200") {
		t.Fatalf("run with a profile lacking the DN = %v", err)
	}
	if app.execution.IsRunning() {
		t.Fatal("unmatched run remained active")
	}
	if err := pbx.SetReadDeadline(time.Now().Add(50 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := pbx.ReadFromUDP(make([]byte, 65535)); err == nil {
		t.Fatal("unmatched run opened a SIP socket")
	} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
		t.Fatalf("unexpected unmatched packet check error: %v", err)
	}

	for _, tc := range []struct {
		profile  registerprofile.Profile
		username string
		password string
	}{
		{profileA, "alice", "alice-pass"},
		{profileB, "bob", "bob-pass"},
	} {
		approval := &ports.RegisterApproval{
			WorkspaceID: "default",
			FlowSHA256:  stored.FlowSHA256,
			ProfileID:   tc.profile.ID,
			Revision:    tc.profile.Revision,
		}
		started := make(chan error, 1)
		go func() { started <- app.engineBinding.StartScenario(scenarioID, approval) }()
		startedReturned := false
		select {
		case startErr := <-started:
			startedReturned = true
			if startErr != nil {
				t.Fatalf("scenario start failed before REGISTER: %v", startErr)
			}
		default:
		}
		initial, remote := readDesktopRegisterRequest(t, pbx, sip.REGISTER)
		if initial.From().Address.User != "0200" || initial.To().Address.User != "0200" ||
			initial.Contact() == nil || initial.Contact().Address.User != "0200" ||
			initial.GetHeader("Expires").Value() != fmt.Sprint(tc.profile.Interval) {
			t.Fatalf("initial REGISTER changed scenario DN or expiry: %s", initial)
		}
		challenge := sip.NewResponseFromRequest(initial, 401, "Unauthorized", nil)
		challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="binding-nonce", algorithm=MD5`))
		writeDesktopSIPMessage(t, pbx, remote, challenge)
		register, remote := readDesktopRegisterRequest(t, pbx, sip.REGISTER)
		parsed, parseErr := digest.ParseCredentials(register.GetHeader("Authorization").Value())
		hash := func(text string) string { return fmt.Sprintf("%x", md5.Sum([]byte(text))) }
		want := hash(hash(tc.username+":pbx:"+tc.password) + ":binding-nonce:" + hash("REGISTER:"+register.Recipient.String()))
		if parseErr != nil || parsed.Username != tc.username || parsed.Response != want ||
			register.CallID().Value() != initial.CallID().Value() || register.CSeq().SeqNo <= initial.CSeq().SeqNo ||
			register.From().Address.User != "0200" || register.To().Address.User != "0200" ||
			register.Contact() == nil || register.Contact().Address.User != "0200" ||
			register.GetHeader("Expires").Value() != fmt.Sprint(tc.profile.Interval) {
			t.Fatalf("selected profile was not used for REGISTER: %v", parseErr)
		}
		writeDesktopSIPMessage(t, pbx, remote, sip.NewResponseFromRequest(register, 200, "OK", nil))
		if !startedReturned {
			if err := <-started; err != nil {
				t.Fatal(err)
			}
		}
		stopped := make(chan error, 1)
		go func() { stopped <- app.engineBinding.StopScenario() }()
		unregister, remote := readDesktopRegisterRequest(t, pbx, sip.REGISTER)
		if unregister.CallID().Value() != register.CallID().Value() || unregister.GetHeader("Expires").Value() != "0" ||
			unregister.Contact() == nil || unregister.Contact().Address.String() != register.Contact().Address.String() {
			t.Fatal("profile swap did not unregister the original contact")
		}
		writeDesktopSIPMessage(t, pbx, remote, sip.NewResponseFromRequest(unregister, 200, "OK", nil))
		if err := <-stopped; err != nil {
			t.Fatal(err)
		}
	}
	storedAfter, err := app.scenarioBinding.LoadScenario(scenarioID)
	if err != nil || storedAfter.FlowData != stored.FlowData || storedAfter.FlowSHA256 != stored.FlowSHA256 {
		t.Fatalf("profile swap changed stored flow: %+v %v", storedAfter, err)
	}
}

func readDesktopRegisterRequest(t *testing.T, peer *net.UDPConn, method sip.RequestMethod) (*sip.Request, *net.UDPAddr) {
	t.Helper()
	if err := peer.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var packet [65535]byte
	length, address, err := peer.ReadFromUDP(packet[:])
	if err != nil {
		t.Fatalf("read SIP %s: %v", method, err)
	}
	message, err := sip.ParseMessage(packet[:length])
	if err != nil {
		t.Fatal(err)
	}
	request, ok := message.(*sip.Request)
	if !ok || request.Method != method {
		t.Fatalf("expected SIP %s request, got %s", method, message)
	}
	return request, address
}

func writeDesktopSIPMessage(t *testing.T, peer *net.UDPConn, address *net.UDPAddr, message sip.Message) {
	t.Helper()
	if _, err := peer.WriteToUDP([]byte(message.String()), address); err != nil {
		t.Fatal(err)
	}
}
