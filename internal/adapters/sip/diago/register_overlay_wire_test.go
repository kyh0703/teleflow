package diago

import (
	"context"
	"crypto/md5"
	"errors"
	"fmt"
	"net"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/google/uuid"
	"github.com/icholy/digest"

	"teleflow/internal/app/registerprofile"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

type registerOverlayPBX struct {
	t         *testing.T
	socket    *net.UDPConn
	deadline  time.Time
	accounts  map[string]domain.DNAccount
	initial   map[string]*sip.Request
	contacts  map[string]string
	forbidden map[string]struct{}
	secrets   []string
}

func newRegisterOverlayPBX(t *testing.T, ctx context.Context, accounts map[string]domain.DNAccount) *registerOverlayPBX {
	t.Helper()
	deadline, _ := ctx.Deadline()
	pbx := &registerOverlayPBX{
		t: t, socket: prackWireSocket(t, ctx), deadline: deadline, accounts: accounts,
		initial: make(map[string]*sip.Request), contacts: make(map[string]string), forbidden: make(map[string]struct{}),
	}
	for _, account := range accounts {
		pbx.secrets = append(pbx.secrets, account.Password)
	}
	return pbx
}

func (p *registerOverlayPBX) port() int { return p.socket.LocalAddr().(*net.UDPAddr).Port }

func (p *registerOverlayPBX) registrar() string { return fmt.Sprintf("127.0.0.1:%d", p.port()) }

func (p *registerOverlayPBX) read() (*sip.Request, *net.UDPAddr) {
	p.t.Helper()
	var packet [8192]byte
	n, remote, err := p.socket.ReadFromUDP(packet[:])
	if err != nil {
		p.t.Fatalf("read SIP request: %v", err)
	}
	message, err := sip.ParseMessage(packet[:n])
	if err != nil {
		p.t.Fatal(err)
	}
	request, ok := message.(*sip.Request)
	if !ok {
		p.t.Fatalf("expected a SIP request, got %s", message)
	}
	return request, remote
}

func (p *registerOverlayPBX) reply(request *sip.Request, remote *net.UDPAddr, status int, reason string) {
	p.t.Helper()
	writePRACKWire(p.t, p.socket, remote, sip.NewResponseFromRequest(request, status, reason, nil))
}

func (p *registerOverlayPBX) requireSilence(why string) {
	p.t.Helper()
	if err := p.socket.SetReadDeadline(time.Now().Add(100 * time.Millisecond)); err != nil {
		p.t.Fatal(err)
	}
	var packet [8192]byte
	if n, _, err := p.socket.ReadFromUDP(packet[:]); err == nil {
		p.t.Fatalf("%s: unexpected SIP packet\n%s", why, packet[:n])
	} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
		p.t.Fatalf("%s: %v", why, err)
	}
	if err := p.socket.SetReadDeadline(p.deadline); err != nil {
		p.t.Fatal(err)
	}
}

