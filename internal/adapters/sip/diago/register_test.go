package diago

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/compiler"
)

type stubRegisterTransaction struct{}

func (stubRegisterTransaction) Register(context.Context) error   { return nil }
func (stubRegisterTransaction) Qualify(context.Context) error    { return nil }
func (stubRegisterTransaction) Unregister(context.Context) error { return nil }
func (stubRegisterTransaction) Close() error                     { return nil }
func (stubRegisterTransaction) QualifyLoop(ctx context.Context) error {
	<-ctx.Done()
	return ctx.Err()
}

type failingRegisterTransaction struct{}

func (failingRegisterTransaction) Register(context.Context) error    { return context.DeadlineExceeded }
func (failingRegisterTransaction) Qualify(context.Context) error     { return nil }
func (failingRegisterTransaction) Unregister(context.Context) error  { return nil }
func (failingRegisterTransaction) Close() error                      { return nil }
func (failingRegisterTransaction) QualifyLoop(context.Context) error { return nil }

type observingRegisterTransaction struct {
	startCtx               context.Context
	unregisterCalled       atomic.Bool
	unregisterSawCancelled atomic.Bool
}

func (t *observingRegisterTransaction) Register(context.Context) error { return nil }
func (t *observingRegisterTransaction) Qualify(context.Context) error  { return nil }

func (t *observingRegisterTransaction) Unregister(context.Context) error {
	t.unregisterCalled.Store(true)
	t.unregisterSawCancelled.Store(t.startCtx.Err() != nil)
	return nil
}

func (t *observingRegisterTransaction) Close() error { return nil }

func (t *observingRegisterTransaction) QualifyLoop(ctx context.Context) error {
	<-ctx.Done()
	return ctx.Err()
}

type poolKeepAliveRegisterTransaction struct {
	qualifyStarted chan struct{}
	qualifyErr     error
}

func (t *poolKeepAliveRegisterTransaction) Register(context.Context) error   { return nil }
func (t *poolKeepAliveRegisterTransaction) Qualify(context.Context) error    { return nil }
func (t *poolKeepAliveRegisterTransaction) Unregister(context.Context) error { return nil }
func (t *poolKeepAliveRegisterTransaction) Close() error                     { return nil }

func (t *poolKeepAliveRegisterTransaction) QualifyLoop(context.Context) error {
	close(t.qualifyStarted)
	return t.qualifyErr
}

func TestParseScenario_SipInstanceRegisterConfig(t *testing.T) {
	flowJSON := `{
  "nodes": [
    {
      "id": "inst-a",
      "type": "sipInstance",
      "data": {
        "label": "4300",
        "dn": "4300",
        "register": true,
        "registerAuth": true,
        "authId": "alice",
        "authPassword": "secret",
        "pbxHost": "pbx.local",
        "pbxPort": "5060",
        "pbxTransport": "UDP",
        "registerIntervalSeconds": 120
      }
    }
  ],
  "edges": []
}`

	graph, err := compiler.ParseScenario(flowJSON)
	if err != nil {
		t.Fatalf("ParseScenario failed: %v", err)
	}

	inst := graph.Instances["inst-a"]
	if inst == nil {
		t.Fatal("instance not found")
	}
	if inst.Config.PBXHost != "pbx.local" {
		t.Fatalf("expected pbx host, got %q", inst.Config.PBXHost)
	}
	if inst.Config.RegisterIntervalSeconds != 120 {
		t.Fatalf("expected register interval 120, got %d", inst.Config.RegisterIntervalSeconds)
	}
	if !inst.Config.RegisterAuth {
		t.Fatal("expected register auth to be enabled")
	}
	if inst.Config.AuthID != "alice" {
		t.Fatalf("expected auth id alice, got %q", inst.Config.AuthID)
	}
	if inst.Config.AuthPassword != "secret" {
		t.Fatalf("expected auth password secret, got %q", inst.Config.AuthPassword)
	}
}

