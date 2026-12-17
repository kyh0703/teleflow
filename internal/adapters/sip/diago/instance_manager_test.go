package diago

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

type cleanupTraceRegisterTransaction struct {
	unregister func(context.Context) error
	close      func() error
}

func (tx *cleanupTraceRegisterTransaction) Register(context.Context) error { return nil }
func (tx *cleanupTraceRegisterTransaction) Qualify(context.Context) error  { return nil }
func (tx *cleanupTraceRegisterTransaction) QualifyLoop(ctx context.Context) error {
	<-ctx.Done()
	return ctx.Err()
}
func (tx *cleanupTraceRegisterTransaction) Unregister(ctx context.Context) error {
	if tx.unregister != nil {
		return tx.unregister(ctx)
	}
	return nil
}
func (tx *cleanupTraceRegisterTransaction) Close() error {
	if tx.close != nil {
		return tx.close()
	}
	return nil
}

type testClientConnRecorder struct {
	ref atomic.Int32
}

func (c *testClientConnRecorder) LocalAddr() net.Addr {
	return nil
}

func (c *testClientConnRecorder) WriteMsg(sip.Message) error {
	return nil
}

func (c *testClientConnRecorder) Ref(i int) int {
	return int(c.ref.Add(int32(i)))
}

func (c *testClientConnRecorder) TryClose() (int, error) {
	newRef := c.ref.Add(int32(-1))
	return int(newRef), nil
}

func (c *testClientConnRecorder) Close() error {
	return nil
}

type inviteAuthRequester struct {
	mu       sync.Mutex
	requests []*sip.Request
}