func (p *registerOverlayPBX) authenticate() (string, *sip.Request, *net.UDPAddr) {
	p.t.Helper()
	for {
		request, remote := p.read()
		if request.Method != sip.REGISTER {
			p.t.Fatalf("%s arrived before every REGISTER was accepted:\n%s", request.Method, request)
		}
		dn := request.To().Address.User
		account, known := p.accounts[dn]
		if !known || request.From().Address.User != dn || request.Contact() == nil || request.Contact().Address.User != dn {
			p.t.Fatalf("REGISTER changed the scenario DN:\n%s", request)
		}
		header := headerValue(request.GetHeader("Authorization"))
		if header == "" {
			if _, repeated := p.initial[dn]; repeated {
				p.t.Fatalf("DN %s registered again without credentials", dn)
			}
			p.initial[dn] = request
			challenge := sip.NewResponseFromRequest(request, 401, "Unauthorized", nil)
			challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="nonce-`+dn+`", algorithm=MD5`))
			writePRACKWire(p.t, p.socket, remote, challenge)
			p.secrets = append(p.secrets, "nonce-"+dn)
			continue
		}
		initial := p.initial[dn]
		credentials, err := digest.ParseCredentials(header)
		hash := func(text string) string { return fmt.Sprintf("%x", md5.Sum([]byte(text))) }
		want := hash(hash(account.AuthID+":pbx:"+account.Password) + ":nonce-" + dn + ":" + hash("REGISTER:"+request.Recipient.String()))
		if err != nil || initial == nil || credentials.Username != account.AuthID || credentials.Response != want ||
			request.CallID().Value() != initial.CallID().Value() || request.CSeq().SeqNo <= initial.CSeq().SeqNo {
			p.t.Fatalf("DN %s did not authenticate as %q: %v\n%s", dn, account.AuthID, err, request)
		}
		p.secrets = append(p.secrets, want)
		p.contacts[dn] = request.Contact().Address.String()
		return dn, request, remote
	}
}

func (p *registerOverlayPBX) drain(unregister []string, ack string) {
	p.t.Helper()
	pending := make(map[string]struct{}, len(unregister))
	for _, dn := range unregister {
		pending[dn] = struct{}{}
	}
	for len(pending) != 0 || ack != "" {
		request, remote := p.read()
		switch request.Method {
		case sip.ACK:
			if ack == "" || request.CallID().Value() != ack {
				p.t.Fatalf("unexpected ACK:\n%s", request)
			}
			ack = ""
		case sip.REGISTER:
			dn := request.To().Address.User
			if _, ok := pending[dn]; !ok || headerValue(request.GetHeader("Expires")) != "0" || request.Contact() == nil || request.Contact().Address.String() != p.contacts[dn] {
				p.t.Fatalf("cleanup did not unregister the exact DN contact:\n%s", request)
			}
			delete(pending, dn)
			p.reply(request, remote, 200, "OK")
		default:
			p.t.Fatalf("unexpected %s during cleanup:\n%s", request.Method, request)
		}
	}
}

func registerOverlayRun(t *testing.T, ctx context.Context, flow string, accounts map[string]domain.DNAccount) (*Engine, *TestEventEmitter, <-chan error, *int) {
	t.Helper()
	engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
	scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", "REGISTER overlay", flow)
	if err != nil {
		t.Fatal(err)
	}
	calls := new(int)
	engine.SetRegisterProfileResolver(func(_ context.Context, workspaceID, profileID, revision string, dns []string) (domain.RegisterOverlay, error) {
		*calls++
		if workspaceID != "workspace" || profileID != "profile" || revision != "revision" {
			return domain.RegisterOverlay{}, errors.New("unexpected profile scope")
		}
		return registerOverlayLookup(accounts, dns), nil
	})
	engine.SetContext(ports.WithRegisterApproval(ctx, &ports.RegisterApproval{
		WorkspaceID: "workspace", FlowSHA256: registerProfileDigest(scenario.FlowData), ProfileID: "profile", Revision: "revision",
	}))
	started := make(chan error, 1)
	go func() { started <- engine.StartScenario(scenario.ID) }()
	t.Cleanup(func() {
		if engine.IsRunning() {
			_ = engine.StopScenario()
		}
	})
	return engine, events, started, calls
}

func waitRegisterOverlayRun(t *testing.T, ctx context.Context, engine *Engine) {
	t.Helper()
	engine.mu.Lock()
	done := engine.runDone
	engine.mu.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-ctx.Done():
			t.Fatalf("scenario cleanup did not finish: %v", ctx.Err())
		}
	}
	if engine.IsRunning() {
		t.Fatal("scenario remained running after cleanup")
	}
}

type registerOverlayReport struct {
	final map[string]any
	items []map[string]any
}

func registerOverlayReports(t *testing.T, events *TestEventEmitter, secrets []string) map[string]registerOverlayReport {
	t.Helper()
	reports := make(map[string]registerOverlayReport)
	started := false
	for _, event := range events.GetEvents() {
		if event.Name == EventStarted {
			started = true
		}
		if event.Name != ports.EventRegistration {
			continue
		}
		if started {
			t.Fatalf("registration reported after %s: %+v", EventStarted, event.Data)
		}
		text := fmt.Sprint(event.Data)
		for _, secret := range secrets {
			if strings.Contains(text, secret) {
				t.Fatalf("registration event leaked %q: %s", secret, text)
			}
		}
		instance, _ := event.Data["instanceId"].(string)
		report := reports[instance]
		if report.final != nil {
			t.Fatalf("instance %s reported after done: %+v", instance, event.Data)
		}
		items, _ := event.Data["items"].([]map[string]any)
		report.items = append(report.items, items...)
		if event.Data["done"] == true {
			report.final = event.Data
		}
		reports[instance] = report
	}
	return reports
}

func requireRegisterOverlayTotals(t *testing.T, report registerOverlayReport, total, registered, failed int) {
	t.Helper()
	if report.final == nil || report.final["total"] != total || report.final["registered"] != registered || report.final["failed"] != failed || report.final["scenarioId"] == "" {
		t.Fatalf("final registration event = %+v, want total=%d registered=%d failed=%d", report.final, total, registered, failed)
	}
}

func requireRegisterOverlayItem(t *testing.T, report registerOverlayReport, want map[string]any) {
	t.Helper()
	for _, item := range report.items {
		if item["dn"] != want["dn"] || item["registrar"] != want["registrar"] {
			continue
		}
		for key, value := range want {
			if item[key] != value {
				t.Fatalf("registration item %+v, want %s=%v", item, key, value)
			}
		}
		if len(item) != 7 {
			t.Fatalf("registration item has unexpected fields: %+v", item)
		}
		return
	}
	t.Fatalf("no registration item for DN %v at %v in %+v", want["dn"], want["registrar"], report.items)
}

func TestRegisterOverlayPoolRegistersEveryDNBeforeCalling(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	accounts := map[string]domain.DNAccount{
		"0200": {AuthID: "0200", Password: "range-pass"},
		"0201": {AuthID: "carol", Password: "carol-pass"},
		"0202": {AuthID: "0202", Password: "range-pass"},
		"0203": {AuthID: "0203", Password: "range-pass"},
	}
	pbx := newRegisterOverlayPBX(t, ctx, accounts)
	flow := fmt.Sprintf(`{"nodes":[{"id":"pool","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"0200","endDn":"0203","pbxHost":"127.0.0.1","pbxPort":"%d","registerIntervalSeconds":75,"cps":1,"maxCall":1,"concurrencyCall":1}},{"id":"dial","type":"command","data":{"sipInstanceId":"pool","command":"MakeCall","number":"3100","timeout":1000}}],"edges":[{"source":"pool","target":"dial"}]}`, pbx.port())
	engine, events, started, resolverCalls := registerOverlayRun(t, ctx, flow, accounts)

	accepted := make([]string, 0, 4)
	for len(accepted) < 4 {
		dn, register, remote := pbx.authenticate()
		if slices.Contains(accepted, dn) {
			t.Fatalf("DN %s authenticated twice", dn)
		}
		if headerValue(register.GetHeader("Expires")) != "75" {
			t.Fatalf("pool DN %s did not send the PBX register interval 75:\n%s", dn, register)
		}
		accepted = append(accepted, dn)
		if len(accepted) == 4 {
			pbx.requireSilence("call started before the fourth REGISTER was accepted")
			if len(events.GetEventsByName(EventStarted)) != 0 {
				t.Fatal("scenario started before the fourth REGISTER was accepted")
			}
		}
		pbx.reply(register, remote, 200, "OK")
	}
	if err := <-started; err != nil {
		t.Fatalf("scenario start failed: %v", err)
	}
	invite, remote := pbx.read()
	if invite.Method != sip.INVITE || !slices.Contains(accepted, invite.From().Address.User) || invite.Recipient.User != "3100" {
		t.Fatalf("pool call changed DN or target after registration:\n%s", invite)
	}
	pbx.reply(invite, remote, 486, "Busy Here")
	pbx.drain(accepted, invite.CallID().Value())
	waitRegisterOverlayRun(t, ctx, engine)
	if *resolverCalls != 1 {
		t.Fatalf("pool profile was resolved %d times", *resolverCalls)
	}
	report := registerOverlayReports(t, events, pbx.secrets)["pool"]
	requireRegisterOverlayTotals(t, report, 4, 4, 0)
	if len(report.items) != 4 {
		t.Fatalf("pool reported %d DN results, want 4: %+v", len(report.items), report.items)
	}
	for dn, account := range accounts {
		requireRegisterOverlayItem(t, report, map[string]any{
			"dn": dn, "status": "registered", "code": 200, "reason": "", "authUser": account.AuthID, "registrar": pbx.registrar(), "expires": 75,
		})
	}
}

func TestRegisterOverlayPoolStopsAtRejectedMemberAndReportsExactCounts(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name       string
		workers    int
		registered []string
	}{
		{"one at a time", 1, []string{"0200", "0201"}},
		{"in flight together", 16, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			workers := startPoolRegisterWorkers
			startPoolRegisterWorkers = tc.workers
			t.Cleanup(func() { startPoolRegisterWorkers = workers })
			ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
			defer cancel()
			accounts := map[string]domain.DNAccount{
				"0200": {AuthID: "0200", Password: "range-pass"},
				"0201": {AuthID: "carol", Password: "carol-pass"},
				"0202": {AuthID: "0202", Password: "range-pass"},
				"0203": {AuthID: "0203", Password: "range-pass"},
			}
			pbx := newRegisterOverlayPBX(t, ctx, accounts)
			flow := fmt.Sprintf(`{"nodes":[{"id":"pool","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"0200","endDn":"0203","pbxHost":"127.0.0.1","pbxPort":"%d","cps":1,"maxCall":1,"concurrencyCall":1}},{"id":"dial","type":"command","data":{"sipInstanceId":"pool","command":"MakeCall","number":"3100","timeout":1000}}],"edges":[{"source":"pool","target":"dial"}]}`, pbx.port())
			engine, events, started, _ := registerOverlayRun(t, ctx, flow, accounts)

			var rejected *sip.Request
			var rejectedRemote *net.UDPAddr
			for attempts := len(tc.registered) + 1; attempts > 0 || tc.workers > 1 && len(pbx.contacts) < 4; attempts-- {
				dn, register, remote := pbx.authenticate()
				switch {
				case dn == "0202":
					rejected, rejectedRemote = register, remote
				case slices.Contains(tc.registered, dn):
					pbx.reply(register, remote, 200, "OK")
				case tc.workers == 1:
					t.Fatalf("DN %s registered out of order", dn)
				}
			}
			pbx.reply(rejected, rejectedRemote, 403, "Forbidden")
			pbx.drain(tc.registered, "")
			err := <-started
			if err == nil || !strings.Contains(err.Error(), "0202") {
				t.Fatalf("rejected pool member did not fail the run: %v", err)
			}
			for _, secret := range pbx.secrets {
				if strings.Contains(err.Error(), secret) {
					t.Fatalf("registration failure leaked %q: %v", secret, err)
				}
			}
			pbx.requireSilence("rejected pool kept sending SIP")
			if engine.IsRunning() || len(events.GetEventsByName(EventStarted)) != 0 {
				t.Fatal("scenario started after a pool member was rejected")
			}
			report := registerOverlayReports(t, events, pbx.secrets)["pool"]
			requireRegisterOverlayTotals(t, report, 4, len(tc.registered), 1)
			if len(report.items) != len(tc.registered)+1 {
				t.Fatalf("pool reported %d DN results, want %d: %+v", len(report.items), len(tc.registered)+1, report.items)
			}
			for _, dn := range tc.registered {
				requireRegisterOverlayItem(t, report, map[string]any{"dn": dn, "status": "registered", "code": 200, "reason": "", "authUser": accounts[dn].AuthID, "registrar": pbx.registrar(), "expires": 300})
			}
			requireRegisterOverlayItem(t, report, map[string]any{"dn": "0202", "status": "failed", "code": 403, "reason": "Forbidden", "authUser": "0202", "registrar": pbx.registrar(), "expires": 0})
			failed := false
			for _, event := range events.GetEventsByName(EventInstanceState) {
				failed = failed || event.Data["instanceId"] == "pool" && event.Data["newState"] == NodeStateFailed
			}
			if !failed {
				t.Fatal("rejected pool was not reported as a failed instance")
			}
		})
	}
}

func TestRegisterOverlayUnmatchedDNStopsBeforeAnyPacket(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	accounts := map[string]domain.DNAccount{
		"0200": {AuthID: "alice", Password: "alice-pass"},
		"0300": {AuthID: "0300", Password: "range-pass"},
	}
	pbx := newRegisterOverlayPBX(t, ctx, accounts)
	flow := fmt.Sprintf(`{"nodes":[{"id":"phone","type":"phone","data":{"dn":"0200","pbxHost":"127.0.0.1","pbxPort":"%d","registerAuth":true}},{"id":"pool","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"0300","endDn":"0301","pbxHost":"127.0.0.1","pbxPort":"%d","cps":1,"maxCall":1,"concurrencyCall":1}}],"edges":[]}`, pbx.port(), pbx.port())
	engine, events, started, resolverCalls := registerOverlayRun(t, ctx, flow, accounts)
	err := <-started
	if !errors.Is(err, registerprofile.ErrUnmatched) || err.Error() != "register_profile_unmatched: 0301" {
		t.Fatalf("unmatched DN error = %v", err)
	}
	if *resolverCalls != 1 {
		t.Fatalf("resolver calls = %d, want 1", *resolverCalls)
	}
	pbx.requireSilence("unmatched profile reached the PBX")
	if engine.IsRunning() || len(events.GetEvents()) != 0 {
		t.Fatalf("unmatched profile started the run: running=%v events=%+v", engine.IsRunning(), events.GetEvents())
	}
}

func TestRegisterOverlayRedundantPairIsReadyBeforeCalling(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	accounts := map[string]domain.DNAccount{"0200": {AuthID: "alice", Password: "alice-pass"}}
	primary, secondary := newRegisterOverlayPBX(t, ctx, accounts), newRegisterOverlayPBX(t, ctx, accounts)
	flow := fmt.Sprintf(`{"nodes":[{"id":"phone","type":"phone","data":{"dn":"0200","pbxHost":"127.0.0.1","pbxPort":"%d","registerAuth":true,"registerIntervalSeconds":90,"registrationPolicy":"dual","secondaryHost":"127.0.0.1","secondaryPort":%d,"secondaryRegisterIntervalSeconds":45}},{"id":"dial","type":"command","data":{"sipInstanceId":"phone","command":"MakeCall","number":"3100","timeout":1000}}],"edges":[{"source":"phone","target":"dial"}]}`, primary.port(), secondary.port())
	engine, events, started, _ := registerOverlayRun(t, ctx, flow, accounts)

	_, first, firstRemote := primary.authenticate()
	_, second, secondRemote := secondary.authenticate()
	if headerValue(first.GetHeader("Expires")) != "90" || headerValue(second.GetHeader("Expires")) != "45" {
		t.Fatal("registrars did not receive their own PBX register intervals")
	}
	primary.reply(first, firstRemote, 200, "OK")
	primary.requireSilence("call started before the secondary registrar answered")
	if len(events.GetEventsByName(EventStarted)) != 0 || len(events.GetEventsByName(ports.EventRegistration)) != 0 {
		t.Fatal("scenario progressed before the registrar pair was ready")
	}
	secondary.reply(second, secondRemote, 200, "OK")
	if err := <-started; err != nil {
		t.Fatalf("scenario start failed: %v", err)
	}
	invite, remote := primary.read()
	if invite.Method != sip.INVITE || invite.From().Address.User != "0200" || invite.Recipient.User != "3100" {
		t.Fatalf("call changed DN or target after registration:\n%s", invite)
	}
	primary.reply(invite, remote, 486, "Busy Here")
	primary.drain([]string{"0200"}, invite.CallID().Value())
	secondary.drain([]string{"0200"}, "")
	waitRegisterOverlayRun(t, ctx, engine)
	report := registerOverlayReports(t, events, append(primary.secrets, secondary.secrets...))["phone"]
	requireRegisterOverlayTotals(t, report, 1, 1, 0)
	if len(report.items) != 2 || len(events.GetEventsByName(ports.EventRegistration)) != 1 {
		t.Fatalf("registrar pair reported %+v", events.GetEventsByName(ports.EventRegistration))
	}
	for pbx, expires := range map[*registerOverlayPBX]int{primary: 90, secondary: 45} {
		requireRegisterOverlayItem(t, report, map[string]any{"dn": "0200", "status": "registered", "code": 200, "reason": "", "authUser": "alice", "registrar": pbx.registrar(), "expires": expires})
	}
}

func TestRegisterOverlayRegistrationEventOmitsAuthUserWithoutChallenge(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name          string
		registerAuth  bool
		accounts      map[string]domain.DNAccount
		resolverCalls int
	}{
		{"authentication off", false, nil, 0},
		{"profile account without a password", true, map[string]domain.DNAccount{"0200": {AuthID: "alice"}}, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
			defer cancel()
			pbx := newRegisterOverlayPBX(t, ctx, nil)
			flow := fmt.Sprintf(`{"nodes":[{"id":"phone","type":"phone","data":{"dn":"0200","pbxHost":"127.0.0.1","pbxPort":"%d","registerAuth":%t,"registerIntervalSeconds":90}},{"id":"wait","type":"event","data":{"sipInstanceId":"phone","event":"Timeout","timeout":10}}],"edges":[{"source":"phone","target":"wait"}]}`, pbx.port(), tc.registerAuth)
			engine, events, started, resolverCalls := registerOverlayRun(t, ctx, flow, tc.accounts)
			register, remote := pbx.read()
			if register.Method != sip.REGISTER || register.GetHeader("Authorization") != nil {
				t.Fatalf("unexpected first request:\n%s", register)
			}
			accepted := sip.NewResponseFromRequest(register, 200, "OK", nil)
			accepted.AppendHeader(sip.NewHeader("Expires", "45"))
			writePRACKWire(t, pbx.socket, remote, accepted)
			if err := <-started; err != nil {
				t.Fatalf("scenario start failed: %v", err)
			}
			pbx.contacts["0200"] = register.Contact().Address.String()
			pbx.drain([]string{"0200"}, "")
			waitRegisterOverlayRun(t, ctx, engine)
			if *resolverCalls != tc.resolverCalls {
				t.Fatalf("profile was resolved %d times, want %d", *resolverCalls, tc.resolverCalls)
			}
			report := registerOverlayReports(t, events, nil)["phone"]
			requireRegisterOverlayTotals(t, report, 1, 1, 0)
			requireRegisterOverlayItem(t, report, map[string]any{"dn": "0200", "status": "registered", "code": 200, "reason": "", "authUser": "", "registrar": pbx.registrar(), "expires": 45})
		})
	}
}

func TestRegisterOverlayChallengedDNWithoutPasswordReportsTheRefusal(t *testing.T) {
	requireUDPNetworking(t)
	workers := startPoolRegisterWorkers
	startPoolRegisterWorkers = 1
	t.Cleanup(func() { startPoolRegisterWorkers = workers })
	for _, tc := range []struct {
		instance   string
		flow       string
		registered []string
	}{
		{"phone", `{"nodes":[{"id":"phone","type":"phone","data":{"dn":"0201","pbxHost":"127.0.0.1","pbxPort":"%d","registerAuth":true,"registerIntervalSeconds":90}},{"id":"wait","type":"event","data":{"sipInstanceId":"phone","event":"Timeout","timeout":10}}],"edges":[{"source":"phone","target":"wait"}]}`, nil},
		{"pool", `{"nodes":[{"id":"pool","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"0200","endDn":"0201","pbxHost":"127.0.0.1","pbxPort":"%d","cps":1,"maxCall":1,"concurrencyCall":1}},{"id":"dial","type":"command","data":{"sipInstanceId":"pool","command":"MakeCall","number":"3100","timeout":1000}}],"edges":[{"source":"pool","target":"dial"}]}`, []string{"0200"}},
	} {
		t.Run(tc.instance, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
			defer cancel()
			accounts := map[string]domain.DNAccount{"0200": {AuthID: "alice", Password: "alice-pass"}, "0201": {AuthID: "bob"}}
			pbx := newRegisterOverlayPBX(t, ctx, accounts)
			engine, events, started, _ := registerOverlayRun(t, ctx, fmt.Sprintf(tc.flow, pbx.port()), accounts)
			for range tc.registered {
				_, register, remote := pbx.authenticate()
				pbx.reply(register, remote, 200, "OK")
			}
			register, remote := pbx.read()
			if register.Method != sip.REGISTER || register.To().Address.User != "0201" || register.GetHeader("Authorization") != nil {
				t.Fatalf("unexpected request for the DN without a password:\n%s", register)
			}
			challenge := sip.NewResponseFromRequest(register, 401, "Unauthorized", nil)
			challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="pbx", nonce="nonce-0201", algorithm=MD5`))
			writePRACKWire(t, pbx.socket, remote, challenge)
			pbx.drain(tc.registered, "")
			if err := <-started; err == nil {
				t.Fatal("scenario started without an accepted REGISTER")
			}
			pbx.requireSilence("refused DN kept sending SIP")
			if engine.IsRunning() || len(events.GetEventsByName(EventStarted)) != 0 {
				t.Fatal("scenario started after the PBX asked for a missing password")
			}
			report := registerOverlayReports(t, events, []string{"alice-pass"})[tc.instance]
			requireRegisterOverlayTotals(t, report, len(tc.registered)+1, len(tc.registered), 1)
			requireRegisterOverlayItem(t, report, map[string]any{"dn": "0201", "status": "failed", "code": 401, "reason": "Unauthorized", "authUser": "", "registrar": pbx.registrar(), "expires": 0})
		})
	}
}

func TestRegisterOverlayDeskDraftRejectsApprovalForAnotherFlow(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	service, events, engine := newSoakWire(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	pbx := newRegisterOverlayPBX(t, ctx, nil)
	flow := fmt.Sprintf(`{"nodes":[{"id":"pool","type":"phonePool","data":{"register":true,"registerAuth":true,"startDn":"0200","endDn":"0203","pbxHost":"127.0.0.1","pbxPort":"%d","cps":1,"maxCall":1,"concurrencyCall":1}}],"edges":[]}`, pbx.port())
	resolverCalls := 0
	engine.SetRegisterProfileResolver(func(_ context.Context, _, _, _ string, dns []string) (domain.RegisterOverlay, error) {
		resolverCalls++
		return registerOverlayAccounts(dns), nil
	})
	approval := &ports.RegisterApproval{WorkspaceID: "workspace", FlowSHA256: registerProfileDigest(flow + " "), ProfileID: "profile", Revision: "revision"}
	_, err := service.RunDeskTest("Draft", flow, []string{"REGISTER=200"}, uuid.NewString(), approval)
	if !errors.Is(err, registerprofile.ErrChanged) || err.Error() != "register_profile_changed" {
		t.Fatalf("stale desk approval error = %v", err)
	}
	pbx.requireSilence("stale desk approval reached the PBX")
	if resolverCalls != 0 || engine.IsRunning() || len(events.GetEventsByName(ports.EventRegistration)) != 0 || len(events.GetEventsByName(EventStarted)) != 0 {
		t.Fatalf("stale desk approval started work: resolverCalls=%d running=%v", resolverCalls, engine.IsRunning())
	}
}