func TestBuildRegisterRecipient(t *testing.T) {
	recipient, opts, err := buildRegisterRecipient(SipInstanceConfig{
		DN:                      "4300",
		PBXHost:                 "pbx.local",
		PBXPort:                 "5060",
		RegisterIntervalSeconds: 90,
	})
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}

	if got := recipient.String(); !strings.Contains(got, "pbx.local:5060") {
		t.Fatalf("unexpected recipient uri: %s", got)
	}
	if strings.Contains(recipient.String(), "4300@") {
		t.Fatalf("register recipient should target registrar host only, got %s", recipient.String())
	}
	if opts.Username != "4300" {
		t.Fatalf("expected username 4300, got %q", opts.Username)
	}
	if opts.Expiry != 90*time.Second {
		t.Fatalf("expected expiry 90s, got %v", opts.Expiry)
	}
	if opts.RetryInterval != 90*time.Second {
		t.Fatalf("expected retry 90s, got %v", opts.RetryInterval)
	}
}

func TestBuildRegisterRecipient_TCP(t *testing.T) {
	recipient, _, err := buildRegisterRecipient(SipInstanceConfig{
		DN:           "4300",
		PBXHost:      "pbx.local",
		PBXPort:      "5060",
		PBXTransport: "TCP",
	})
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}
	if got := recipient.String(); !strings.Contains(got, ";transport=tcp") {
		t.Fatalf("expected tcp transport in recipient uri, got %s", got)
	}
}

func TestBuildRegisterRecipient_UsesAuthCredentials(t *testing.T) {
	_, opts, err := buildRegisterRecipient(SipInstanceConfig{
		DN:           "4300",
		RegisterAuth: true,
		AuthID:       "alice",
		AuthPassword: "secret",
		PBXHost:      "pbx.local",
	})
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}
	if opts.Username != "alice" {
		t.Fatalf("expected auth username alice, got %q", opts.Username)
	}
	if opts.Password != "secret" {
		t.Fatalf("expected auth password secret, got %q", opts.Password)
	}
}

func TestBuildRegisterRecipient_FallsBackToDNWhenAuthIDIsEmpty(t *testing.T) {
	_, opts, err := buildRegisterRecipient(SipInstanceConfig{
		DN:           "4300",
		RegisterAuth: true,
		AuthPassword: "secret",
		PBXHost:      "pbx.local",
	})
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}
	if opts.Username != "4300" {
		t.Fatalf("expected DN fallback username 4300, got %q", opts.Username)
	}
	if opts.Password != "secret" {
		t.Fatalf("expected auth password secret, got %q", opts.Password)
	}
}

func TestBuildRegisterClientRequest_UsesRegistrarURIAndAOR(t *testing.T) {
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			DN:           "3200",
			PBXHost:      "100.100.108.151",
			PBXPort:      "5060",
			PBXTransport: "UDP",
		},
		SIPUA: mustNewUA(t),
		Port:  15068,
	}
	t.Cleanup(func() {
		_ = inst.SIPUA.Close()
	})

	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}

	client, req, err := buildRegisterClientRequest(t.Context(), inst, recipient, opts)
	if err != nil {
		t.Fatalf("buildRegisterClientRequest failed: %v", err)
	}
	t.Cleanup(func() {
		_ = client.Close()
	})

	if got := req.StartLine(); got != "REGISTER sip:100.100.108.151:5060 SIP/2.0" {
		t.Fatalf("unexpected start line: %s", got)
	}

	if from := req.From(); from == nil || from.Address.User != "3200" || from.Address.Host != "100.100.108.151" {
		t.Fatalf("unexpected From header: %#v", from)
	}
	if to := req.To(); to == nil || to.Address.User != "3200" || to.Address.Host != "100.100.108.151" {
		t.Fatalf("unexpected To header: %#v", to)
	}
	if contact := req.Contact(); contact == nil || contact.Address.User != "3200" || contact.Address.Port != 15068 {
		t.Fatalf("unexpected Contact header: %#v", contact)
	}
}