func (r *inviteAuthRequester) Request(ctx context.Context, req *sip.Request) (sip.ClientTransaction, error) {
	key, _ := sip.ClientTxKeyMake(req)
	tx := sip.NewClientTx(key, req, &testClientConnRecorder{}, slog.Default())
	if err := tx.Init(); err != nil {
		return nil, err
	}

	clonedReq := req.Clone()

	r.mu.Lock()
	r.requests = append(r.requests, clonedReq)
	reqIndex := len(r.requests)
	r.mu.Unlock()

	var res *sip.Response
	if reqIndex == 1 {
		res = sip.NewResponseFromRequest(req, sip.StatusUnauthorized, "Unauthorized", nil)
		res.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="test", nonce="662d65a084b88c6d2a745a9de086fa91", algorithm=MD5, qop="auth"`))
	} else {
		res = sip.NewResponseFromRequest(req, sip.StatusBusyHere, "Busy Here", nil)
	}

	go tx.Receive(res)
	return tx, nil
}

func (r *inviteAuthRequester) snapshot() []*sip.Request {
	r.mu.Lock()
	defer r.mu.Unlock()

	out := make([]*sip.Request, len(r.requests))
	copy(out, r.requests)
	return out
}

func TestAllocatePort_Sequential(t *testing.T) {
	im := NewInstanceManager()
	im.basePort = 15060
	im.nextPort = 15060

	for range 3 {
		start := im.nextPort
		port, err := im.allocatePort("udp", "127.0.0.1")
		if err != nil {
			t.Fatalf("allocate port from %d: %v", start, err)
		}
		if port < start || (port-start)%2 != 0 || port >= start+im.maxRetries*2 {
			t.Fatalf("allocated port %d outside sequential candidates from %d", port, start)
		}
		if im.nextPort != port+2 {
			t.Fatalf("next port = %d, want %d after allocating %d", im.nextPort, port+2, port)
		}
	}
}

func TestAllocatePort_PermissionDeniedFallback(t *testing.T) {
	originalListenPacket := listenPacket
	listenPacket = func(network, address string) (net.PacketConn, error) {
		return nil, &net.OpError{
			Op:  "listen",
			Net: network,
			Err: syscall.EPERM,
		}
	}
	t.Cleanup(func() {
		listenPacket = originalListenPacket
	})

	im := NewInstanceManager()
	im.basePort = 15060
	im.nextPort = 15060

	port1, err := im.allocatePort("udp", "127.0.0.1")
	if err != nil {
		t.Fatalf("permission fallback should still allocate a port: %v", err)
	}
	if port1 != 15060 {
		t.Fatalf("expected fallback port 15060, got %d", port1)
	}

	port2, err := im.allocatePort("udp", "127.0.0.1")
	if err != nil {
		t.Fatalf("second permission fallback allocation failed: %v", err)
	}
	if port2 != 15062 {
		t.Fatalf("expected second fallback port 15062, got %d", port2)
	}
}

func TestAllocatePort_RetriesOnPortConflict(t *testing.T) {
	originalListenPacket := listenPacket
	attempts := 0
	listenPacket = func(network, address string) (net.PacketConn, error) {
		attempts++
		if attempts == 1 {
			return nil, &net.OpError{
				Op:  "listen",
				Net: network,
				Err: syscall.EADDRINUSE,
			}
		}
		return originalListenPacket(network, address)
	}
	t.Cleanup(func() {
		listenPacket = originalListenPacket
	})

	im := NewInstanceManager()
	im.basePort = 15110
	im.nextPort = 15110

	port, err := im.allocatePort("udp", "127.0.0.1")
	if err != nil {
		t.Fatalf("expected allocation after retry, got %v", err)
	}
	if port != 15112 {
		t.Fatalf("expected retry to move to 15112, got %d", port)
	}
}

func TestResolveBindHost(t *testing.T) {
	testCases := []struct {
		name     string
		config   SipInstanceConfig
		expected string
	}{
		{
			name:     "empty host uses loopback",
			config:   SipInstanceConfig{},
			expected: "127.0.0.1",
		},
		{
			name:     "localhost uses loopback",
			config:   SipInstanceConfig{PBXHost: "localhost"},
			expected: "127.0.0.1",
		},
		{
			name:     "loopback ip uses loopback",
			config:   SipInstanceConfig{PBXHost: "127.0.0.1"},
			expected: "127.0.0.1",
		},
		{
			name:     "external host uses wildcard bind",
			config:   SipInstanceConfig{PBXHost: "100.100.108.151"},
			expected: "0.0.0.0",
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			if got := resolveBindHost(tc.config); got != tc.expected {
				t.Fatalf("expected bind host %s, got %s", tc.expected, got)
			}
		})
	}
}

func TestCreateInstances_Basic(t *testing.T) {
	im := NewInstanceManager()
	// 테스트 환경에서 포트 충돌 방지를 위해 높은 포트 사용
	im.basePort = 15070
	im.nextPort = 15070

	// ExecutionGraph 생성 - 2개 인스턴스
	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-a": {
				Config: SipInstanceConfig{
					ID:    "instance-a",
					Label: "Instance A",
					DN:    "100",
				},
				StartNodes: []*GraphNode{},
			},
			"instance-b": {
				Config: SipInstanceConfig{
					ID:    "instance-b",
					Label: "Instance B",
					DN:    "200",
				},
				StartNodes: []*GraphNode{},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	// 인스턴스 생성
	err := im.CreateInstances(graph)
	if err != nil {
		t.Fatalf("Failed to create instances: %v", err)
	}

	// 검증: 2개 인스턴스가 생성되었는지
	if len(im.instances) != 2 {
		t.Errorf("Expected 2 instances, got %d", len(im.instances))
	}

	// 검증: instance-a 존재
	instA, err := im.GetInstance("instance-a")
	if err != nil {
		t.Errorf("Instance A not found: %v", err)
	}
	if instA.Port != 15070 && instA.Port != 15072 {
		t.Logf("Instance A port: %d (expected 15070 or 15072)", instA.Port)
	}
	if instA.UA == nil {
		t.Error("Instance A UA is nil")
	}
	if instA.incomingCh == nil {
		t.Error("Instance A incomingCh is nil")
	}
	if cap(instA.incomingCh) != 4 {
		t.Errorf("Instance A incomingCh buffer expected 4, got %d", cap(instA.incomingCh))
	}

	// 검증: instance-b 존재
	instB, err := im.GetInstance("instance-b")
	if err != nil {
		t.Errorf("Instance B not found: %v", err)
	}
	if instB.Port != 15070 && instB.Port != 15072 {
		t.Logf("Instance B port: %d (expected 15070 or 15072)", instB.Port)
	}
	if instB.UA == nil {
		t.Error("Instance B UA is nil")
	}
	if im.dnToID["100"] != "instance-a" {
		t.Errorf("expected DN 100 to map to instance-a, got %q", im.dnToID["100"])
	}
	if im.dnToID["200"] != "instance-b" {
		t.Errorf("expected DN 200 to map to instance-b, got %q", im.dnToID["200"])
	}

	// 검증: 두 인스턴스가 다른 포트를 사용하는지
	if instA.Port == instB.Port {
		t.Errorf("Instances A and B have the same port: %d", instA.Port)
	}

	// 정리
	err = im.Cleanup()
	if err != nil {
		t.Errorf("Cleanup failed: %v", err)
	}
}

func TestManagedInstance_IncomingQueueFIFO(t *testing.T) {
	inst := &ManagedInstance{
		incomingCh: make(chan incomingCall, 4),
	}

	first := &diago.DialogServerSession{}
	second := &diago.DialogServerSession{}

	inst.incomingCh <- incomingCall{dialog: first}
	inst.incomingCh <- incomingCall{dialog: second}

	gotFirst := <-inst.incomingCh
	gotSecond := <-inst.incomingCh

	if gotFirst.dialog != first {
		t.Fatal("expected first queued dialog to be received first")
	}
	if gotSecond.dialog != second {
		t.Fatal("expected second queued dialog to be received second")
	}
}

func TestForwardIncomingDialog_WaitsForDialogContextEnd(t *testing.T) {
	dialog, _ := newTestInboundServerDialog(t, "4604", "4603", "incoming-forward-wait", nil)
	incomingCh := make(chan incomingCall, 1)
	serveCtx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan struct{})
	go func() {
		defer close(done)
		forwardIncomingDialog(serveCtx, incomingCh, nil, dialog)
	}()

	select {
	case got := <-incomingCh:
		if got.dialog != dialog || got.receivedAt.IsZero() {
			t.Fatal("expected queued dialog to match original dialog")
		}
	case <-time.After(time.Second):
		t.Fatal("timeout waiting for forwarded incoming dialog")
	}

	select {
	case <-done:
		t.Fatal("forwardIncomingDialog returned before dialog ended")
	case <-time.After(100 * time.Millisecond):
	}

	cancelDialogContextForTest(t, dialog)

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("forwardIncomingDialog did not return after dialog context ended")
	}
}

func TestForwardIncomingDialog_StopsOnServeContextCancel(t *testing.T) {
	dialog, _ := newTestInboundServerDialog(t, "4604", "4603", "incoming-forward-cancel", nil)
	incomingCh := make(chan incomingCall, 1)
	serveCtx, cancel := context.WithCancel(context.Background())

	done := make(chan struct{})
	go func() {
		defer close(done)
		forwardIncomingDialog(serveCtx, incomingCh, nil, dialog)
	}()

	select {
	case <-incomingCh:
	case <-time.After(time.Second):
		t.Fatal("timeout waiting for forwarded incoming dialog")
	}

	cancel()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("forwardIncomingDialog did not stop after serve context cancel")
	}
}

func TestWaitForIncomingDialogExit_ReturnsWhenDialogContextMissing(t *testing.T) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		waitForIncomingDialogExit(context.Background(), nil)
	}()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("waitForIncomingDialogExit did not return when dialog context was missing")
	}
}

func TestCleanup(t *testing.T) {
	im := NewInstanceManager()
	// 테스트 환경에서 포트 충돌 방지를 위해 높은 포트 사용
	im.basePort = 15080
	im.nextPort = 15080

	// ExecutionGraph 생성 - 1개 인스턴스
	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-test": {
				Config: SipInstanceConfig{
					ID:    "instance-test",
					Label: "Test Instance",
					DN:    "300",
				},
				StartNodes: []*GraphNode{},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	// 인스턴스 생성
	err := im.CreateInstances(graph)
	if err != nil {
		t.Fatalf("Failed to create instances: %v", err)
	}

	// 생성 확인
	if len(im.instances) != 1 {
		t.Errorf("Expected 1 instance before cleanup, got %d", len(im.instances))
	}

	// Cleanup 호출
	err = im.Cleanup()
	if err != nil {
		t.Fatalf("Cleanup failed: %v", err)
	}

	// 검증: instances 맵이 비어있는지
	if len(im.instances) != 0 {
		t.Errorf("Expected 0 instances after cleanup, got %d", len(im.instances))
	}
	if len(im.dnToID) != 0 {
		t.Errorf("Expected 0 DN mappings after cleanup, got %d", len(im.dnToID))
	}

	// 검증: nextPort가 basePort로 리셋되었는지
	if im.nextPort != im.basePort {
		t.Errorf("Expected nextPort to be reset to basePort (%d), got %d", im.basePort, im.nextPort)
	}
}

func TestCleanup_ReleasesListenPort(t *testing.T) {
	im := NewInstanceManager()
	im.basePort = 15120
	im.nextPort = 15120

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-test": {
				Config: SipInstanceConfig{
					ID:    "instance-test",
					Label: "Test Instance",
					DN:    "301",
				},
				StartNodes: []*GraphNode{},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	if err := im.CreateInstances(graph); err != nil {
		t.Fatalf("Failed to create instances: %v", err)
	}

	inst, err := im.GetInstance("instance-test")
	if err != nil {
		t.Fatalf("Failed to get instance: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	if err := im.StartServing(ctx); err != nil {
		t.Fatalf("Failed to start serving: %v", err)
	}

	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(inst.Port))
	conn, err := net.ListenPacket("udp", addr)
	if err == nil {
		_ = conn.Close()
		t.Fatalf("expected port %d to be claimed after StartServing returned", inst.Port)
	}

	if err := im.Cleanup(); err != nil {
		t.Fatalf("Cleanup failed: %v", err)
	}

	deadline := time.Now().Add(2 * time.Second)
	for {
		conn, err := net.ListenPacket("udp", addr)
		if err == nil {
			_ = conn.Close()
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("port %d was not released after cleanup: %v", inst.Port, err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestCleanup_AllowsUnregisterTraceCallbacks(t *testing.T) {
	im := NewInstanceManager()
	im.instances["inst-1"] = &ManagedInstance{
		Config: SipInstanceConfig{DN: "4603"},
		Port:   15060,
	}
	im.dnToID["4603"] = "inst-1"

	var traces []struct {
		instanceID   string
		direction    string
		method       string
		responseCode int
	}
	im.SetSIPTraceHandler(func(_ time.Time, instanceID, direction string, msg sip.Message, wire sipTraceWire) {
		trace := struct {
			instanceID   string
			direction    string
			method       string
			responseCode int
		}{
			instanceID: instanceID,
			direction:  direction,
		}

		switch m := msg.(type) {
		case *sip.Request:
			trace.method = string(m.Method)
		case *sip.Response:
			trace.responseCode = m.StatusCode
		}

		traces = append(traces, trace)
	})

	closed := false
	im.instances["inst-1"].registerTx = &cleanupTraceRegisterTransaction{
		unregister: func(context.Context) error {
			rawRegister := strings.Join([]string{
				"REGISTER sip:pbx.local:5060 SIP/2.0",
				"Via: SIP/2.0/UDP 127.0.0.1:15060;branch=z9hG4bK-unregister",
				"From: <sip:4603@pbx.local>;tag=from-tag",
				"To: <sip:4603@pbx.local>",
				"Call-ID: unregister-call-1",
				"CSeq: 2 REGISTER",
				"Contact: <sip:4603@127.0.0.1:15060>;expires=0",
				"Expires: 0",
				"Content-Length: 0",
				"",
				"",
			}, "\r\n")
			rawResponse := strings.Join([]string{
				"SIP/2.0 200 OK",
				"Via: SIP/2.0/UDP 127.0.0.1:15060;branch=z9hG4bK-unregister",
				"From: <sip:4603@pbx.local>;tag=from-tag",
				"To: <sip:4603@pbx.local>;tag=to-tag",
				"Call-ID: unregister-call-1",
				"CSeq: 2 REGISTER",
				"Content-Length: 0",
				"",
				"",
			}, "\r\n")

			im.handleSIPTrace(time.Now(), "sent", sip.SocketInfo{Transport: "UDP", LocalAddr: "127.0.0.1:15060"}, []byte(rawRegister))
			im.handleSIPTrace(time.Now(), "received", sip.SocketInfo{Transport: "UDP", LocalAddr: "127.0.0.1:15060"}, []byte(rawResponse))
			return nil
		},
		close: func() error {
			closed = true
			return nil
		},
	}

	done := make(chan error, 1)
	go func() {
		done <- im.Cleanup()
	}()

	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("Cleanup failed: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Cleanup hung while unregister trace re-entered the instance manager")
	}

	if !closed {
		t.Fatal("expected register transaction to be closed during cleanup")
	}
	if len(traces) != 2 {
		t.Fatalf("expected 2 unregister trace callbacks, got %d", len(traces))
	}
	if traces[0].instanceID != "inst-1" || traces[0].direction != "sent" || traces[0].method != "REGISTER" {
		t.Fatalf("unexpected unregister request trace: %+v", traces[0])
	}
	if traces[1].instanceID != "inst-1" || traces[1].direction != "received" || traces[1].responseCode != sip.StatusOK {
		t.Fatalf("unexpected unregister response trace: %+v", traces[1])
	}
}

func TestCleanup_ReportsUnregisterFailure(t *testing.T) {
	im := NewInstanceManager()
	im.instances["inst-1"] = &ManagedInstance{
		Config: SipInstanceConfig{DN: "4603"},
		Port:   15060,
	}

	var reportedInstanceID string
	var reportedMessage string
	im.SetCleanupErrorHandler(func(instanceID, message string) {
		reportedInstanceID = instanceID
		reportedMessage = message
	})

	closed := false
	im.instances["inst-1"].registerTx = &cleanupTraceRegisterTransaction{
		unregister: func(context.Context) error {
			return errors.New("SIP/2.0 404 Not Found")
		},
		close: func() error {
			closed = true
			return nil
		},
	}

	err := im.Cleanup()
	if err == nil {
		t.Fatal("expected cleanup to return unregister failure")
	}
	if !strings.Contains(err.Error(), "instance inst-1 unregister failed: SIP/2.0 404 Not Found") {
		t.Fatalf("unexpected cleanup error: %v", err)
	}
	if reportedInstanceID != "inst-1" {
		t.Fatalf("expected cleanup error for inst-1, got %q", reportedInstanceID)
	}
	if reportedMessage != "Unregister failed for DN 4603: SIP/2.0 404 Not Found" {
		t.Fatalf("unexpected cleanup error message: %q", reportedMessage)
	}
	if !closed {
		t.Fatal("expected register transaction to be closed during cleanup")
	}
}

func TestCleanup_StartPoolUnregisterUsesSharedDeadline(t *testing.T) {
	originalTimeout := unregisterCleanupTimeout
	originalWorkers := unregisterCleanupWorkers
	unregisterCleanupTimeout = 50 * time.Millisecond
	unregisterCleanupWorkers = 4
	t.Cleanup(func() {
		unregisterCleanupTimeout = originalTimeout
		unregisterCleanupWorkers = originalWorkers
	})

	im := NewInstanceManager()
	im.instances["pool-a"] = &ManagedInstance{
		Config: SipInstanceConfig{DN: "200010"},
	}

	var closed atomic.Int32
	for i := 0; i < 12; i++ {
		im.instances["pool-a"].registerTxs = append(im.instances["pool-a"].registerTxs, registerTransactionEntry{dn: "200010", tx: &cleanupTraceRegisterTransaction{
			unregister: func(ctx context.Context) error {
				<-ctx.Done()
				return ctx.Err()
			},
			close: func() error {
				closed.Add(1)
				return nil
			},
		}})
	}

	start := time.Now()
	err := im.Cleanup()
	elapsed := time.Since(start)

	if err == nil {
		t.Fatal("expected cleanup deadline error")
	}
	if !strings.Contains(err.Error(), context.DeadlineExceeded.Error()) {
		t.Fatalf("expected deadline error, got %v", err)
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("expected bounded cleanup, took %v", elapsed)
	}
	if closed.Load() != 12 {
		t.Fatalf("expected all transactions to be closed, got %d", closed.Load())
	}
}

func TestCleanup_StartPoolUnregisterReportsActualDN(t *testing.T) {
	im := NewInstanceManager()
	im.instances["pool-a"] = &ManagedInstance{
		Config: SipInstanceConfig{DN: "200010"},
		registerTxs: []registerTransactionEntry{
			{
				dn: "200011",
				tx: &cleanupTraceRegisterTransaction{
					unregister: func(context.Context) error {
						return errors.New("SIP/2.0 500 Server Error")
					},
				},
			},
		},
	}

	var reportedMessage string
	im.SetCleanupErrorHandler(func(instanceID, message string) {
		reportedMessage = message
	})

	err := im.Cleanup()
	if err == nil {
		t.Fatal("expected unregister failure")
	}
	if reportedMessage != "Unregister failed for DN 200011: SIP/2.0 500 Server Error" {
		t.Fatalf("expected actual pool DN in cleanup error, got %q", reportedMessage)
	}
}

func TestStartServing_ReturnsErrorWhenListenerPortAlreadyInUse(t *testing.T) {
	im := NewInstanceManager()
	im.basePort = 15124
	im.nextPort = 15124

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-test": {
				Config: SipInstanceConfig{
					ID:    "instance-test",
					Label: "Test Instance",
					DN:    "303",
				},
				StartNodes: []*GraphNode{},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	if err := im.CreateInstances(graph); err != nil {
		t.Fatalf("Failed to create instances: %v", err)
	}
	t.Cleanup(func() {
		_ = im.Cleanup()
	})

	inst, err := im.GetInstance("instance-test")
	if err != nil {
		t.Fatalf("Failed to get instance: %v", err)
	}

	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(inst.Port))
	blocker, err := net.ListenPacket("udp", addr)
	if err != nil {
		t.Fatalf("failed to occupy port %d: %v", inst.Port, err)
	}
	defer blocker.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	err = im.StartServing(ctx)
	if err == nil {
		t.Fatal("expected StartServing to return listener startup error")
	}
	if !strings.Contains(err.Error(), "failed to start listener") {
		t.Fatalf("expected startup error wrapper, got %v", err)
	}
}

func TestStartServingLetsReferSendImmediatelyFromUDPListener(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()

	im := NewInstanceManager()
	im.SetContext(ctx)
	im.basePort = nextAvailableUDPPort(t)
	im.nextPort = im.basePort
	blockLog := make(chan struct{})
	logger := slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{
		ReplaceAttr: func(_ []string, attr slog.Attr) slog.Attr {
			if attr.Key == slog.MessageKey && attr.Value.String() == "Listening on transport" {
				select {
				case <-blockLog:
				case <-ctx.Done():
				}
			}
			return attr
		},
	}))
	im.SetLoggerFactory(func(context.Context, string) *slog.Logger { return logger })
	if err := im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{
		"phone": {Config: SipInstanceConfig{ID: "phone", DN: "100", UseCustomLocalEndpoint: true, LocalIP: "127.0.0.1"}},
	}}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = im.Cleanup() })
	defer close(blockLog)
	inst, err := im.GetInstance("phone")
	if err != nil {
		t.Fatal(err)
	}
	if err := im.StartServing(ctx); err != nil {
		t.Fatal(err)
	}
	uri := sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1", Port: peer.LocalAddr().(*net.UDPAddr).Port}
	contact := sip.Uri{Scheme: "sip", User: "100", Host: "127.0.0.1", Port: inst.Port}
	client, err := inst.newRequestClient("udp", contact)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	req := sip.NewRequest(sip.REFER, uri)
	if err := client.WriteRequest(req); err != nil {
		t.Fatalf("send immediately after listener startup: %v", err)
	}
	deadline, _ := ctx.Deadline()
	if err := peer.SetReadDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	var b [2048]byte
	_, from, err := peer.ReadFromUDP(b[:])
	if err != nil || from.Port != inst.Port {
		t.Fatalf("expected REFER from UDP listener port %d, got %v: %v", inst.Port, from, err)
	}
}

func TestCleanup_ClosesManagedUserAgent(t *testing.T) {
	im := NewInstanceManager()
	im.basePort = 15130
	im.nextPort = 15130

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-test": {
				Config: SipInstanceConfig{
					ID:    "instance-test",
					Label: "Test Instance",
					DN:    "302",
				},
				StartNodes: []*GraphNode{},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	if err := im.CreateInstances(graph); err != nil {
		t.Fatalf("Failed to create instances: %v", err)
	}

	inst, err := im.GetInstance("instance-test")
	if err != nil {
		t.Fatalf("Failed to get instance: %v", err)
	}
	if inst.SIPUA == nil {
		t.Fatal("expected SIPUA before cleanup")
	}

	if err := im.Cleanup(); err != nil {
		t.Fatalf("Cleanup failed: %v", err)
	}

	if inst.SIPUA != nil {
		t.Fatal("expected cleanup to close and clear SIPUA")
	}
}

func TestGetInstance_NotFound(t *testing.T) {
	im := NewInstanceManager()

	// 존재하지 않는 인스턴스 조회
	_, err := im.GetInstance("non-existent")
	if err == nil {
		t.Error("Expected error for non-existent instance, got nil")
	}
}

func TestReset(t *testing.T) {
	im := NewInstanceManager()
	im.basePort = 15090
	im.nextPort = 15090

	// ExecutionGraph 생성
	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-reset": {
				Config: SipInstanceConfig{
					ID:    "instance-reset",
					Label: "Reset Test",
					DN:    "400",
				},
				StartNodes: []*GraphNode{},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	// 인스턴스 생성
	err := im.CreateInstances(graph)
	if err != nil {
		t.Fatalf("Failed to create instances: %v", err)
	}

	// Reset 호출
	im.Reset()

	// 검증: instances 맵이 비어있는지
	if len(im.instances) != 0 {
		t.Errorf("Expected 0 instances after reset, got %d", len(im.instances))
	}

	// 검증: nextPort가 리셋되었는지
	if im.nextPort != im.basePort {
		t.Errorf("Expected nextPort to be reset to basePort (%d), got %d", im.basePort, im.nextPort)
	}
}

func TestResolveTarget_RejectsBareDN(t *testing.T) {
	im := NewInstanceManager()

	_, err := im.ResolveTarget("100")
	if err == nil {
		t.Fatal("expected bare DN target to be rejected")
	}
}

func TestResolveTarget_BySIPURI(t *testing.T) {
	im := NewInstanceManager()

	resolved, err := im.ResolveTarget("sip:200@example.com")
	if err != nil {
		t.Fatalf("ResolveTarget should accept raw SIP URI: %v", err)
	}
	if resolved != "sip:200@example.com" {
		t.Fatalf("expected same SIP URI, got %s", resolved)
	}
}

func TestResolveTarget_RejectsUnknownBareTarget(t *testing.T) {
	im := NewInstanceManager()

	_, err := im.ResolveTarget("999")
	if err == nil {
		t.Fatal("expected error for bare non-SIP target")
	}
}

func TestResolveOutboundNumber_LocalDNUsesSourcePBX(t *testing.T) {
	im := NewInstanceManager()
	im.instances["source"] = &ManagedInstance{
		Config: SipInstanceConfig{
			ID:           "source",
			DN:           "100",
			PBXHost:      "pbx.example.com",
			PBXPort:      "5070",
			PBXTransport: "TCP",
		},
		Port: 15100,
	}
	im.instances["target"] = &ManagedInstance{
		Config: SipInstanceConfig{ID: "target", DN: "200", PBXTransport: "TCP"},
		Port:   15102,
	}
	im.dnToID["100"] = "source"
	im.dnToID["200"] = "target"

	resolved, err := im.ResolveOutboundNumber("source", "200")
	if err != nil {
		t.Fatalf("ResolveOutboundNumber failed: %v", err)
	}
	if resolved != "sip:200@pbx.example.com:5070;transport=tcp" {
		t.Fatalf("expected outbound PBX URI, got %s", resolved)
	}
}

func TestResolveOutboundNumber_ExternalUsesSourcePBX(t *testing.T) {
	im := NewInstanceManager()
	im.instances["source"] = &ManagedInstance{
		Config: SipInstanceConfig{
			ID:           "source",
			DN:           "100",
			PBXHost:      "pbx.example.com",
			PBXPort:      "5070",
			PBXTransport: "TCP",
		},
	}
	im.dnToID["100"] = "source"

	resolved, err := im.ResolveOutboundNumber("source", "4300_1")
	if err != nil {
		t.Fatalf("ResolveOutboundNumber failed: %v", err)
	}
	if resolved != "sip:4300_1@pbx.example.com:5070;transport=tcp" {
		t.Fatalf("expected outbound PBX URI, got %s", resolved)
	}
}

func TestResolveOutboundNumber_LocalDNRequiresPBXHost(t *testing.T) {
	im := NewInstanceManager()
	im.instances["source"] = &ManagedInstance{
		Config: SipInstanceConfig{ID: "source", DN: "100"},
	}
	im.instances["target"] = &ManagedInstance{
		Config: SipInstanceConfig{ID: "target", DN: "200"},
	}

	_, err := im.ResolveOutboundNumber("source", "200")
	if err == nil {
		t.Fatal("expected PBX host error")
	}
}

func TestResolveOutboundNumber_ExternalRequiresPBXHost(t *testing.T) {
	im := NewInstanceManager()
	im.instances["source"] = &ManagedInstance{
		Config: SipInstanceConfig{ID: "source", DN: "100"},
	}

	_, err := im.ResolveOutboundNumber("source", "999")
	if err == nil {
		t.Fatal("expected PBX host error")
	}
}

func TestBuildOutboundInviteOptions_UsesDNForFromAndContact(t *testing.T) {
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			DN:           "4604",
			PBXHost:      "100.100.108.151",
			PBXTransport: "TCP",
		},
		Port: 15060,
	}

	opts, err := buildOutboundInviteOptions(t.Context(), inst)
	if err != nil {
		t.Fatalf("buildOutboundInviteOptions failed: %v", err)
	}

	req := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: "4603", Host: "100.100.108.151", Port: 5060})
	for _, header := range opts.Headers {
		req.AppendHeader(header)
	}

	if from := req.From(); from == nil || from.Address.User != "4604" || from.Address.Host != "100.100.108.151" {
		t.Fatalf("unexpected From header: %#v", from)
	}
	if contact := req.Contact(); contact == nil || contact.Address.User != "4604" || contact.Address.Port != 15060 {
		t.Fatalf("unexpected Contact header: %#v", contact)
	} else {
		transport, ok := contact.Address.UriParams.Get("transport")
		if !ok || transport != "tcp" {
			t.Fatalf("expected tcp contact transport, got %#v", contact)
		}
	}
	if opts.Username != "" {
		t.Fatalf("expected empty invite auth username, got %q", opts.Username)
	}
	if opts.Password != "" {
		t.Fatalf("expected empty invite auth password, got %q", opts.Password)
	}
}

func TestBuildOutboundInviteOptions_TrunkFallsBackToAnonymousIdentity(t *testing.T) {
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			Kind:    "trunk",
			PBXHost: "100.100.108.151",
		},
		Port: 15060,
	}

	opts, err := buildOutboundInviteOptions(t.Context(), inst)
	if err != nil {
		t.Fatalf("buildOutboundInviteOptions failed: %v", err)
	}

	req := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: "9000", Host: "100.100.108.151", Port: 5060})
	for _, header := range opts.Headers {
		req.AppendHeader(header)
	}

	if from := req.From(); from == nil || from.Address.User != "Anonymous" || from.DisplayName != "Anonymous" {
		t.Fatalf("unexpected From header: %#v", from)
	}
	if contact := req.Contact(); contact == nil || contact.Address.User != "Anonymous" || contact.Address.Port != 15060 {
		t.Fatalf("unexpected Contact header: %#v", contact)
	}
	if opts.Username != "" || opts.Password != "" {
		t.Fatalf("expected trunk anonymous invite not to use register auth credentials, got %q/%q", opts.Username, opts.Password)
	}
}

func TestBuildOutboundInviteOptions_UsesRegisterAuthCredentialsWhenRegisterEnabled(t *testing.T) {
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			DN:           "4604",
			Register:     true,
			RegisterAuth: true,
			AuthID:       "alice",
			AuthPassword: "secret",
			PBXHost:      "100.100.108.151",
		},
		Port: 15060,
	}

	opts, err := buildOutboundInviteOptions(t.Context(), inst)
	if err != nil {
		t.Fatalf("buildOutboundInviteOptions failed: %v", err)
	}

	if opts.Username != "alice" {
		t.Fatalf("expected invite auth username alice, got %q", opts.Username)
	}
	if opts.Password != "secret" {
		t.Fatalf("expected invite auth password secret, got %q", opts.Password)
	}
}

func TestBuildOutboundInviteOptions_FallsBackToDNWhenAuthIDIsEmpty(t *testing.T) {
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			DN:           "4604",
			Register:     true,
			RegisterAuth: true,
			AuthPassword: "secret",
			PBXHost:      "100.100.108.151",
		},
		Port: 15060,
	}

	opts, err := buildOutboundInviteOptions(t.Context(), inst)
	if err != nil {
		t.Fatalf("buildOutboundInviteOptions failed: %v", err)
	}

	if opts.Username != "4604" {
		t.Fatalf("expected invite auth username fallback to DN, got %q", opts.Username)
	}
	if opts.Password != "secret" {
		t.Fatalf("expected invite auth password secret, got %q", opts.Password)
	}
}

func TestBuildOutboundInviteOptions_ReusesRegisterAuthForInviteChallenge(t *testing.T) {
	requester := &inviteAuthRequester{}

	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatalf("NewUA failed: %v", err)
	}
	t.Cleanup(func() {
		_ = ua.Close()
	})

	client, err := sipgo.NewClient(ua)
	if err != nil {
		t.Fatalf("NewClient failed: %v", err)
	}
	client.TxRequester = requester

	diagoUA := diago.NewDiago(ua, diago.WithClient(client))
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			DN:           "4604",
			Register:     true,
			RegisterAuth: true,
			AuthID:       "alice",
			AuthPassword: "secret",
			PBXHost:      "pbx.example.com",
		},
		UA:   diagoUA,
		Port: 15060,
	}

	opts, err := buildOutboundInviteOptions(t.Context(), inst)
	if err != nil {
		t.Fatalf("buildOutboundInviteOptions failed: %v", err)
	}

	_, _, err = inst.UA.Invite(context.Background(), sip.Uri{Scheme: "sip", User: "4603", Host: "pbx.example.com"}, opts)
	if err == nil {
		t.Fatal("expected invite to stop on final non-success response")
	}

	requests := requester.snapshot()
	if len(requests) != 2 {
		t.Fatalf("expected invite auth retry to send 2 requests, got %d", len(requests))
	}
	if requests[0].GetHeader("Authorization") != nil {
		t.Fatal("expected first INVITE to be sent without Authorization header")
	}
	if requests[1].GetHeader("Authorization") == nil {
		t.Fatal("expected second INVITE to include Authorization header")
	}
}

func TestBuildOutboundInviteOptions_RequiresDN(t *testing.T) {
	inst := &ManagedInstance{
		Config: SipInstanceConfig{
			PBXHost: "100.100.108.151",
		},
		Port: 15060,
	}

	_, err := buildOutboundInviteOptions(t.Context(), inst)
	if err == nil {
		t.Fatal("expected DN error")
	}
}

func TestCreateInstances_DuplicateDN(t *testing.T) {
	im := NewInstanceManager()

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-a": {
				Config: SipInstanceConfig{ID: "instance-a", DN: "100"},
			},
			"instance-b": {
				Config: SipInstanceConfig{ID: "instance-b", DN: "100"},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	err := im.CreateInstances(graph)
	if err == nil {
		t.Fatal("expected duplicate DN error")
	}
}

func TestCreateInstances_StartPoolRejectsOverlappingDN(t *testing.T) {
	im := NewInstanceManager()

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-a": {
				Config: SipInstanceConfig{ID: "instance-a", DN: "200012"},
			},
			"pool-a": {
				Config: SipInstanceConfig{ID: "pool-a", DN: "200010"},
				Pool: &StartPoolConfig{
					StartDN:          "200010",
					EndDN:            "200019",
					CPS:              1,
					MaxCalls:         1,
					ConcurrencyCalls: 1,
				},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	err := im.CreateInstances(graph)
	if err == nil {
		t.Fatal("expected overlapping Start Pool DN error")
	}
	if !strings.Contains(err.Error(), `duplicate DN "200012"`) {
		t.Fatalf("expected duplicate DN error, got %v", err)
	}
}

func TestCreateInstances_StartPoolRejectsTooLargeRange(t *testing.T) {
	im := NewInstanceManager()

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"pool-a": {
				Config: SipInstanceConfig{ID: "pool-a", DN: "1"},
				Pool: &StartPoolConfig{
					StartDN:          "1",
					EndDN:            "10001",
					CPS:              1,
					MaxCalls:         1,
					ConcurrencyCalls: 1,
				},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	err := im.CreateInstances(graph)
	if err == nil {
		t.Fatal("expected oversized Start Pool range error")
	}
	if !strings.Contains(err.Error(), "start pool range is too large") {
		t.Fatalf("expected range size error, got %v", err)
	}
}

func TestCreateInstances_RejectsDuplicateCustomLocalEndpoint(t *testing.T) {
	im := NewInstanceManager()

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"instance-a": {
				Config: SipInstanceConfig{
					ID:                     "instance-a",
					DN:                     "100",
					UseCustomLocalEndpoint: true,
					LocalIP:                "127.0.0.1",
					LocalPort:              15420,
				},
			},
			"instance-b": {
				Config: SipInstanceConfig{
					ID:                     "instance-b",
					DN:                     "200",
					UseCustomLocalEndpoint: true,
					LocalIP:                "127.0.0.1",
					LocalPort:              15420,
				},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	err := im.CreateInstances(graph)
	if err == nil {
		t.Fatal("expected duplicate custom local endpoint error")
	}
	if !strings.Contains(err.Error(), "already reserved") {
		t.Fatalf("expected reserved endpoint error, got %v", err)
	}
}

func TestCreateInstances_AutoPortSkipsReservedCustomLocalEndpoint(t *testing.T) {
	im := NewInstanceManager()
	im.basePort = 15440
	im.nextPort = 15440

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"custom": {
				Config: SipInstanceConfig{
					ID:                     "custom",
					DN:                     "100",
					UseCustomLocalEndpoint: true,
					LocalIP:                "127.0.0.1",
					LocalPort:              15440,
				},
			},
			"auto": {
				Config: SipInstanceConfig{
					ID: "auto",
					DN: "200",
				},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	if err := im.CreateInstances(graph); err != nil {
		t.Fatalf("CreateInstances failed: %v", err)
	}
	t.Cleanup(func() {
		_ = im.Cleanup()
	})

	if im.instances["custom"].Port != 15440 {
		t.Fatalf("expected custom port 15440, got %d", im.instances["custom"].Port)
	}
	if im.instances["auto"].Port != 15442 {
		t.Fatalf("expected auto port to skip reserved custom port and use 15442, got %d", im.instances["auto"].Port)
	}
}

func TestCreateInstances_EnablesDialogContactRewrite(t *testing.T) {
	im := NewInstanceManager()
	im.basePort = 15450
	im.nextPort = 15450

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"caller": {
				Config: SipInstanceConfig{
					ID:      "caller",
					DN:      "1000",
					PBXHost: "127.0.0.1",
					PBXPort: "5060",
				},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	if err := im.CreateInstances(graph); err != nil {
		t.Fatalf("CreateInstances failed: %v", err)
	}
	t.Cleanup(func() {
		_ = im.Cleanup()
	})

	inst, err := im.GetInstance("caller")
	if err != nil {
		t.Fatalf("caller instance not found: %v", err)
	}

	dialog, err := inst.UA.NewDialog(sip.Uri{Scheme: "sip", User: "1001", Host: "127.0.0.1", Port: 5060}, diago.NewDialogOptions{})
	if err != nil {
		t.Fatalf("NewDialog failed: %v", err)
	}

	if !dialog.DialogClientSession.UA.RewriteContact {
		t.Fatal("expected dialogs to rewrite Contact to response source for routable ACK/BYE requests")
	}
}

func TestHandleSIPTrace_CapturesRegisterMessagesForKnownInstance(t *testing.T) {
	im := NewInstanceManager()
	im.instances["inst-1"] = &ManagedInstance{Port: 15060}

	var captured []sip.Message
	var capturedRaw []string
	var capturedInstanceID string
	var capturedDirection string
	im.SetSIPTraceHandler(func(_ time.Time, instanceID, direction string, msg sip.Message, wire sipTraceWire) {
		captured = append(captured, msg)
		if wire.raw != "" {
			capturedRaw = append(capturedRaw, wire.raw)
		}
		capturedInstanceID = instanceID
		capturedDirection = direction
	})

	rawInvite := strings.Join([]string{
		"INVITE sip:4603@pbx.example.com SIP/2.0",
		"Via: SIP/2.0/UDP 127.0.0.1:15060;branch=z9hG4bK-123",
		"From: <sip:4604@pbx.example.com>;tag=from-tag",
		"To: <sip:4603@pbx.example.com>",
		"Call-ID: sip-call-1",
		"CSeq: 1 INVITE",
		"Content-Length: 0",
		"",
		"",
	}, "\r\n")
	im.handleSIPTrace(time.Now(), "sent", sip.SocketInfo{Transport: "UDP", LocalAddr: "127.0.0.1:15060"}, []byte(rawInvite))

	if len(captured) != 1 {
		t.Fatalf("expected one captured INVITE, got %d", len(captured))
	}
	if capturedInstanceID != "inst-1" {
		t.Fatalf("expected inst-1, got %s", capturedInstanceID)
	}
	if capturedDirection != "sent" {
		t.Fatalf("expected sent direction, got %s", capturedDirection)
	}

	rawRegister := strings.Join([]string{
		"REGISTER sip:pbx.example.com SIP/2.0",
		"Via: SIP/2.0/UDP 127.0.0.1:15060;branch=z9hG4bK-124",
		"From: <sip:4604@pbx.example.com>;tag=from-tag",
		"To: <sip:4604@pbx.example.com>",
		"Call-ID: register-call-1",
		"CSeq: 2 REGISTER",
		"Content-Length: 0",
		"",
		"",
	}, "\r\n")
	im.handleSIPTrace(time.Now(), "sent", sip.SocketInfo{Transport: "UDP", LocalAddr: "127.0.0.1:15060"}, []byte(rawRegister))

	if len(captured) != 2 {
		t.Fatalf("expected REGISTER to be captured, got %d captured messages", len(captured))
	}

	registerReq, ok := captured[1].(*sip.Request)
	if !ok {
		t.Fatalf("expected second captured message to be REGISTER request, got %T", captured[1])
	}
	if registerReq.Method != sip.REGISTER {
		t.Fatalf("expected REGISTER method, got %s", registerReq.Method)
	}
	if capturedRaw[1] != rawRegister {
		t.Fatalf("expected raw REGISTER to be preserved, got %#v", capturedRaw[1])
	}

	rawRegisterResponse := strings.Join([]string{
		"SIP/2.0 200 OK",
		"Via: SIP/2.0/UDP 127.0.0.1:15060;branch=z9hG4bK-124",
		"From: <sip:4604@pbx.example.com>;tag=from-tag",
		"To: <sip:4604@pbx.example.com>;tag=to-tag",
		"Call-ID: register-call-1",
		"CSeq: 2 REGISTER",
		"Content-Length: 0",
		"",
		"",
	}, "\r\n")
	im.handleSIPTrace(time.Now(), "received", sip.SocketInfo{Transport: "UDP", LocalAddr: "127.0.0.1:15060"}, []byte(rawRegisterResponse))

	if len(captured) != 3 {
		t.Fatalf("expected REGISTER response to be captured, got %d captured messages", len(captured))
	}

	registerRes, ok := captured[2].(*sip.Response)
	if !ok {
		t.Fatalf("expected third captured message to be REGISTER response, got %T", captured[2])
	}
	if registerRes.StatusCode != sip.StatusOK {
		t.Fatalf("expected 200 OK, got %d", registerRes.StatusCode)
	}
	if capturedRaw[2] != rawRegisterResponse {
		t.Fatalf("expected raw REGISTER response to be preserved, got %#v", capturedRaw[2])
	}
}

// TestStringToCodecs는 stringToCodecs 함수의 코덱 변환을 테스트한다
func TestStringToCodecs(t *testing.T) {
	tests := []struct {
		name         string
		input        []string
		expectedLen  int
		lastIsTelEvt bool
	}{
		{"PCMU and PCMA", []string{"PCMU", "PCMA"}, 3, true},
		{"PCMU only", []string{"PCMU"}, 2, true},
		{"empty", []string{}, 1, true},
		{"invalid codec ignored", []string{"INVALID", "PCMU"}, 2, true},
		{"all invalid", []string{"INVALID", "UNKNOWN"}, 1, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := stringToCodecs(tt.input)
			if len(result) != tt.expectedLen {
				t.Errorf("stringToCodecs(%v): expected %d codecs, got %d", tt.input, tt.expectedLen, len(result))
			}
			if tt.lastIsTelEvt && len(result) > 0 {
				last := result[len(result)-1]
				if last != media.CodecTelephoneEvent8000 {
					t.Errorf("stringToCodecs(%v): last codec should be CodecTelephoneEvent8000", tt.input)
				}
			}
		})
	}
}