func TestRegisterClientRequest_SendSucceedsWhenListenerPortAlreadyInUse(t *testing.T) {
	requireUDPNetworking(t)

	listener, err := listenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to occupy listener port: %v", err)
	}
	t.Cleanup(func() {
		_ = listener.Close()
	})

	listenerAddr, ok := listener.LocalAddr().(*net.UDPAddr)
	if !ok {
		t.Fatalf("expected UDP listener addr, got %T", listener.LocalAddr())
	}

	registrar, err := listenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to open registrar socket: %v", err)
	}
	t.Cleanup(func() {
		_ = registrar.Close()
	})

	registrarAddr, ok := registrar.LocalAddr().(*net.UDPAddr)
	if !ok {
		t.Fatalf("expected UDP registrar addr, got %T", registrar.LocalAddr())
	}

	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			DN:           "3200",
			PBXHost:      "127.0.0.1",
			PBXPort:      strconv.Itoa(registrarAddr.Port),
			PBXTransport: "UDP",
		},
		SIPUA: mustNewUA(t),
		Port:  listenerAddr.Port,
	}
	t.Cleanup(func() {
		_ = inst.SIPUA.Close()
	})

	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}

	client, req, err := buildRegisterClientRequest(t.Context(), inst, recipient, opts)
	if err != nil {
		t.Fatalf("buildRegisterClientRequest failed: %v", err)
	}
	t.Cleanup(func() {
		_ = client.Close()
	})

	if err := client.WriteRequest(req, sipgo.ClientRequestRegisterBuild); err != nil {
		t.Fatalf("expected register send to avoid listener bind conflict, got %v", err)
	}

	if contact := req.Contact(); contact == nil || contact.Address.Port != listenerAddr.Port {
		t.Fatalf("expected register Contact to keep listener port %d, got %#v", listenerAddr.Port, contact)
	}
	if via := req.Via(); via == nil || via.Port != listenerAddr.Port {
		t.Fatalf("expected Via port to keep listener port %d, got %#v", listenerAddr.Port, via)
	}
}

func TestManagedRegisterTransaction_EmitsRegisterTraces(t *testing.T) {
	requireUDPNetworking(t)

	registrar, err := listenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to open registrar socket: %v", err)
	}
	t.Cleanup(func() {
		_ = registrar.Close()
	})

	registrarAddr, ok := registrar.LocalAddr().(*net.UDPAddr)
	if !ok {
		t.Fatalf("expected UDP registrar addr, got %T", registrar.LocalAddr())
	}

	errCh := serveSingleRegisterResponse(registrar, sip.StatusOK, "OK")

	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			ID:                      "inst-3200",
			DN:                      "3200",
			PBXHost:                 "127.0.0.1",
			PBXPort:                 strconv.Itoa(registrarAddr.Port),
			PBXTransport:            "UDP",
			RegisterIntervalSeconds: 60,
		},
		SIPUA: mustNewUA(t),
		Port:  nextAvailableUDPPort(t),
	}
	t.Cleanup(func() {
		_ = inst.SIPUA.Close()
	})

	type traceSnapshot struct {
		instanceID string
		direction  string
		method     string
		statusCode int
		callID     string
	}
	var traces []traceSnapshot
	inst.traceFn = func(_ time.Time, instanceID, direction string, msg sip.Message, _ sipTraceWire) {
		trace := traceSnapshot{
			instanceID: instanceID,
			direction:  direction,
		}
		if callID := msg.CallID(); callID != nil {
			trace.callID = callID.Value()
		}
		switch m := msg.(type) {
		case *sip.Request:
			trace.method = string(m.Method)
		case *sip.Response:
			trace.statusCode = m.StatusCode
			if cseq := m.CSeq(); cseq != nil {
				trace.method = string(cseq.MethodName)
			}
		}
		traces = append(traces, trace)
	}

	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}
	tx, err := newManagedRegisterTransaction(t.Context(), inst, recipient, opts)
	if err != nil {
		t.Fatalf("newManagedRegisterTransaction failed: %v", err)
	}
	t.Cleanup(func() {
		_ = tx.Close()
	})

	if err := tx.Register(context.Background()); err != nil {
		t.Fatalf("Register failed: %v", err)
	}
	if err := <-errCh; err != nil {
		t.Fatalf("register response server failed: %v", err)
	}

	if len(traces) != 2 {
		t.Fatalf("expected sent and received register traces, got %#v", traces)
	}
	if traces[0].callID == "" {
		t.Fatalf("expected sent register trace to include built Call-ID, got %#v", traces[0])
	}
	if traces[0] != (traceSnapshot{instanceID: "inst-3200", direction: "sent", method: "REGISTER", callID: traces[0].callID}) {
		t.Fatalf("unexpected sent register trace: %#v", traces[0])
	}
	if traces[1] != (traceSnapshot{instanceID: "inst-3200", direction: "received", method: "REGISTER", statusCode: sip.StatusOK, callID: traces[0].callID}) {
		t.Fatalf("unexpected received register trace: %#v", traces[1])
	}
}

func TestManagedUDPRegisterAndUnregisterUseTheListeningPort(t *testing.T) {
	for _, mode := range []string{"natural completion", "explicit stop", "context deadline"} {
		t.Run(mode, func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			registrar, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer registrar.Close()
			server, err := sipgo.NewServer(mustNewUA(t))
			if err != nil {
				t.Fatal(err)
			}
			type registerPacket struct {
				source  string
				expires string
			}
			packets := make(chan registerPacket, 8)
			server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
				packets <- registerPacket{req.Source(), headerValue(req.GetHeader("Expires"))}
				_ = tx.Respond(sip.NewResponseFromRequest(req, 200, "OK", nil))
			})
			go func() { _ = server.ServeUDP(registrar) }()
			port := nextAvailableUDPPort(t)
			engine, repo, events := newTestEngine(t, port)
			nodes := []FlowNode{{ID: "phone", Type: "sipInstance", Data: map[string]any{
				"dn": "3200", "register": true, "pbxHost": "127.0.0.1", "pbxPort": strconv.Itoa(registrar.LocalAddr().(*net.UDPAddr).Port),
				"useCustomLocalEndpoint": true, "localIp": "127.0.0.1", "localPort": strconv.Itoa(port),
			}}}
			var edges []FlowEdge
			if mode == "natural completion" {
				nodes = append(nodes, FlowNode{ID: "wait", Type: "event", Data: map[string]any{"event": "Timeout", "timeout": 25}})
				edges = append(edges, FlowEdge{ID: "start", Source: "phone", Target: "wait"})
			}
			scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", t.Name(), buildTestFlowData(t, nodes, edges))
			if err != nil {
				t.Fatal(err)
			}
			if mode == "context deadline" {
				runCtx, cancelRun := context.WithTimeout(ctx, 250*time.Millisecond)
				defer cancelRun()
				engine.SetContext(runCtx)
			}
			if err := engine.StartScenario(scenario.ID); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if engine.IsRunning() {
					_ = engine.StopScenario()
				}
			}()
			wantEvent := EventCompleted
			if mode != "natural completion" {
				wantEvent = EventStopped
			}
			if mode == "explicit stop" {
				if err := engine.StopScenario(); err != nil {
					t.Fatal(err)
				}
			}
			if !waitForEvent(t, events, wantEvent, time.Second) {
				t.Fatalf("no %s: completed=%+v failed=%+v", wantEvent, events.GetEventsByName(EventCompleted), events.GetEventsByName(EventFailed))
			}
			if wantEvent == EventStopped && len(events.GetEventsByName(EventCompleted)) != 0 {
				t.Fatal("cancelled register-only scenario emitted completion")
			}
			var requests, responses, rawPackets int
			for _, entry := range events.GetEventsByName(EventActionLog) {
				msg, _ := entry.Data["sipMessage"].(map[string]any)
				if entry.Data["source"] != "sip" || msg["method"] != "REGISTER" {
					continue
				}
				if raw, _ := msg["raw"].(string); raw != "" {
					rawPackets++
				}
				if msg["direction"] == "sent" {
					requests++
				} else if msg["responseCode"] == 200 {
					responses++
				}
			}
			if requests != 2 || responses != 2 || rawPackets != 4 {
				t.Fatalf("register and unregister must trace once each, got %d requests, %d responses, %d raw packets", requests, responses, rawPackets)
			}
			want := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
			for _, unregister := range []bool{false, true} {
				select {
				case p := <-packets:
					if p.source != want || (p.expires == "0") != unregister {
						t.Errorf("unregister=%t: received %+v, want listening address %s and matching Expires", unregister, p, want)
					}
				case <-ctx.Done():
					t.Fatalf("missing REGISTER, unregister=%t", unregister)
				}
			}
		})
	}
}

func serveSingleRegisterResponse(conn net.PacketConn, statusCode int, reason string) <-chan error {
	errCh := make(chan error, 1)
	go func() {
		buf := make([]byte, 4096)
		n, addr, err := conn.ReadFrom(buf)
		if err != nil {
			errCh <- err
			return
		}

		msg, err := sip.ParseMessage(buf[:n])
		if err != nil {
			errCh <- err
			return
		}
		req, ok := msg.(*sip.Request)
		if !ok {
			errCh <- fmt.Errorf("expected REGISTER request, got %T", msg)
			return
		}
		if req.Method != sip.REGISTER {
			errCh <- fmt.Errorf("expected REGISTER method, got %s", req.Method)
			return
		}

		response := buildRegisterResponse(statusCode, reason, req)
		_, err = conn.WriteTo([]byte(response), addr)
		errCh <- err
	}()
	return errCh
}

func buildRegisterResponse(statusCode int, reason string, req *sip.Request) string {
	to := headerValue(req.To())
	if !strings.Contains(strings.ToLower(to), "tag=") {
		to += ";tag=to-tag"
	}

	headers := []string{
		fmt.Sprintf("SIP/2.0 %d %s", statusCode, reason),
		"Via: " + headerValue(req.Via()),
		"From: " + headerValue(req.From()),
		"To: " + to,
		"Call-ID: " + headerValue(req.CallID()),
		"CSeq: " + headerValue(req.CSeq()),
		"Expires: 60",
		"Content-Length: 0",
		"",
		"",
	}
	return strings.Join(headers, "\r\n")
}

func headerValue(header sip.Header) string {
	if header == nil {
		return ""
	}
	return strings.TrimSpace(header.Value())
}

func TestBuildUnregisterRequest_ExpiresOnlyTheOriginalContact(t *testing.T) {
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			DN:           "3200",
			PBXHost:      "100.100.108.151",
			PBXPort:      "5060",
			PBXTransport: "UDP",
		},
		SIPUA: mustNewUA(t),
		Port:  15068,
	}
	t.Cleanup(func() {
		_ = inst.SIPUA.Close()
	})

	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		t.Fatalf("buildRegisterRecipient failed: %v", err)
	}

	client, req, err := buildRegisterClientRequest(t.Context(), inst, recipient, opts)
	if err != nil {
		t.Fatalf("buildRegisterClientRequest failed: %v", err)
	}
	t.Cleanup(func() {
		_ = client.Close()
	})

	req.Contact().Params.Add("expires", "180")
	unregisterReq := buildUnregisterRequest(req)

	contact := unregisterReq.Contact()
	if contact == nil || contact.Address.String() != req.Contact().Address.String() || contact.Params.GetOr("expires", "") != "0" {
		t.Fatalf("expected the exact registered Contact with zero expiry, got %v", contact)
	}
	if got := unregisterReq.GetHeader("Expires"); got == nil || strings.TrimSpace(got.Value()) != "0" {
		t.Fatalf("expected Expires 0 for unregister, got %#v", got)
	}
	if req.Contact().Params.GetOr("expires", "") != "180" {
		t.Fatal("unregister mutated the original Contact expiry")
	}
}

func TestCloneRegisterRequestForRetry_PreservesUnregisterSemantics(t *testing.T) {
	req := sip.NewRequest(sip.REGISTER, sip.Uri{Scheme: "sip", Host: "pbx.local", Port: 5060})
	req.AppendHeader(sip.NewHeader("Via", "SIP/2.0/UDP 127.0.0.1:15060"))
	req.AppendHeader(sip.NewHeader("Contact", "<sip:4200@127.0.0.1:15060;transport=tcp>;expires=0"))
	expires := sip.ExpiresHeader(0)
	req.AppendHeader(&expires)

	retryReq := cloneRegisterRequestForRetry(req)

	if retryReq.GetHeader("Via") != nil {
		t.Fatal("expected retry request to remove Via header")
	}
	if contact := retryReq.Contact(); contact == nil || contact.Value() != "<sip:4200@127.0.0.1:15060;transport=tcp>;expires=0" {
		t.Fatalf("expected the specific Contact and its zero expiry to survive retry, got %v", contact)
	}
	if got := retryReq.GetHeader("Expires"); got == nil || strings.TrimSpace(got.Value()) != "0" {
		t.Fatalf("expected Expires 0 to survive retry clone, got %#v", got)
	}
}

func mustNewUA(t *testing.T) *sipgo.UserAgent {
	t.Helper()

	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatalf("NewUA failed: %v", err)
	}
	return ua
}

func TestStartScenario_RegisterOnlyWaitsUntilStopped(t *testing.T) {
	requireUDPNetworking(t)

	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(ctx context.Context, _ *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		return stubRegisterTransaction{}, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	eng, repo, te := newTestEngine(t, 15220)

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":                   "4300",
				"dn":                      "4300",
				"register":                true,
				"pbxHost":                 "pbx.local",
				"pbxPort":                 "5060",
				"registerIntervalSeconds": 60.0,
			},
		},
	}

	flowData := buildTestFlowData(t, nodes, nil)
	scn, err := repo.CreateScenario(context.Background(), "default", "register-only")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	if err := eng.StartScenario(scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	if !waitForEvent(t, te, EventStarted, 2*time.Second) {
		t.Fatal("expected started event")
	}

	time.Sleep(300 * time.Millisecond)
	if events := te.GetEventsByName(EventCompleted); len(events) > 0 {
		bytes, _ := json.Marshal(events)
		t.Fatalf("register-only scenario should not auto-complete before stop, got events: %s", string(bytes))
	}

	if err := eng.StopScenario(); err != nil {
		t.Fatalf("StopScenario failed: %v", err)
	}
}

func TestStartPoolRegistrationStartsKeepAliveAndPropagatesFailure(t *testing.T) {
	qualifyErr := errors.New("pool qualify failed")
	tx := &poolKeepAliveRegisterTransaction{
		qualifyStarted: make(chan struct{}),
		qualifyErr:     qualifyErr,
	}

	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(_ context.Context, _ *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		return tx, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	im := NewInstanceManager()
	im.instances["pool-a"] = &ManagedInstance{
		Config: SipInstanceConfig{
			ID:                      "pool-a",
			DN:                      "200010",
			Register:                true,
			PBXHost:                 "pbx.local",
			PBXPort:                 "5060",
			PBXTransport:            "UDP",
			RegisterIntervalSeconds: 60,
		},
	}

	errCh, err := im.StartPoolRegistration(context.Background(), "pool-a", "200011", true)
	if err != nil {
		t.Fatalf("StartPoolRegistration failed: %v", err)
	}
	if errCh == nil {
		t.Fatal("expected keepalive error channel")
	}

	select {
	case <-tx.qualifyStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("expected pool qualify loop to start")
	}

	select {
	case err := <-errCh:
		if !errors.Is(err, qualifyErr) {
			t.Fatalf("expected qualify error, got %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("expected pool qualify error")
	}
}

func TestStartScenario_RegisterOnlyCanRestartAfterStop(t *testing.T) {
	requireUDPNetworking(t)

	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(ctx context.Context, _ *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		return stubRegisterTransaction{}, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	eng, repo, te := newTestEngine(t, 15240)

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":                   "4300",
				"dn":                      "4300",
				"register":                true,
				"pbxHost":                 "pbx.local",
				"pbxPort":                 "5060",
				"registerIntervalSeconds": 60.0,
			},
		},
	}

	flowData := buildTestFlowData(t, nodes, nil)
	scn, err := repo.CreateScenario(context.Background(), "default", "register-restart")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	if err := eng.StartScenario(scn.ID); err != nil {
		t.Fatalf("first StartScenario failed: %v", err)
	}
	if !waitForEvent(t, te, EventStarted, 2*time.Second) {
		t.Fatal("expected first started event")
	}

	if err := eng.StopScenario(); err != nil {
		t.Fatalf("first StopScenario failed: %v", err)
	}
	if !waitForEvent(t, te, EventStopped, 2*time.Second) {
		t.Fatal("expected stopped event after first run")
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if !eng.IsRunning() {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if eng.IsRunning() {
		t.Fatal("engine should be idle before restart")
	}

	if err := eng.StartScenario(scn.ID); err != nil {
		t.Fatalf("second StartScenario failed: %v", err)
	}

	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if len(te.GetEventsByName(EventStarted)) >= 2 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if len(te.GetEventsByName(EventStarted)) < 2 {
		t.Fatal("expected second started event")
	}

	if err := eng.StopScenario(); err != nil {
		t.Fatalf("second StopScenario failed: %v", err)
	}

	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if len(te.GetEventsByName(EventStopped)) >= 2 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("expected second stopped event")
}

func TestStartScenario_NaturalCompletionUnregistersBeforeExecutionContextCancel(t *testing.T) {
	requireUDPNetworking(t)

	var observedTx *observingRegisterTransaction
	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(ctx context.Context, _ *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		observedTx = &observingRegisterTransaction{startCtx: ctx}
		return observedTx, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	eng, repo, te := newTestEngine(t, 15250)

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":                   "4300",
				"dn":                      "4300",
				"register":                true,
				"pbxHost":                 "pbx.local",
				"pbxPort":                 "5060",
				"registerIntervalSeconds": 60.0,
			},
		},
		{
			ID:   "evt-timeout",
			Type: "event",
			Data: map[string]interface{}{
				"sipInstanceId": "inst-a",
				"event":         "Timeout",
				"timeout":       100.0,
			},
		},
	}

	edges := []FlowEdge{
		{ID: "e1", Source: "inst-a", Target: "evt-timeout"},
	}

	flowData := buildTestFlowData(t, nodes, edges)
	scn, err := repo.CreateScenario(context.Background(), "default", "register-cleanup-ordering")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	if err := eng.StartScenario(scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}

	if !waitForEvent(t, te, EventCompleted, 5*time.Second) {
		t.Fatal("expected completed event")
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if !eng.IsRunning() {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if eng.IsRunning() {
		t.Fatal("engine should be idle after cleanup")
	}

	if observedTx == nil {
		t.Fatal("expected register transaction to be created")
	}
	if !observedTx.unregisterCalled.Load() {
		t.Fatal("expected cleanup to call unregister")
	}
	if observedTx.unregisterSawCancelled.Load() {
		t.Fatal("expected unregister to run before execution context cancellation")
	}
}

func TestStartScenario_RegisterOnlyEmitsInstanceRegisterStates(t *testing.T) {
	requireUDPNetworking(t)

	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(ctx context.Context, _ *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		return stubRegisterTransaction{}, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	eng, repo, te := newTestEngine(t, 15260)

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":                   "4300",
				"dn":                      "4300",
				"register":                true,
				"pbxHost":                 "pbx.local",
				"pbxPort":                 "5060",
				"registerIntervalSeconds": 60.0,
			},
		},
	}

	flowData := buildTestFlowData(t, nodes, nil)
	scn, err := repo.CreateScenario(context.Background(), "default", "register-instance-state")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	if err := eng.StartScenario(scn.ID); err != nil {
		t.Fatalf("StartScenario failed: %v", err)
	}
	t.Cleanup(func() {
		_ = eng.StopScenario()
	})

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		events := te.GetEventsByName(EventInstanceState)
		if len(events) >= 2 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}

	events := te.GetEventsByName(EventInstanceState)
	if len(events) < 2 {
		t.Fatalf("expected at least 2 instance state events, got %d", len(events))
	}

	first := events[0].Data
	if first["instanceId"] != "inst-a" || first["phase"] != instancePhaseRegister || first["newState"] != NodeStateRunning {
		t.Fatalf("unexpected first instance state event: %#v", first)
	}

	second := events[1].Data
	if second["instanceId"] != "inst-a" || second["phase"] != instancePhaseRegister || second["newState"] != NodeStateCompleted {
		t.Fatalf("unexpected second instance state event: %#v", second)
	}
}

func TestStartScenario_RegisterFailureEmitsInstanceFailedState(t *testing.T) {
	requireUDPNetworking(t)

	originalNewRegisterTransaction := newRegisterTransaction
	newRegisterTransaction = func(ctx context.Context, _ *ManagedInstance, _ sip.Uri, _ diago.RegisterOptions) (registerTransaction, error) {
		return failingRegisterTransaction{}, nil
	}
	t.Cleanup(func() {
		newRegisterTransaction = originalNewRegisterTransaction
	})

	eng, repo, te := newTestEngine(t, 15280)

	nodes := []FlowNode{
		{
			ID:   "inst-a",
			Type: "sipInstance",
			Data: map[string]interface{}{
				"label":                   "4300",
				"dn":                      "4300",
				"register":                true,
				"pbxHost":                 "pbx.local",
				"pbxPort":                 "5060",
				"registerIntervalSeconds": 60.0,
			},
		},
	}

	flowData := buildTestFlowData(t, nodes, nil)
	scn, err := repo.CreateScenario(context.Background(), "default", "register-instance-fail")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}

	err = eng.StartScenario(scn.ID)
	if err == nil {
		t.Fatal("expected StartScenario to fail")
	}

	events := te.GetEventsByName(EventInstanceState)
	if len(events) < 2 {
		t.Fatalf("expected at least 2 instance state events, got %d", len(events))
	}

	last := events[len(events)-1].Data
	if last["instanceId"] != "inst-a" || last["phase"] != instancePhaseRegister || last["newState"] != NodeStateFailed {
		t.Fatalf("unexpected failed instance state event: %#v", last)
	}
}
