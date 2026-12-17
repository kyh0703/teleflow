package diago

import (
	"context"
	"errors"
	"go/build"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"runtime/debug"
	"strconv"
	"strings"
	"testing"
	"time"
	"unsafe"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/emiago/sipgo/siptest"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/pkg/eventhandler"
)

func testDiagoAudioFixture(t *testing.T) string {
	t.Helper()

	version := "v0.28.0"
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, dep := range info.Deps {
			if dep.Path == "github.com/emiago/diago" && dep.Version != "" {
				version = dep.Version
				break
			}
		}
	}

	modCache := os.Getenv("GOMODCACHE")
	if modCache == "" {
		modCache = filepath.Join(build.Default.GOPATH, "pkg", "mod")
	}

	filePath := filepath.Join(modCache, "github.com", "emiago", "diago@"+version, "testdata", "files", "demo-echodone.wav")
	if _, err := os.Stat(filePath); err != nil {
		t.Fatalf("diago audio fixture not found at %s: %v", filePath, err)
	}
	return filePath
}

// TestExecuteChain_BasicSuccess는 ExecuteChain의 기본 구조를 검증한다
func TestExecuteChain_BasicSuccess(t *testing.T) {
	// 2개 노드 체인 생성
	node1 := &GraphNode{
		ID:         "node1",
		Type:       "command",
		InstanceID: "inst1",
		Command:    "MakeCall",
		TargetURI:  "sip:test@example.com",
		Timeout:    10 * time.Second,
	}

	node2 := &GraphNode{
		ID:         "node2",
		Type:       "event",
		InstanceID: "inst1",
		Event:      string(eventhandler.SIPEventAlerted),
		Timeout:    5 * time.Second,
	}

	// SuccessNext 연결
	node1.SuccessNext = node2

	// 구조 검증
	if node1.SuccessNext != node2 {
		t.Errorf("node1.SuccessNext should point to node2")
	}
	if node2.SuccessNext != nil {
		t.Errorf("node2.SuccessNext should be nil")
	}
	if node1.FailureNext != nil {
		t.Errorf("node1.FailureNext should be nil")
	}
}

// TestSessionStore_StoreAndGet는 SessionStore의 저장/조회를 테스트한다
func TestSessionStore_StoreAndGet(t *testing.T) {
	store := NewSessionStore()

	// Dialog 저장 (nil이 아닌 mock 타입 필요 - 실제 테스트는 통합 테스트에서)
	// 여기서는 존재하지 않는 키 조회 테스트
	_, exists := store.GetDialog("nonexistent", defaultCallID)
	if exists {
		t.Errorf("GetDialog should return false for nonexistent key")
	}
}

func TestSessionStoreSeparatesInstanceIDsFromLogicalCallIDs(t *testing.T) {
	store := NewSessionStore()
	left := newFakeTransferDialogWithCallID("sip-left")
	right := newFakeTransferDialogWithCallID("sip-right")
	store.StoreDialog("site", "phone:call", left)
	store.StoreDialog("site:phone", "call", right)
	if got, _ := store.GetDialog("site", "phone:call"); got != left {
		t.Fatal("dialog from another SIP instance replaced the original logical call")
	}
	if _, ok := store.GetLogicalCallIDBySIPCallID("site", "sip-right"); ok {
		t.Fatal("SIP Call-ID lookup escaped its owning instance")
	}
}

func TestSessionStore_MultiDialogIsolation(t *testing.T) {
	store := NewSessionStore()

	primary := newFakeTransferDialogWithCallID("sip-call-primary")
	consult := newFakeTransferDialogWithCallID("sip-call-consult")

	store.StoreDialog("inst-1", "primary", primary)
	store.StoreDialog("inst-1", "consult", consult)

	gotPrimary, ok := store.GetDialog("inst-1", "primary")
	if !ok || gotPrimary != primary {
		t.Fatal("expected primary dialog to be stored independently")
	}
	gotConsult, ok := store.GetDialog("inst-1", "consult")
	if !ok || gotConsult != consult {
		t.Fatal("expected consult dialog to be stored independently")
	}

	primarySIPCallID, ok := store.GetSIPCallID("inst-1", "primary")
	if !ok || primarySIPCallID != "sip-call-primary" {
		t.Fatalf("expected primary sip call id sip-call-primary, got %q", primarySIPCallID)
	}
	consultSIPCallID, ok := store.GetSIPCallID("inst-1", "consult")
	if !ok || consultSIPCallID != "sip-call-consult" {
		t.Fatalf("expected consult sip call id sip-call-consult, got %q", consultSIPCallID)
	}
}

func TestSessionStore_GetLogicalCallIDBySIPCallID(t *testing.T) {
	store := NewSessionStore()
	store.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-primary"))
	store.StoreDialog("inst-1", "consult", newFakeTransferDialogWithCallID("sip-call-consult"))
	store.StoreDialog("inst-2", "primary", newFakeTransferDialogWithCallID("sip-call-primary"))

	logicalCallID, ok := store.GetLogicalCallIDBySIPCallID("inst-1", "sip-call-primary")
	if !ok || logicalCallID != "primary" {
		t.Fatalf("expected inst-1 primary mapping, got %q ok=%v", logicalCallID, ok)
	}

	logicalCallID, ok = store.GetLogicalCallIDBySIPCallID("inst-1", "sip-call-consult")
	if !ok || logicalCallID != "consult" {
		t.Fatalf("expected inst-1 consult mapping, got %q ok=%v", logicalCallID, ok)
	}
}

func TestMatchesIncomingNumber(t *testing.T) {
	tests := []struct {
		name      string
		matchMode string
		expected  string
		fromUser  string
		matched   bool
	}{
		{name: "legacy empty expected accepts any caller", expected: "", fromUser: "4605", matched: true},
		{name: "legacy exact caller match", expected: "4605", fromUser: "4605", matched: true},
		{name: "legacy trimmed caller match", expected: "4605", fromUser: " 4605 ", matched: true},
		{name: "legacy different caller rejected", expected: "4605", fromUser: "9999", matched: false},
		{name: "explicit any caller accepts stale number", matchMode: incomingMatchModeAnyCaller, expected: "4605", fromUser: "9999", matched: true},
		{name: "explicit caller mode rejects missing number", matchMode: incomingMatchModeCallerNumber, expected: "", fromUser: "4605", matched: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := matchesIncomingNumber(tt.matchMode, tt.expected, tt.fromUser); got != tt.matched {
				t.Fatalf("matchesIncomingNumber(%q, %q, %q) = %v, want %v", tt.matchMode, tt.expected, tt.fromUser, got, tt.matched)
			}
		})
	}
}

func TestIncomingMatchModeForNodeUsesLegacyNumberWhenDataMissing(t *testing.T) {
	node := &GraphNode{
		IncomingNumber: "4605",
	}

	if got := incomingMatchModeForNode(node); got != incomingMatchModeCallerNumber {
		t.Fatalf("incomingMatchModeForNode() = %q, want %q", got, incomingMatchModeCallerNumber)
	}
}

func TestExecuteIncomingSkipsUnexpectedCallerUntilMatchArrives(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	ex.im.instances["inst-1"] = &ManagedInstance{
		Config:     SipInstanceConfig{ID: "inst-1", DN: "4603"},
		incomingCh: make(chan incomingCall, 2),
	}

	unexpectedDialog, unexpectedTx := newTestInboundServerDialog(t, "9999", "4603", "incoming-unexpected", nil)
	matchingDialog, _ := newTestInboundServerDialog(t, "4605", "4603", "incoming-match", nil)
	ex.im.instances["inst-1"].incomingCh <- incomingCall{dialog: unexpectedDialog}
	ex.im.instances["inst-1"].incomingCh <- incomingCall{dialog: matchingDialog}

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	node := &GraphNode{
		ID:             "evt-incoming",
		Type:           "event",
		Event:          string(eventhandler.SIPEventIncoming),
		InstanceID:     "inst-1",
		CallID:         "filtered-call",
		IncomingNumber: "4605",
		Data: map[string]interface{}{
			"matchMode": incomingMatchModeCallerNumber,
		},
	}

	if err := ex.executeIncoming(ctx, "inst-1", node, time.Second); err != nil {
		t.Fatalf("executeIncoming failed: %v", err)
	}

	storedDialog, exists := ex.sessions.GetDialog("inst-1", "filtered-call")
	if !exists {
		t.Fatal("expected matched incoming dialog to be stored")
	}
	if storedDialog != matchingDialog {
		t.Fatalf("expected matched dialog to be stored, got %T", storedDialog)
	}

	deadline := time.Now().Add(time.Second)
	for len(unexpectedTx.Result()) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}

	responses := unexpectedTx.Result()
	if len(responses) == 0 {
		t.Fatal("expected unexpected incoming dialog to be rejected")
	}
	if responses[len(responses)-1].StatusCode != sip.StatusTemporarilyUnavailable {
		t.Fatalf("expected unexpected incoming dialog to receive 480, got %d", responses[len(responses)-1].StatusCode)
	}

	var foundIgnoreLog bool
	var foundSuccessLog bool
	for _, event := range emitter.GetEventsByName(EventActionLog) {
		message, _ := event.Data["message"].(string)
		if strings.Contains(message, "Ignoring incoming call from 9999: waiting for caller 4605") {
			foundIgnoreLog = true
		}
		if strings.Contains(message, "Incoming event received from 4605 (callID: filtered-call)") {
			sipMsg, _ := event.Data["sipMessage"].(map[string]interface{})
			if sipMsg["messageType"] != "request" ||
				sipMsg["method"] != "INVITE" ||
				sipMsg["callId"] != "incoming-match" ||
				sipMsg["from"] != "4605" ||
				sipMsg["to"] != "4603" {
				t.Fatalf("unexpected Incoming SIP request payload: %#v", sipMsg)
			}
			foundSuccessLog = true
		}
	}
	if !foundIgnoreLog {
		t.Fatal("missing ignore log for unexpected caller")
	}
	if !foundSuccessLog {
		t.Fatal("missing success log for matching caller")
	}
}

// TestExecuteChain_FailureBranch는 실패 분기 처리를 검증한다
func TestExecuteChain_FailureBranch(t *testing.T) {
	// 실패 분기가 있는 노드 체인
	node1 := &GraphNode{
		ID:         "node1",
		Type:       "command",
		InstanceID: "inst1",
		Command:    "MakeCall",
	}

	nodeSuccess := &GraphNode{
		ID:         "nodeSuccess",
		Type:       "event",
		InstanceID: "inst1",
		Event:      string(eventhandler.SIPEventAlerted),
	}

	nodeFailure := &GraphNode{
		ID:         "nodeFailure",
		Type:       "event",
		InstanceID: "inst1",
		Event:      string(eventhandler.SIPEventTimeout),
		Timeout:    1 * time.Second,
	}

	node1.SuccessNext = nodeSuccess
	node1.FailureNext = nodeFailure

	// 구조 검증
	if node1.SuccessNext != nodeSuccess {
		t.Errorf("node1.SuccessNext should point to nodeSuccess")
	}
	if node1.FailureNext != nodeFailure {
		t.Errorf("node1.FailureNext should point to nodeFailure")
	}
}

func TestExecuteNode_EmitsActionLogOnFailure(t *testing.T) {
	executor, emitter := newTestExecutor(t)

	node := &GraphNode{
		ID:         "cmd-make",
		Type:       "command",
		InstanceID: "inst1",
		Command:    "MakeCall",
	}

	err := executor.executeNode(context.Background(), "inst1", node)
	if err == nil {
		t.Fatal("expected executeNode to fail")
	}

	logs := emitter.GetEventsByName(EventActionLog)
	if len(logs) == 0 {
		t.Fatal("expected action log events")
	}

	last := logs[len(logs)-1]
	if last.Data["level"] != "error" {
		t.Fatalf("expected error level log, got %v", last.Data["level"])
	}
	if last.Data["message"] != "MakeCall requires a number" {
		t.Fatalf("expected MakeCall failure reason, got %v", last.Data["message"])
	}
}

// TestSessionStore_ThreadSafety는 SessionStore의 동시성을 검증한다
func TestSessionStore_ThreadSafety(t *testing.T) {
	store := NewSessionStore()
	ctx := context.Background()

	// 여러 goroutine에서 동시 접근
	done := make(chan bool, 2)

	go func() {
		for i := 0; i < 100; i++ {
			store.GetDialog("test", defaultCallID)
		}
		done <- true
	}()

	go func() {
		for i := 0; i < 100; i++ {
			store.GetDialog("test", defaultCallID)
		}
		done <- true
	}()

	// 완료 대기 (타임아웃 포함)
	for i := 0; i < 2; i++ {
		select {
		case <-done:
			// success
		case <-time.After(5 * time.Second):
			t.Fatal("SessionStore operations timed out - possible deadlock")
		}
	}

	// Cleanup 호출 테스트 (panic 없이 완료되어야 함)
	store.HangupAll(ctx)
	store.CloseAll()
}

// TestIsValidDTMF는 isValidDTMF 함수의 유효/무효 문자 검증을 테스트한다
func TestIsValidDTMF(t *testing.T) {
	tests := []struct {
		name     string
		input    rune
		expected bool
	}{
		// 유효 문자
		{"digit 0", '0', true},
		{"digit 1", '1', true},
		{"digit 5", '5', true},
		{"digit 9", '9', true},
		{"star", '*', true},
		{"hash", '#', true},
		{"letter A", 'A', true},
		{"letter B", 'B', true},
		{"letter C", 'C', true},
		{"letter D", 'D', true},
		// 무효 문자
		{"letter E", 'E', false},
		{"lowercase a", 'a', false},
		{"lowercase b", 'b', false},
		{"at sign", '@', false},
		{"space", ' ', false},
		{"exclamation", '!', false},
		{"letter Z", 'Z', false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := isValidDTMF(tt.input)
			if result != tt.expected {
				t.Errorf("isValidDTMF(%c) = %v, expected %v", tt.input, result, tt.expected)
			}
		})
	}
}

// newTestExecutor creates a minimal Executor for error path testing
func newTestExecutor(t *testing.T) (*Executor, *TestEventEmitter) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { repo.Close() })

	eng := NewEngine(repo)
	te := &TestEventEmitter{}
	eng.SetEventEmitter(te)

	executor := NewExecutor(eng, eng.im)
	return executor, te
}

type fakeTransferDialog struct {
	dialogSIP     *sipgo.Dialog
	remoteContact *sip.ContactHeader
	ctx           context.Context
	hangupCalled  int
	inviteCalled  int
	ackCalled     int
	closeCalled   int
	referCalled   int
	inviteErr     error
	ackErr        error
	referErr      error
	notifyCodes   []int
	lastReferTo   *sip.Uri
}

type fakeHangupDialog struct {
	dialogSIP    *sipgo.Dialog
	hangupCalled int
	hangupErr    error
}

type cleanupAwareDialog struct {
	dialogSIP    *sipgo.Dialog
	hangupCalled int
	closeCalled  int
	onHangup     func()
	onClose      func()
}

type fakeInboundAnswerExecutor struct {
	answerWithRemoteOfferCalled    int
	answerWithoutRemoteOfferCalled int
	answerWithRemoteOfferErr       error
	answerWithoutRemoteOfferErr    error
	lastAnswerOptions              diago.AnswerOptions
}

func (d *fakeTransferDialog) Id() string { return "fake-transfer-dialog" }

func (d *fakeTransferDialog) Context() context.Context {
	if d.ctx != nil {
		return d.ctx
	}
	return context.Background()
}

func (d *fakeTransferDialog) Hangup(ctx context.Context) error {
	d.hangupCalled++
	return nil
}

func (d *fakeTransferDialog) Media() *diago.DialogMedia { return nil }

func (d *fakeTransferDialog) DialogSIP() *sipgo.Dialog { return d.dialogSIP }

func (d *fakeTransferDialog) Do(ctx context.Context, req *sip.Request) (*sip.Response, error) {
	return nil, nil
}

func (d *fakeTransferDialog) Close() error {
	d.closeCalled++
	return nil
}

func (d *fakeTransferDialog) RemoteContact() *sip.ContactHeader { return d.remoteContact }

func (d *fakeTransferDialog) Invite(ctx context.Context, opts diago.InviteClientOptions) (*diago.DialogMedia, error) {
	d.inviteCalled++
	return nil, d.inviteErr
}

func (d *fakeTransferDialog) Ack(ctx context.Context) error {
	d.ackCalled++
	return d.ackErr
}

func (d *fakeTransferDialog) ReferOptions(ctx context.Context, referTo sip.Uri, opts diago.ReferClientOptions) error {
	d.referCalled++
	cloned := referTo
	d.lastReferTo = &cloned
	for _, statusCode := range d.notifyCodes {
		if opts.OnNotify != nil {
			opts.OnNotify(statusCode)
		}
	}
	return d.referErr
}

func (d *fakeHangupDialog) Id() string { return "fake-hangup-dialog" }

func (d *fakeHangupDialog) Context() context.Context { return context.Background() }

func (d *fakeHangupDialog) Hangup(ctx context.Context) error {
	d.hangupCalled++
	return d.hangupErr
}

func (d *fakeHangupDialog) Media() *diago.DialogMedia { return nil }

func (d *fakeHangupDialog) DialogSIP() *sipgo.Dialog { return d.dialogSIP }

func (d *fakeHangupDialog) Do(ctx context.Context, req *sip.Request) (*sip.Response, error) {
	return nil, nil
}

func (d *fakeHangupDialog) Close() error { return nil }

func (d *cleanupAwareDialog) Id() string { return "cleanup-aware-dialog" }

func (d *cleanupAwareDialog) Context() context.Context { return context.Background() }

func (d *cleanupAwareDialog) Hangup(ctx context.Context) error {
	d.hangupCalled++
	if d.onHangup != nil {
		d.onHangup()
	}
	return nil
}

func (d *cleanupAwareDialog) Media() *diago.DialogMedia { return nil }

func (d *cleanupAwareDialog) DialogSIP() *sipgo.Dialog { return d.dialogSIP }

func (d *cleanupAwareDialog) Do(ctx context.Context, req *sip.Request) (*sip.Response, error) {
	return nil, nil
}

func (d *cleanupAwareDialog) Close() error {
	d.closeCalled++
	if d.onClose != nil {
		d.onClose()
	}
	return nil
}

func (f *fakeInboundAnswerExecutor) answerWithRemoteOffer(opts diago.AnswerOptions) (*diago.DialogMedia, error) {
	f.answerWithRemoteOfferCalled++
	f.lastAnswerOptions = opts
	return nil, f.answerWithRemoteOfferErr
}

func (f *fakeInboundAnswerExecutor) answerWithoutRemoteOffer(opts diago.AnswerOptions) (*diago.DialogMedia, error) {
	f.answerWithoutRemoteOfferCalled++
	f.lastAnswerOptions = opts
	return nil, f.answerWithoutRemoteOfferErr
}

func newFakeTransferDialogWithCallID(callID string) *fakeTransferDialog {
	callIDHeader := sip.CallIDHeader(callID)
	from := &sip.FromHeader{
		Address: sip.Uri{User: "100", Host: "127.0.0.1"},
		Params:  sip.NewParams(),
	}
	from.Params.Add("tag", "from-tag")
	to := &sip.ToHeader{
		Address: sip.Uri{User: "200", Host: "127.0.0.1"},
		Params:  sip.NewParams(),
	}
	to.Params.Add("tag", "to-tag")
	dialog := &fakeTransferDialog{
		dialogSIP: &sipgo.Dialog{
			InviteRequest:  sip.NewRequest(sip.INVITE, sip.Uri{User: "200", Host: "127.0.0.1"}),
			InviteResponse: sip.NewResponse(200, "OK"),
		},
		remoteContact: &sip.ContactHeader{
			Address: sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1", Port: 5060},
		},
	}
	dialog.dialogSIP.InviteRequest.AppendHeader(&callIDHeader)
	dialog.dialogSIP.InviteRequest.AppendHeader(from)
	dialog.dialogSIP.InviteResponse.AppendHeader(to)
	return dialog
}

func newFakeHangupDialogWithCallID(callID string) *fakeHangupDialog {
	callIDHeader := sip.CallIDHeader(callID)
	dialog := &fakeHangupDialog{
		dialogSIP: &sipgo.Dialog{
			InviteRequest:  sip.NewRequest(sip.INVITE, sip.Uri{User: "200", Host: "127.0.0.1"}),
			InviteResponse: sip.NewResponse(200, "OK"),
		},
	}
	dialog.dialogSIP.InviteRequest.AppendHeader(&callIDHeader)
	return dialog
}

func newCleanupAwareDialogWithCallID(callID string) *cleanupAwareDialog {
	callIDHeader := sip.CallIDHeader(callID)
	dialog := &cleanupAwareDialog{
		dialogSIP: &sipgo.Dialog{
			InviteRequest:  sip.NewRequest(sip.INVITE, sip.Uri{User: "200", Host: "127.0.0.1"}),
			InviteResponse: sip.NewResponse(200, "OK"),
		},
	}
	dialog.dialogSIP.InviteRequest.AppendHeader(&callIDHeader)
	return dialog
}

func TestSessionStore_HangupAllDoesNotBlockCleanupLookups(t *testing.T) {
	store := NewSessionStore()
	dialog := newCleanupAwareDialogWithCallID("sip-call-cleanup-hangup")
	blocked := make(chan struct{}, 1)

	dialog.onHangup = func() {
		lookupDone := make(chan struct{})
		go func() {
			_, _ = store.GetSIPCallID("inst-1", "primary")
			close(lookupDone)
		}()

		select {
		case <-lookupDone:
		case <-time.After(50 * time.Millisecond):
			blocked <- struct{}{}
		}
	}

	store.StoreDialog("inst-1", "primary", dialog)
	store.HangupAll(context.Background())

	select {
	case <-blocked:
		t.Fatal("HangupAll held the session store lock while calling dialog.Hangup")
	default:
	}

	if dialog.hangupCalled != 1 {
		t.Fatalf("expected HangupAll to invoke dialog.Hangup once, got %d", dialog.hangupCalled)
	}
}

func TestSessionStore_CloseAllDoesNotBlockCleanupLookups(t *testing.T) {
	store := NewSessionStore()
	dialog := newCleanupAwareDialogWithCallID("sip-call-cleanup-close")
	blocked := make(chan struct{}, 1)

	dialog.onClose = func() {
		lookupDone := make(chan struct{})
		go func() {
			_, _ = store.GetSIPCallID("inst-1", "primary")
			close(lookupDone)
		}()

		select {
		case <-lookupDone:
		case <-time.After(50 * time.Millisecond):
			blocked <- struct{}{}
		}
	}

	store.StoreDialog("inst-1", "primary", dialog)
	store.CloseAll()

	select {
	case <-blocked:
		t.Fatal("CloseAll held the session store lock while calling dialog.Close")
	default:
	}

	if dialog.closeCalled != 1 {
		t.Fatalf("expected CloseAll to invoke dialog.Close once, got %d", dialog.closeCalled)
	}
}

func TestExecuteAnswerUsesAnswerOptionsWhenInviteHasSDP(t *testing.T) {
	fake := &fakeInboundAnswerExecutor{}
	opts := diago.AnswerOptions{
		OnMediaUpdate: func(d *diago.DialogMedia) {},
	}

	if _, err := executeInboundAnswer(fake, true, opts); err != nil {
		t.Fatalf("executeInboundAnswer returned error: %v", err)
	}
	if fake.answerWithRemoteOfferCalled != 1 {
		t.Fatalf("expected AnswerOptions path once, got %d", fake.answerWithRemoteOfferCalled)
	}
	if fake.answerWithoutRemoteOfferCalled != 0 {
		t.Fatalf("expected no late-answer path, got %d", fake.answerWithoutRemoteOfferCalled)
	}
	if reflect.ValueOf(fake.lastAnswerOptions.OnMediaUpdate).Pointer() != reflect.ValueOf(opts.OnMediaUpdate).Pointer() {
		t.Fatal("expected AnswerOptions callback to be forwarded")
	}
}

func TestExecuteAnswerUsesAnswerLateWhenInviteHasNoSDP(t *testing.T) {
	fake := &fakeInboundAnswerExecutor{}
	opts := diago.AnswerOptions{
		OnRefer: func(referDialog *diago.DialogClientSession) error { return nil },
	}

	if _, err := executeInboundAnswer(fake, false, opts); err != nil {
		t.Fatalf("executeInboundAnswer returned error: %v", err)
	}
	if fake.answerWithRemoteOfferCalled != 0 {
		t.Fatalf("expected no AnswerOptions path, got %d", fake.answerWithRemoteOfferCalled)
	}
	if fake.answerWithoutRemoteOfferCalled != 1 {
		t.Fatalf("expected late-answer path once, got %d", fake.answerWithoutRemoteOfferCalled)
	}
	if reflect.ValueOf(fake.lastAnswerOptions.OnRefer).Pointer() != reflect.ValueOf(opts.OnRefer).Pointer() {
		t.Fatal("expected AnswerLate callback payload to be forwarded")
	}
}

func readUnsafeFuncField(field reflect.Value) reflect.Value {
	return reflect.NewAt(field.Type(), unsafe.Pointer(field.UnsafeAddr())).Elem()
}

func setUnsafeField(field reflect.Value, value any) {
	reflect.NewAt(field.Type(), unsafe.Pointer(field.UnsafeAddr())).Elem().Set(reflect.ValueOf(value))
}

func cancelDialogContextForTest(t *testing.T, dialog *diago.DialogServerSession) {
	t.Helper()

	if dialog == nil || dialog.DialogServerSession == nil {
		t.Fatal("dialog is nil")
	}

	sessionValue := reflect.ValueOf(dialog.DialogServerSession).Elem()
	dialogField := sessionValue.FieldByName("Dialog")
	cancelField := dialogField.FieldByName("cancel")
	cancelFn, ok := readUnsafeFuncField(cancelField).Interface().(context.CancelCauseFunc)
	if !ok || cancelFn == nil {
		t.Fatal("dialog cancel function is not available")
	}
	cancelFn(nil)
}

func TestRequiredCancelRejectsGenericDialogTermination(t *testing.T) {
	ex, _ := newTestExecutor(t)
	dialog, _ := newTestInboundServerDialog(t, "1000", "4001", "primary-no-cancel", nil)
	ex.sessions.StoreDialog("primary", defaultCallID, dialog)
	cancelDialogContextForTest(t, dialog)
	node := &GraphNode{Data: map[string]any{"requireCancel": true}}
	if err := ex.executeDisconnected(t.Context(), "primary", node, time.Second); err == nil || !strings.Contains(err.Error(), "without SIP CANCEL") {
		t.Fatalf("expected generic termination to fail the CANCEL check, got %v", err)
	}
}

func newTestInboundServerDialog(t *testing.T, fromUser, toUser, callID string, body []byte) (*diago.DialogServerSession, *siptest.ServerTxRecorder) {
	t.Helper()

	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatalf("NewUA failed: %v", err)
	}
	t.Cleanup(func() { _ = ua.Close() })

	cli, err := sipgo.NewClient(ua)
	if err != nil {
		t.Fatalf("NewClient failed: %v", err)
	}

	dialogSrv := sipgo.NewDialogServerCache(cli, sip.ContactHeader{
		Address: sip.Uri{User: toUser, Host: "127.0.0.1", Port: 5099},
	})

	invite := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: toUser, Host: "127.0.0.1", Port: 5099})
	invite.SetTransport("udp")
	invite.SetSource("127.0.0.1:5060")

	via := &sip.ViaHeader{
		ProtocolName:    "SIP",
		ProtocolVersion: "2.0",
		Transport:       "UDP",
		Host:            "127.0.0.1",
		Port:            5060,
		Params:          sip.NewParams(),
	}
	via.Params.Add("branch", sip.GenerateBranch())
	invite.AppendHeader(via)

	from := &sip.FromHeader{
		Address: sip.Uri{Scheme: "sip", User: fromUser, Host: "127.0.0.1", Port: 5060},
		Params:  sip.NewParams(),
	}
	from.Params.Add("tag", "from-tag")
	invite.AppendHeader(from)
	invite.AppendHeader(&sip.ToHeader{
		Address: sip.Uri{Scheme: "sip", User: toUser, Host: "127.0.0.1", Port: 5099},
		Params:  sip.NewParams(),
	})
	callIDHeader := sip.CallIDHeader(callID)
	invite.AppendHeader(&callIDHeader)
	invite.AppendHeader(&sip.CSeqHeader{SeqNo: 1, MethodName: sip.INVITE})
	invite.AppendHeader(&sip.ContactHeader{
		Address: sip.Uri{Scheme: "sip", User: fromUser, Host: "127.0.0.1", Port: 5060},
	})
	if body != nil {
		invite.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	}
	invite.SetBody(body)

	tx := siptest.NewServerTxRecorder(invite)
	serverDialog, err := dialogSrv.ReadInvite(invite, tx)
	if err != nil {
		t.Fatalf("ReadInvite failed: %v", err)
	}

	return &diago.DialogServerSession{
		DialogServerSession: serverDialog,
	}, tx
}

func TestExecuteAnswerUsesLateAnswerForOfferlessInvite(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	ex.im.instances["inst-1"] = &ManagedInstance{Config: SipInstanceConfig{NATSymmetricRTP: true}}

	ua, err := sipgo.NewUA()
	if err != nil {
		t.Fatalf("NewUA failed: %v", err)
	}
	defer ua.Close()

	cli, err := sipgo.NewClient(ua)
	if err != nil {
		t.Fatalf("NewClient failed: %v", err)
	}

	dialogSrv := sipgo.NewDialogServerCache(cli, sip.ContactHeader{
		Address: sip.Uri{User: "100", Host: "127.0.0.1", Port: 5099},
	})

	invite := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: "100", Host: "127.0.0.1", Port: 5099})
	invite.SetTransport("udp")
	invite.SetSource("127.0.0.1:5060")

	via := &sip.ViaHeader{
		ProtocolName:    "SIP",
		ProtocolVersion: "2.0",
		Transport:       "UDP",
		Host:            "127.0.0.1",
		Port:            5060,
		Params:          sip.NewParams(),
	}
	via.Params.Add("branch", sip.GenerateBranch())
	invite.AppendHeader(via)

	from := &sip.FromHeader{
		Address: sip.Uri{Scheme: "sip", User: "caller", Host: "127.0.0.1", Port: 5060},
		Params:  sip.NewParams(),
	}
	from.Params.Add("tag", "from-tag")
	invite.AppendHeader(from)
	invite.AppendHeader(&sip.ToHeader{
		Address: sip.Uri{Scheme: "sip", User: "100", Host: "127.0.0.1", Port: 5099},
		Params:  sip.NewParams(),
	})
	callID := sip.CallIDHeader("offerless-answer-call")
	invite.AppendHeader(&callID)
	invite.AppendHeader(&sip.CSeqHeader{SeqNo: 1, MethodName: sip.INVITE})
	invite.AppendHeader(&sip.ContactHeader{
		Address: sip.Uri{Scheme: "sip", User: "caller", Host: "127.0.0.1", Port: 5060},
	})
	invite.SetBody(nil)

	tx := siptest.NewServerTxRecorder(invite)
	serverDialog, err := dialogSrv.ReadInvite(invite, tx)
	if err != nil {
		t.Fatalf("ReadInvite failed: %v", err)
	}

	dialog := &diago.DialogServerSession{
		DialogServerSession: serverDialog,
	}
	dialogValue := reflect.ValueOf(dialog).Elem()
	setUnsafeField(dialogValue.FieldByName("mediaConf"), diago.MediaConfig{
		Codecs: stringToCodecs([]string{"PCMU", "PCMA"}),
	})

	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)
	t.Cleanup(func() { _ = dialog.Close() })

	ackDone := make(chan struct{})
	go func() {
		defer close(ackDone)
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			responses := tx.Result()
			if len(responses) == 0 || responses[len(responses)-1].StatusCode != sip.StatusOK {
				time.Sleep(10 * time.Millisecond)
				continue
			}

			ack := sip.NewRequest(sip.ACK, invite.Recipient)
			ack.AppendHeader(&sip.CSeqHeader{SeqNo: invite.CSeq().SeqNo, MethodName: sip.ACK})
			ack.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
			ack.SetBody([]byte("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 49000 RTP/AVP 0 110\r\na=rtpmap:110 telephone-event/8000\r\n"))
			if err := dialog.ReadAck(ack, tx); err != nil {
				t.Error(err)
			}
			return
		}
	}()

	node := &GraphNode{
		ID:         "cmd-answer",
		Type:       "command",
		InstanceID: "inst-1",
		Command:    "Answer",
		SIPHeaders: wireStageHeaders("late", "offer"),
	}
	if err := ex.executeAnswer(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeAnswer failed: %v", err)
	}
	<-ackDone
	m := ex.sessions.dialogMedia("inst-1", defaultCallID)
	if m == nil || m.MediaSession().Raddr.Port != 49000 {
		t.Fatal("late answer did not install the peer's RTP target")
	}
	alternate := newNATLoopbackSocket(t)
	if err := writeNATWireRTP(alternate, &m.MediaSession().Laddr, 3); err != nil {
		t.Fatal(err)
	}
	if err := m.MediaSession().StopRTP(1, time.Second); err != nil {
		t.Fatal(err)
	}
	var audio [16]byte
	for i := range 3 {
		n, err := m.RTPPacketReader.Read(audio[:])
		if err != nil || (i < 2 && n != 0) || (i == 2 && (n != 1 || audio[0] != 0x01)) {
			t.Fatalf("guarded offerless call media packet %d: got %x, err %v", i+1, audio[:n], err)
		}
	}
	assertNATWireRTPTarget(t, m, alternate)

	responses := tx.Result()
	if len(responses) == 0 {
		t.Fatal("expected 200 OK response from answer")
	}
	response := responses[len(responses)-1]
	if response.StatusCode != sip.StatusOK {
		t.Fatalf("expected 200 OK, got %d", response.StatusCode)
	}
	assertWireStages(t, response.String(), "late", "offer")
	contentType := response.ContentType()
	if contentType == nil || contentType.Value() != "application/sdp" {
		t.Fatalf("expected application/sdp response, got %v", contentType)
	}
	if len(response.Body()) == 0 {
		t.Fatal("expected SDP body in 200 OK")
	}

	actionLogs := emitter.GetEventsByName(EventActionLog)
	var sawAnswerIncoming bool
	var sawAnswerSucceeded bool
	for _, e := range actionLogs {
		if e.Data["nodeId"] != "cmd-answer" {
			continue
		}
		message, _ := e.Data["message"].(string)
		if message == "Answer incoming call" {
			sawAnswerIncoming = true
		}
		if message == "Answer succeeded" {
			sipMsg, _ := e.Data["sipMessage"].(map[string]interface{})
			if sipMsg["messageType"] != "response" ||
				sipMsg["method"] != "INVITE" ||
				sipMsg["responseCode"] != sip.StatusOK ||
				sipMsg["reasonPhrase"] != "OK" ||
				sipMsg["callId"] != "offerless-answer-call" ||
				sipMsg["from"] != "caller" ||
				sipMsg["to"] != "100" {
				t.Fatalf("unexpected Answer SIP response payload: %#v", sipMsg)
			}
			sawAnswerSucceeded = true
		}
	}

	if !sawAnswerIncoming {
		t.Fatal("missing Answer incoming call action log")
	}
	if !sawAnswerSucceeded {
		t.Fatal("missing Answer succeeded action log")
	}
	audioLogs := negotiatedAudioLogs(t, emitter)
	if len(audioLogs) != 1 {
		t.Fatalf("want one negotiated codec after ACK with SDP, got %v", audioLogs)
	}
	checkNegotiatedAudio(t, audioLogs[0], "offerless-answer-call", "PCMU", 0, 0)
}

func TestExecuteReject_SendsFailureResponseAndDeletesDialog(t *testing.T) {
	ex, emitter := newTestExecutor(t)

	dialog, tx := newTestInboundServerDialog(t, "4604", "4603", "reject-failure", nil)
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)
	ackDone := make(chan struct{})
	go func() {
		defer close(ackDone)
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			responses := tx.Result()
			if len(responses) == 0 || responses[len(responses)-1].StatusCode != sip.StatusBusyHere {
				time.Sleep(10 * time.Millisecond)
				continue
			}

			ack := sip.NewRequest(sip.ACK, dialog.InviteRequest.Recipient)
			ack.AppendHeader(&sip.CSeqHeader{SeqNo: dialog.InviteRequest.CSeq().SeqNo, MethodName: sip.ACK})
			if err := tx.Receive(ack); err != nil {
				t.Error(err)
			}
			return
		}
	}()

	node := &GraphNode{
		ID:           "cmd-reject",
		Type:         "command",
		Command:      string(SIPCommandReject),
		ResponseCode: sip.StatusBusyHere,
	}

	if err := ex.executeReject(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeReject failed: %v", err)
	}
	<-ackDone

	responses := tx.Result()
	if len(responses) == 0 {
		t.Fatal("expected SIP response to be recorded")
	}
	response := responses[len(responses)-1]
	if response.StatusCode != sip.StatusBusyHere {
		t.Fatalf("expected 486 Busy Here, got %d", response.StatusCode)
	}
	if response.Reason != "Busy Here" {
		t.Fatalf("expected Busy Here reason, got %q", response.Reason)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", defaultCallID); exists {
		t.Fatal("expected failure response to delete the stored dialog")
	}

	actionLogs := emitter.GetEventsByName(EventActionLog)
	foundSuccess := false
	for _, event := range actionLogs {
		if event.Data["nodeId"] != "cmd-reject" {
			continue
		}
		if event.Data["message"] != "Reject succeeded (486 Busy Here)" {
			continue
		}
		sipMsg, _ := event.Data["sipMessage"].(map[string]interface{})
		if sipMsg["method"] != "INVITE" || sipMsg["responseCode"] != sip.StatusBusyHere {
			t.Fatalf("unexpected sipMessage payload: %#v", sipMsg)
		}
		foundSuccess = true
	}
	if !foundSuccess {
		t.Fatal("missing Reject success action log")
	}
}

func TestExecuteRinging_Sends180AndKeepsDialog(t *testing.T) {
	ex, emitter := newTestExecutor(t)

	dialog, tx := newTestInboundServerDialog(t, "4604", "4603", "ringing-180", nil)
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)

	node := &GraphNode{
		ID:      "cmd-ringing",
		Type:    "command",
		Command: string(SIPCommandRinging),
	}

	if err := ex.executeRinging(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeRinging failed: %v", err)
	}

	responses := tx.Result()
	if len(responses) == 0 {
		t.Fatal("expected SIP response to be recorded")
	}
	response := responses[len(responses)-1]
	if response.StatusCode != sip.StatusRinging {
		t.Fatalf("expected 180 Ringing, got %d", response.StatusCode)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", defaultCallID); !exists {
		t.Fatal("expected ringing to keep the stored dialog")
	}

	foundSuccess := false
	for _, event := range emitter.GetEventsByName(EventActionLog) {
		if event.Data["nodeId"] != "cmd-ringing" || event.Data["message"] != "Ringing succeeded (180 Ringing)" {
			continue
		}
		sipMsg, _ := event.Data["sipMessage"].(map[string]interface{})
		if sipMsg["messageType"] != "response" ||
			sipMsg["method"] != "INVITE" ||
			sipMsg["responseCode"] != sip.StatusRinging ||
			sipMsg["reasonPhrase"] != "Ringing" ||
			sipMsg["from"] != "4604" ||
			sipMsg["to"] != "4603" {
			t.Fatalf("unexpected sipMessage payload: %#v", sipMsg)
		}
		if sipMsg["callId"] != "ringing-180" {
			t.Fatalf("expected SIP message callId ringing-180, got %#v", sipMsg["callId"])
		}
		foundSuccess = true
	}
	if !foundSuccess {
		t.Fatal("missing Ringing success action log")
	}
}

func TestExecuteRinging_Sends183WithSDPWhenFileSelected(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	ex.im.instances["inst-1"] = &ManagedInstance{
		Config: SipInstanceConfig{
			ID:     "inst-1",
			DN:     "4603",
			Codecs: []string{"PCMU", "PCMA"},
		},
	}

	remoteSDP := []byte("v=0\r\n" +
		"o=- 0 0 IN IP4 127.0.0.1\r\n" +
		"s=-\r\n" +
		"c=IN IP4 127.0.0.1\r\n" +
		"t=0 0\r\n" +
		"m=audio 4000 RTP/AVP 0 8 101\r\n" +
		"a=rtpmap:0 PCMU/8000\r\n" +
		"a=rtpmap:8 PCMA/8000\r\n" +
		"a=rtpmap:101 telephone-event/8000\r\n" +
		"a=fmtp:101 0-16\r\n" +
		"a=sendrecv\r\n")

	dialog, tx := newTestInboundServerDialog(t, "4604", "4603", "ringing-183", remoteSDP)
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)

	node := &GraphNode{
		ID:       "cmd-ringing-early",
		Type:     "command",
		Command:  string(SIPCommandRinging),
		FilePath: testDiagoAudioFixture(t),
	}

	if err := ex.executeRinging(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeRinging with file failed: %v", err)
	}

	responses := tx.Result()
	if len(responses) == 0 {
		t.Fatal("expected SIP response to be recorded")
	}
	response := responses[len(responses)-1]
	if response.StatusCode != sip.StatusSessionInProgress {
		t.Fatalf("expected 183 Session Progress, got %d", response.StatusCode)
	}
	contentType := response.ContentType()
	if contentType == nil || contentType.Value() != "application/sdp" {
		t.Fatalf("expected application/sdp response, got %v", contentType)
	}
	if len(response.Body()) == 0 {
		t.Fatal("expected SDP body in 183 response")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", defaultCallID); !exists {
		t.Fatal("expected early media ringing to keep the stored dialog")
	}

	foundSuccess := false
	for _, event := range emitter.GetEventsByName(EventActionLog) {
		if event.Data["nodeId"] != "cmd-ringing-early" {
			continue
		}
		message, _ := event.Data["message"].(string)
		if !strings.Contains(message, "Ringing succeeded (183 Session Progress + SDP") {
			continue
		}
		sipMsg, _ := event.Data["sipMessage"].(map[string]interface{})
		if sipMsg["method"] != "INVITE" || sipMsg["responseCode"] != sip.StatusSessionInProgress {
			t.Fatalf("unexpected sipMessage payload: %#v", sipMsg)
		}
		foundSuccess = true
	}
	if !foundSuccess {
		t.Fatal("missing early media Ringing success action log")
	}
}

func TestExecuteRingingEarlyMediaWritesRTPPackets(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.im.instances["inst-1"] = &ManagedInstance{
		Config: SipInstanceConfig{
			ID:     "inst-1",
			DN:     "4603",
			Codecs: []string{"PCMU", "PCMA"},
		},
	}

	rtpConn, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("ListenPacket failed: %v", err)
	}
	defer rtpConn.Close()

	rtpPort := rtpConn.LocalAddr().(*net.UDPAddr).Port
	remoteSDP := []byte("v=0\r\n" +
		"o=- 0 0 IN IP4 127.0.0.1\r\n" +
		"s=-\r\n" +
		"c=IN IP4 127.0.0.1\r\n" +
		"t=0 0\r\n" +
		"m=audio " + strconv.Itoa(rtpPort) + " RTP/AVP 0 8 101\r\n" +
		"a=rtpmap:0 PCMU/8000\r\n" +
		"a=rtpmap:8 PCMA/8000\r\n" +
		"a=rtpmap:101 telephone-event/8000\r\n" +
		"a=fmtp:101 0-16\r\n" +
		"a=sendrecv\r\n")

	dialog, _ := newTestInboundServerDialog(t, "4604", "4603", "ringing-rtp", remoteSDP)
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)

	packetCh := make(chan []byte, 1)
	readErrCh := make(chan error, 1)
	go func() {
		buf := make([]byte, 1500)
		if err := rtpConn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
			readErrCh <- err
			return
		}
		n, _, err := rtpConn.ReadFrom(buf)
		if err != nil {
			readErrCh <- err
			return
		}
		packetCh <- append([]byte(nil), buf[:n]...)
	}()

	node := &GraphNode{
		ID:       "cmd-ringing-rtp",
		Type:     "command",
		Command:  string(SIPCommandRinging),
		FilePath: testDiagoAudioFixture(t),
	}

	if err := ex.executeRinging(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeRinging with file failed: %v", err)
	}

	select {
	case packet := <-packetCh:
		if len(packet) <= 12 {
			t.Fatalf("expected RTP packet with payload, got %d bytes", len(packet))
		}
		if version := packet[0] >> 6; version != 2 {
			t.Fatalf("expected RTP version 2, got %d", version)
		}
	case err := <-readErrCh:
		t.Fatalf("expected to receive RTP packet: %v", err)
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for RTP packet")
	}
}

func TestExecuteReject_Rejects2xxResponseCode(t *testing.T) {
	ex, _ := newTestExecutor(t)

	dialog, _ := newTestInboundServerDialog(t, "4604", "4603", "reject-invalid-2xx", nil)
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)

	node := &GraphNode{
		ID:           "cmd-reject",
		Type:         "command",
		Command:      string(SIPCommandReject),
		ResponseCode: sip.StatusOK,
	}

	err := ex.executeReject(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected 2xx response code to fail")
	}
	if !strings.Contains(err.Error(), "use Answer") {
		t.Fatalf("expected redirect to Answer, got %v", err)
	}
}

func TestExecuteReject_RejectsNonFailureResponseCode(t *testing.T) {
	ex, _ := newTestExecutor(t)

	dialog, _ := newTestInboundServerDialog(t, "4604", "4603", "reject-invalid-180", nil)
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)

	node := &GraphNode{
		ID:           "cmd-reject",
		Type:         "command",
		Command:      string(SIPCommandReject),
		ResponseCode: sip.StatusRinging,
	}

	err := ex.executeReject(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected provisional response code to fail")
	}
	if !strings.Contains(err.Error(), "failure responseCode (400-699)") {
		t.Fatalf("expected failure-range error, got %v", err)
	}
}

func TestExecuteReject_RequiresIncomingServerDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)

	dialog := newFakeTransferDialogWithCallID("sip-call-client")
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)

	node := &GraphNode{
		ID:           "cmd-reject",
		Type:         "command",
		Command:      string(SIPCommandReject),
		ResponseCode: sip.StatusBusyHere,
	}

	err := ex.executeReject(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected non-server dialog to fail")
	}
	if !strings.Contains(err.Error(), "Reject requires an incoming dialog") {
		t.Fatalf("expected incoming-dialog error, got %v", err)
	}
}

func TestExecutePlayAudio_NoFilePath(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:       "test-node",
		Type:     "command",
		Command:  "PlayAudio",
		FilePath: "",
	}
	err := ex.executePlayAudio(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for empty filePath")
	}
	if !strings.Contains(err.Error(), "requires filePath") {
		t.Errorf("expected 'requires filePath' error, got: %v", err)
	}
}

func TestExecutePlayAudio_FileNotFound(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:       "test-node",
		Type:     "command",
		Command:  "PlayAudio",
		FilePath: "/nonexistent/path/audio.wav",
	}
	err := ex.executePlayAudio(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for non-existent file")
	}
	if !strings.Contains(err.Error(), "audio file not found") {
		t.Errorf("expected 'audio file not found' error, got: %v", err)
	}
}

func TestExecutePlayAudio_NoDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	// 실제 파일 생성 (빈 파일이지만 존재함)
	tmpFile := filepath.Join(t.TempDir(), "test.wav")
	if err := os.WriteFile(tmpFile, []byte("fake wav content"), 0644); err != nil {
		t.Fatalf("failed to create test audio file: %v", err)
	}

	node := &GraphNode{
		ID:       "test-node",
		Type:     "command",
		Command:  "PlayAudio",
		FilePath: tmpFile,
	}
	err := ex.executePlayAudio(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing dialog")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' error, got: %v", err)
	}
}

func TestPlaybackMimeType(t *testing.T) {
	tests := []struct {
		name     string
		filePath string
		want     string
	}{
		{name: "wav", filePath: "/tmp/audio.wav", want: "audio/wav"},
		{name: "raw pcm", filePath: "/tmp/audio.pcm", want: "audio/pcm"},
		{name: "uppercase raw pcm", filePath: "/tmp/audio.PCM", want: "audio/pcm"},
		{name: "mp3", filePath: "/tmp/audio.mp3", want: "audio/mpeg"},
		{name: "uppercase mp3", filePath: "/tmp/audio.MP3", want: "audio/mpeg"},
		{name: "extensionless wav", filePath: "/tmp/audio", want: "audio/wav"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := playbackMimeType(tt.filePath); got != tt.want {
				t.Fatalf("playbackMimeType(%q) = %q, want %q", tt.filePath, got, tt.want)
			}
		})
	}
}

func TestExecuteSendDTMF_NoDigits(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:      "test-node",
		Type:    "command",
		Command: "SendDTMF",
		Digits:  "",
	}
	err := ex.executeSendDTMF(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for empty digits")
	}
	if !strings.Contains(err.Error(), "requires digits") {
		t.Errorf("expected 'requires digits' error, got: %v", err)
	}
}

func TestExecuteSendDTMF_NoDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:      "test-node",
		Type:    "command",
		Command: "SendDTMF",
		Digits:  "123",
	}
	err := ex.executeSendDTMF(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing dialog")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' error, got: %v", err)
	}
}

func TestExecuteDTMFReceived_NoDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "test-node",
		Type:          "event",
		Event:         string(eventhandler.SIPEventDTMFReceived),
		ExpectedDigit: "1",
		Timeout:       1 * time.Second,
	}
	err := ex.executeDTMFReceived(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing dialog")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' error, got: %v", err)
	}
}

// TestSessionStore_SIPEventBus는 SIP 이벤트 버스의 발행/구독을 테스트한다
func TestSessionStore_SIPEventBus(t *testing.T) {
	store := NewSessionStore()
	handler := eventhandler.NewHandler(4)
	handler.SetTimer(1 * time.Second)
	receivedCh := make(chan eventhandler.Event, 1)
	handler.SetHandler(eventhandler.SIPEventHeld, func(ctx context.Context, event eventhandler.Event, done eventhandler.DoneFn) error {
		receivedCh <- event
		done()
		return nil
	})
	defer handler.Close()

	if err := store.SubscribeSIPEventHandlerBySIPCallID("sip-call-1", handler); err != nil {
		t.Fatalf("SubscribeSIPEventHandlerBySIPCallID failed: %v", err)
	}

	// goroutine으로 50ms 후 이벤트 발행
	go func() {
		time.Sleep(50 * time.Millisecond)
		store.emitSIPEventBySIPCallID("sip-call-1", "inst1", eventhandler.SIPEventHeld, "primary", 0)
	}()

	if err := handler.Poll(context.Background()); err != nil {
		t.Fatalf("handler poll failed: %v", err)
	}

	select {
	case event := <-receivedCh:
		if event.LogicalCallID != "primary" {
			t.Fatalf("expected logical callID primary, got %s", event.LogicalCallID)
		}
		if event.SIPCallID != "sip-call-1" {
			t.Fatalf("expected sipCallID sip-call-1, got %s", event.SIPCallID)
		}
	default:
		t.Fatal("expected Held event to be captured")
	}

	store.UnsubscribeSIPEventHandler("sip-call-1", handler)
}

// TestSessionStore_SIPEventBus_MultipleSubscribers는 다중 구독자를 테스트한다
func TestSessionStore_SIPEventBus_MultipleSubscribers(t *testing.T) {
	store := NewSessionStore()
	handler1 := eventhandler.NewHandler(4)
	handler2 := eventhandler.NewHandler(4)
	defer handler1.Close()
	defer handler2.Close()

	ch1 := make(chan eventhandler.Event, 1)
	ch2 := make(chan eventhandler.Event, 1)
	handler1.SetTimer(1 * time.Second)
	handler2.SetTimer(1 * time.Second)
	handler1.SetHandler(eventhandler.SIPEventRetrieved, func(ctx context.Context, event eventhandler.Event, done eventhandler.DoneFn) error {
		ch1 <- event
		done()
		return nil
	})
	handler2.SetHandler(eventhandler.SIPEventRetrieved, func(ctx context.Context, event eventhandler.Event, done eventhandler.DoneFn) error {
		ch2 <- event
		done()
		return nil
	})

	if err := store.SubscribeSIPEventHandlerBySIPCallID("sip-call-consult", handler1); err != nil {
		t.Fatalf("subscribe handler1 failed: %v", err)
	}
	if err := store.SubscribeSIPEventHandlerBySIPCallID("sip-call-consult", handler2); err != nil {
		t.Fatalf("subscribe handler2 failed: %v", err)
	}

	// 한 번 emit → 두 채널 모두 수신
	store.emitSIPEventBySIPCallID("sip-call-consult", "inst1", eventhandler.SIPEventRetrieved, "consult", 0)

	for i, handler := range []*eventhandler.Handler{handler1, handler2} {
		if err := handler.Poll(context.Background()); err != nil {
			t.Fatalf("poll failed for handler %d: %v", i+1, err)
		}
	}

	for i, ch := range []chan eventhandler.Event{ch1, ch2} {
		select {
		case event := <-ch:
			if event.LogicalCallID != "consult" {
				t.Fatalf("expected consult callID on channel %d, got %s", i+1, event.LogicalCallID)
			}
		case <-time.After(1 * time.Second):
			t.Fatalf("timeout waiting for Retrieved event on channel %d", i+1)
		}
	}
}

// TestSessionStore_SIPEventBus_NoSubscribers는 구독자 없을 때 패닉이 없음을 테스트한다
func TestSessionStore_SIPEventBus_NoSubscribers(t *testing.T) {
	store := NewSessionStore()

	// 구독 없이 emitSIPEvent 호출 → 패닉 없이 완료
	store.emitSIPEventBySIPCallID("sip-call-1", "inst1", eventhandler.SIPEventHeld, "primary", 0)
	store.emitSIPEvent("inst-nonexistent", string(eventhandler.SIPEventTransferred), "")
}

// TestWithSIPMessage_Note는 note 파라미터가 포함된 경우를 테스트한다
func TestWithSIPMessage_Note(t *testing.T) {
	opt := WithSIPMessage("sent", "INVITE", 200, "", "", "", "sendonly")
	payload := &ActionLogEvent{}
	opt(payload)
	data := payload.Map()

	sipMsg, ok := data["sipMessage"].(map[string]interface{})
	if !ok {
		t.Fatal("sipMessage not found in data")
	}

	note, ok := sipMsg["note"].(string)
	if !ok {
		t.Fatal("note not found in sipMessage")
	}
	if note != "sendonly" {
		t.Errorf("expected note 'sendonly', got '%s'", note)
	}
}

// TestWithSIPMessage_NoNote는 note 없이 기존 호환성을 테스트한다
func TestWithSIPMessage_NoNote(t *testing.T) {
	// 기존 6개 인자로 호출 (note 없음)
	opt := WithSIPMessage("sent", "INVITE", 200, "", "", "")
	payload := &ActionLogEvent{}
	opt(payload)
	data := payload.Map()

	sipMsg, ok := data["sipMessage"].(map[string]interface{})
	if !ok {
		t.Fatal("sipMessage not found in data")
	}

	if _, exists := sipMsg["note"]; exists {
		t.Error("note should not be present when not provided")
	}
}

// TestWithSIPMessage_EmptyNote는 빈 note가 포함되지 않음을 테스트한다
func TestWithSIPMessage_EmptyNote(t *testing.T) {
	// 빈 문자열 note → 포함되지 않아야 함
	opt := WithSIPMessage("sent", "INVITE", 200, "", "", "", "")
	payload := &ActionLogEvent{}
	opt(payload)
	data := payload.Map()

	sipMsg, ok := data["sipMessage"].(map[string]interface{})
	if !ok {
		t.Fatal("sipMessage not found in data")
	}

	if _, exists := sipMsg["note"]; exists {
		t.Error("note should not be present when empty string provided")
	}
}

func TestWithSIPTraceMessage_Request(t *testing.T) {
	req := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: "4603", Host: "pbx.example.com"})
	callID := sip.CallIDHeader("sip-call-1")
	req.AppendHeader(&callID)
	req.AppendHeader(&sip.FromHeader{
		Address: sip.Uri{Scheme: "sip", User: "4604", Host: "pbx.example.com"},
		Params:  sip.NewParams(),
	})
	req.AppendHeader(&sip.ToHeader{
		Address: sip.Uri{Scheme: "sip", User: "4603", Host: "pbx.example.com"},
	})

	payload := &ActionLogEvent{}
	raw := "INVITE sip:4603@pbx.example.com SIP/2.0\r\nCall-ID: sip-call-1\r\n\r\n"
	WithSIPTraceMessage("sent", req, raw)(payload)
	data := payload.Map()

	sipMsg, ok := data["sipMessage"].(map[string]interface{})
	if !ok {
		t.Fatal("sipMessage not found in data")
	}

	if sipMsg["messageType"] != "request" {
		t.Fatalf("expected request message type, got %#v", sipMsg["messageType"])
	}
	if sipMsg["method"] != "INVITE" {
		t.Fatalf("expected INVITE method, got %#v", sipMsg["method"])
	}
	if sipMsg["callId"] != "sip-call-1" {
		t.Fatalf("expected sip-call-1 callId, got %#v", sipMsg["callId"])
	}
	if sipMsg["from"] != "4604" {
		t.Fatalf("expected from user 4604, got %#v", sipMsg["from"])
	}
	if sipMsg["to"] != "4603" {
		t.Fatalf("expected to user 4603, got %#v", sipMsg["to"])
	}
	if sipMsg["raw"] != raw {
		t.Fatalf("expected raw SIP message to be preserved, got %#v", sipMsg["raw"])
	}
}

func TestWithSIPTraceMessage_Response(t *testing.T) {
	req := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: "4603", Host: "pbx.example.com"})
	callID := sip.CallIDHeader("sip-call-2")
	req.AppendHeader(&callID)
	req.AppendHeader(&sip.FromHeader{
		Address: sip.Uri{Scheme: "sip", User: "4604", Host: "pbx.example.com"},
		Params:  sip.NewParams(),
	})
	req.AppendHeader(&sip.ToHeader{
		Address: sip.Uri{Scheme: "sip", User: "4603", Host: "pbx.example.com"},
	})
	req.AppendHeader(&sip.CSeqHeader{SeqNo: 1, MethodName: sip.INVITE})

	res := sip.NewResponseFromRequest(req, sip.StatusTrying, "Trying", nil)

	payload := &ActionLogEvent{}
	raw := "SIP/2.0 100 Trying\r\nCall-ID: sip-call-2\r\n\r\n"
	WithSIPTraceMessage("received", res, raw)(payload)
	data := payload.Map()

	sipMsg, ok := data["sipMessage"].(map[string]interface{})
	if !ok {
		t.Fatal("sipMessage not found in data")
	}

	if sipMsg["messageType"] != "response" {
		t.Fatalf("expected response message type, got %#v", sipMsg["messageType"])
	}
	if sipMsg["method"] != "INVITE" {
		t.Fatalf("expected INVITE response method, got %#v", sipMsg["method"])
	}
	if sipMsg["responseCode"] != sip.StatusTrying {
		t.Fatalf("expected 100 response code, got %#v", sipMsg["responseCode"])
	}
	if sipMsg["reasonPhrase"] != "Trying" {
		t.Fatalf("expected Trying reason phrase, got %#v", sipMsg["reasonPhrase"])
	}
	if sipMsg["callId"] != "sip-call-2" {
		t.Fatalf("expected sip-call-2 callId, got %#v", sipMsg["callId"])
	}
	if sipMsg["raw"] != raw {
		t.Fatalf("expected raw SIP response to be preserved, got %#v", sipMsg["raw"])
	}
}

func TestWithCallID(t *testing.T) {
	opt := WithCallID("primary")
	payload := &ActionLogEvent{}
	opt(payload)
	data := payload.Map()

	callID, ok := data["callId"].(string)
	if !ok {
		t.Fatal("callId not found in data")
	}
	if callID != "primary" {
		t.Fatalf("expected callId primary, got %q", callID)
	}
}

// TestExecuteHold_NoDialog는 dialog가 없을 때 executeHold가 에러를 반환하는지 테스트한다
func TestExecuteHold_NoDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:      "test-node",
		Type:    "command",
		Command: "Hold",
	}
	err := ex.executeHold(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing dialog")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' error, got: %v", err)
	}
}

// TestExecuteRetrieve_NoDialog는 dialog가 없을 때 executeRetrieve가 에러를 반환하는지 테스트한다
func TestExecuteRetrieve_NoDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:      "test-node",
		Type:    "command",
		Command: "Retrieve",
	}
	err := ex.executeRetrieve(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing dialog")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' error, got: %v", err)
	}
}

// TestExecuteCommand_HoldSwitch는 executeCommand switch가 Hold를 executeHold로 라우팅하는지 테스트한다
func TestExecuteCommand_HoldSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:         "test-node",
		Type:       "command",
		Command:    "Hold",
		InstanceID: "inst-1",
	}
	err := ex.executeCommand(context.Background(), "inst-1", node)
	// dialog 없으므로 에러는 예상되지만, Hold 핸들러까지 도달 확인
	if err == nil {
		t.Fatal("expected error (no active dialog)")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' (Hold handler reached), got: %v", err)
	}
}

// TestExecuteCommand_RetrieveSwitch는 executeCommand switch가 Retrieve를 executeRetrieve로 라우팅하는지 테스트한다
func TestExecuteCommand_RetrieveSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:         "test-node",
		Type:       "command",
		Command:    "Retrieve",
		InstanceID: "inst-1",
	}
	err := ex.executeCommand(context.Background(), "inst-1", node)
	// dialog 없으므로 에러는 예상되지만, Retrieve 핸들러까지 도달 확인
	if err == nil {
		t.Fatal("expected error (no active dialog)")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' (Retrieve handler reached), got: %v", err)
	}
}

// TestExecuteEvent_HeldSwitch는 executeEvent switch가 Held를 executeWaitSIPEvent로 라우팅하는지 테스트한다
func TestExecuteEvent_HeldSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-held"))
	node := &GraphNode{
		ID:         "test-node",
		Type:       "event",
		Event:      string(eventhandler.SIPEventHeld),
		InstanceID: "inst-1",
		CallID:     "primary",
		Timeout:    100 * time.Millisecond,
	}
	err := ex.executeEvent(context.Background(), "inst-1", node)
	// 이벤트 발행 없으므로 타임아웃 에러 예상
	if err == nil {
		t.Fatal("expected timeout error")
	}
	if !strings.Contains(err.Error(), "Held event timeout") {
		t.Errorf("expected 'Held event timeout' error, got: %v", err)
	}
}

// TestExecuteEvent_RetrievedSwitch는 executeEvent switch가 Retrieved를 executeWaitSIPEvent로 라우팅하는지 테스트한다
func TestExecuteEvent_RetrievedSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "consult", newFakeTransferDialogWithCallID("sip-call-retrieved"))
	node := &GraphNode{
		ID:         "test-node",
		Type:       "event",
		Event:      string(eventhandler.SIPEventRetrieved),
		InstanceID: "inst-1",
		CallID:     "consult",
		Timeout:    100 * time.Millisecond,
	}
	err := ex.executeEvent(context.Background(), "inst-1", node)
	// 이벤트 발행 없으므로 타임아웃 에러 예상
	if err == nil {
		t.Fatal("expected timeout error")
	}
	if !strings.Contains(err.Error(), "Retrieved event timeout") {
		t.Errorf("expected 'Retrieved event timeout' error, got: %v", err)
	}
}

func TestExecuteEvent_ConnectedSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-connected"))
	node := &GraphNode{
		ID:         "test-node",
		Type:       "event",
		Event:      string(eventhandler.SIPEventConnected),
		InstanceID: "inst-1",
		CallID:     "primary",
		Timeout:    100 * time.Millisecond,
	}
	err := ex.executeEvent(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected timeout error")
	}
	if !strings.Contains(err.Error(), "Connected event timeout") {
		t.Errorf("expected 'Connected event timeout' error, got: %v", err)
	}
}

// TestExecuteWaitSIPEvent_Success는 이벤트가 제때 발행될 때 executeWaitSIPEvent가 성공하는지 테스트한다
func TestExecuteWaitSIPEvent_Success(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-held"))

	// goroutine으로 50ms 후 Held 이벤트 발행
	go func() {
		time.Sleep(50 * time.Millisecond)
		ex.sessions.emitSIPEvent("inst-1", string(eventhandler.SIPEventHeld), "primary")
	}()

	node := &GraphNode{
		ID:      "test-node",
		Type:    "event",
		Event:   string(eventhandler.SIPEventHeld),
		CallID:  "primary",
		Timeout: 2 * time.Second,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	err := ex.executeWaitSIPEvent(ctx, "inst-1", node, eventhandler.SIPEventHeld, 2*time.Second)
	if err != nil {
		t.Errorf("expected no error, got: %v", err)
	}
}

func TestExecuteWaitSIPEvent_IgnoresOtherDialogEvent(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-primary"))
	ex.sessions.StoreDialog("inst-1", "consult", newFakeTransferDialogWithCallID("sip-call-consult"))

	node := &GraphNode{
		ID:      "test-node",
		Type:    "event",
		Event:   string(eventhandler.SIPEventHeld),
		CallID:  "primary",
		Timeout: 500 * time.Millisecond,
	}

	resultCh := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
		defer cancel()
		resultCh <- ex.executeWaitSIPEvent(ctx, "inst-1", node, eventhandler.SIPEventHeld, 500*time.Millisecond)
	}()

	time.Sleep(30 * time.Millisecond)
	ex.sessions.emitSIPEvent("inst-1", string(eventhandler.SIPEventHeld), "consult")

	select {
	case err := <-resultCh:
		t.Fatalf("waiter should ignore consult event, got early result: %v", err)
	case <-time.After(60 * time.Millisecond):
		// expected: still waiting
	}

	ex.sessions.emitSIPEvent("inst-1", string(eventhandler.SIPEventHeld), "primary")

	select {
	case err := <-resultCh:
		if err != nil {
			t.Fatalf("expected no error after primary event, got %v", err)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("timeout waiting for primary Held event result")
	}
}

// TestExecuteWaitSIPEvent_Timeout은 이벤트가 발행되지 않을 때 타임아웃 에러가 반환되는지 테스트한다
func TestExecuteWaitSIPEvent_Timeout(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-held"))

	node := &GraphNode{
		ID:      "test-node",
		Type:    "event",
		Event:   string(eventhandler.SIPEventHeld),
		CallID:  "primary",
		Timeout: 100 * time.Millisecond,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()

	err := ex.executeWaitSIPEvent(ctx, "inst-1", node, eventhandler.SIPEventHeld, 100*time.Millisecond)
	if err == nil {
		t.Fatal("expected timeout error")
	}
	if !strings.Contains(err.Error(), "timeout") {
		t.Errorf("expected 'timeout' error, got: %v", err)
	}
}

func TestExecuteConnected_UsesConfirmedDialogState(t *testing.T) {
	ex, _ := newTestExecutor(t)
	dialog := newFakeTransferDialogWithCallID("sip-call-connected")
	dialog.dialogSIP.InitWithState(sip.DialogStateConfirmed)
	ex.sessions.StoreDialog("inst-1", "primary", dialog)

	node := &GraphNode{
		ID:      "test-node",
		Type:    "event",
		Event:   string(eventhandler.SIPEventConnected),
		CallID:  "primary",
		Timeout: 100 * time.Millisecond,
	}

	err := ex.executeConnected(context.Background(), "inst-1", node, 100*time.Millisecond)
	if err != nil {
		t.Fatalf("expected confirmed dialog to satisfy Connected, got %v", err)
	}
}

func TestExecuteConnected_WaitsForEventWhenDialogNotConfirmed(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-connected"))

	go func() {
		time.Sleep(50 * time.Millisecond)
		ex.sessions.emitSIPEvent("inst-1", string(eventhandler.SIPEventConnected), "primary")
	}()

	node := &GraphNode{
		ID:      "test-node",
		Type:    "event",
		Event:   string(eventhandler.SIPEventConnected),
		CallID:  "primary",
		Timeout: 2 * time.Second,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	err := ex.executeConnected(ctx, "inst-1", node, 2*time.Second)
	if err != nil {
		t.Fatalf("expected Connected wait to succeed, got %v", err)
	}
}

func TestExecuteDisconnected_WaitsForSIPEvent(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-disconnected"))

	go func() {
		time.Sleep(50 * time.Millisecond)
		ex.sessions.emitSIPEvent("inst-1", string(eventhandler.SIPEventDisconnected), "primary")
	}()

	node := &GraphNode{
		ID:      "disconnect-node",
		Type:    "event",
		Event:   string(eventhandler.SIPEventDisconnected),
		CallID:  "primary",
		Timeout: 2 * time.Second,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	err := ex.executeDisconnected(ctx, "inst-1", node, 2*time.Second)
	if err != nil {
		t.Fatalf("expected Disconnected wait to succeed, got %v", err)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); exists {
		t.Fatal("expected disconnected dialog to be removed from session store")
	}
}

func TestExecuteDisconnected_UsesDialogContextDone(t *testing.T) {
	ex, _ := newTestExecutor(t)
	dialogCtx, cancelDialog := context.WithCancel(context.Background())
	dialog := newFakeTransferDialogWithCallID("sip-call-disconnected")
	dialog.ctx = dialogCtx
	ex.sessions.StoreDialog("inst-1", "primary", dialog)

	go func() {
		time.Sleep(50 * time.Millisecond)
		cancelDialog()
	}()

	node := &GraphNode{
		ID:      "disconnect-node",
		Type:    "event",
		Event:   string(eventhandler.SIPEventDisconnected),
		CallID:  "primary",
		Timeout: 2 * time.Second,
	}

	err := ex.executeDisconnected(context.Background(), "inst-1", node, 2*time.Second)
	if err != nil {
		t.Fatalf("expected dialog context completion to satisfy Disconnected, got %v", err)
	}
}

func TestExecuteDisconnected_WaitsForPeerBYEAfterClientContextEnds(t *testing.T) {
	ex, _ := newTestExecutor(t)
	inst := &ManagedInstance{}
	ex.im.instances["inst-1"] = inst
	dialog := newFakeTransferDialogWithCallID("peer-bye")
	dialogCtx, cancelDialog := context.WithCancel(context.Background())
	dialog.ctx = dialogCtx
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)
	pending := &peerBYEResult{done: make(chan struct{})}
	inst.peerBYEs.Store(dialog.DialogSIP(), pending)
	cancelDialog()

	node := &GraphNode{}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if err := ex.executeDisconnected(ctx, "inst-1", node, time.Second); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("completed while the peer BYE reply was pending: %v", err)
	}
	pending.err = errors.New("send BYE response failed")
	close(pending.done)
	if err := ex.executeDisconnected(t.Context(), "inst-1", node, time.Second); !errors.Is(err, pending.err) {
		t.Fatalf("did not propagate the peer BYE response error: %v", err)
	}
}

type recordedDisconnects struct {
	events []eventhandler.Event
}

func (*recordedDisconnects) ID() string { return "recorded-disconnects" }
func (*recordedDisconnects) Close()     {}
func (r *recordedDisconnects) OnEvent(event eventhandler.Event) {
	r.events = append(r.events, event)
}

func TestEmitTracedSIPMessage_DisconnectRequiresSentBYESuccess(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.engine.executor = ex
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-bye"))
	events := &recordedDisconnects{}
	if err := ex.sessions.SubscribeSIPEventHandlerBySIPCallID("sip-call-bye", events); err != nil {
		t.Fatal(err)
	}
	defer ex.sessions.UnsubscribeSIPEventHandler("sip-call-bye", events)

	req := sip.NewRequest(sip.BYE, sip.Uri{User: "100", Host: "127.0.0.1"})
	callID := sip.CallIDHeader("sip-call-bye")
	req.AppendHeader(&callID)
	req.AppendHeader(&sip.CSeqHeader{SeqNo: 2, MethodName: sip.BYE})
	ok := sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil)
	rejected := sip.NewResponseFromRequest(req, sip.StatusCallTransactionDoesNotExists, "Rejected", nil)

	ex.engine.emitTracedSIPMessage(time.Now(), "inst-1", "received", req, sipTraceWire{})
	ex.engine.emitTracedSIPMessage(time.Now(), "inst-1", "sent", req, sipTraceWire{})
	ex.engine.emitTracedSIPMessage(time.Now(), "inst-1", "sent", rejected, sipTraceWire{})
	ex.engine.emitTracedSIPMessage(time.Now(), "inst-1", "received", ok, sipTraceWire{})
	if len(events.events) != 0 {
		t.Fatalf("released the dialog before sending the BYE response: %+v", events.events)
	}
	ex.engine.emitTracedSIPMessage(time.Now(), "inst-1", "sent", ok, sipTraceWire{})
	if len(events.events) != 1 || events.events[0].LogicalCallID != "primary" {
		t.Fatalf("expected one disconnect for primary: %+v", events.events)
	}
}

// TestExecuteBlindTransfer_EmptyNumber는 number가 비어 있을 때 에러를 반환하는지 테스트한다
func TestExecuteBlindTransfer_EmptyNumber(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:      "test-node",
		Type:    "command",
		Command: "BlindTransfer",
	}
	err := ex.executeBlindTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for empty number")
	}
	if !strings.Contains(err.Error(), "number is required") {
		t.Errorf("expected 'number is required' error, got: %v", err)
	}
}

// TestExecuteBlindTransfer_LegacyTargetHostRequired는 legacy fallback에서 targetHost 누락을 검증한다
func TestExecuteBlindTransfer_LegacyTargetHostRequired(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:         "test-node",
		Type:       "command",
		Command:    "BlindTransfer",
		TargetUser: "carol",
		TargetHost: "",
	}
	err := ex.executeBlindTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for empty targetHost")
	}
	if !strings.Contains(err.Error(), "legacy targetHost is required") {
		t.Errorf("expected 'legacy targetHost is required' error, got: %v", err)
	}
}

// TestExecuteBlindTransfer_NoDialog는 dialog가 없을 때 executeBlindTransfer가 에러를 반환하는지 테스트한다
func TestExecuteBlindTransfer_NoDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.im.instances["inst-1"] = &ManagedInstance{
		Config: SipInstanceConfig{
			ID:      "inst-1",
			DN:      "100",
			PBXHost: "pbx.example.com",
		},
	}
	node := &GraphNode{
		ID:      "test-node",
		Type:    "command",
		Command: "BlindTransfer",
		Number:  "4300",
	}
	err := ex.executeBlindTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing dialog")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' error, got: %v", err)
	}
}

func TestBuildMuteTransferReferTo(t *testing.T) {
	callID := sip.CallIDHeader("consult-call-id")
	from := &sip.FromHeader{
		Address: sip.Uri{User: "100", Host: "127.0.0.1"},
		Params:  sip.NewParams(),
	}
	from.Params.Add("tag", "from-tag-123")

	to := &sip.ToHeader{
		Address: sip.Uri{User: "300", Host: "127.0.0.1"},
		Params:  sip.NewParams(),
	}
	to.Params.Add("tag", "to-tag-456")

	dialog := &fakeTransferDialog{
		dialogSIP: &sipgo.Dialog{
			InviteRequest:  sip.NewRequest(sip.INVITE, sip.Uri{User: "300", Host: "127.0.0.1"}),
			InviteResponse: sip.NewResponse(200, "OK"),
		},
		remoteContact: &sip.ContactHeader{
			Address: sip.Uri{Scheme: "sip", User: "300", Host: "127.0.0.1", Port: 5060},
		},
	}
	dialog.dialogSIP.InviteRequest.AppendHeader(&callID)
	dialog.dialogSIP.InviteRequest.AppendHeader(from)
	dialog.dialogSIP.InviteResponse.AppendHeader(to)

	referTo, referToStr, err := buildMuteTransferReferTo(dialog)
	if err != nil {
		t.Fatalf("buildMuteTransferReferTo failed: %v", err)
	}

	if referTo.User != "300" || referTo.Host != "127.0.0.1" || referTo.Port != 5060 {
		t.Fatalf("unexpected refer-to target: %+v", referTo)
	}

	replaces, ok := referTo.Headers.Get("Replaces")
	if !ok {
		t.Fatal("expected Replaces header param in refer-to URI")
	}
	expectedEscaped := "consult-call-id%3Bto-tag%3Dto-tag-456%3Bfrom-tag%3Dfrom-tag-123"
	if replaces != expectedEscaped {
		t.Fatalf("expected encoded Replaces %q, got %q", expectedEscaped, replaces)
	}
	if !strings.Contains(referToStr, "?Replaces="+expectedEscaped) {
		t.Fatalf("expected refer-to string to contain encoded Replaces, got %s", referToStr)
	}
}

func TestHandleAnswerRefer_SuccessStoresDialogAndEmitsLog(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	node := &GraphNode{ID: "answer-node", Type: "command", Command: "Answer"}

	referDialog := &fakeTransferDialog{
		dialogSIP: &sipgo.Dialog{
			InviteRequest: sip.NewRequest(sip.INVITE, sip.Uri{
				Scheme:  "sip",
				User:    "300",
				Host:    "127.0.0.1",
				Headers: sip.NewParams(),
			}),
			InviteResponse: sip.NewResponse(200, "OK"),
		},
		remoteContact: &sip.ContactHeader{
			Address: sip.Uri{Scheme: "sip", User: "300", Host: "127.0.0.1", Port: 5060},
		},
	}
	referDialog.dialogSIP.InviteRequest.AppendHeader(sip.NewHeader("Replaces", "consult-call-id;to-tag=to-tag-456;from-tag=from-tag-123"))
	callIDHeader := sip.CallIDHeader("sip-call-referred")
	referDialog.dialogSIP.InviteRequest.AppendHeader(&callIDHeader)

	if err := ex.handleAnswerRefer(nil, "inst-1", "primary", node, referDialog); err != nil {
		t.Fatalf("handleAnswerRefer failed: %v", err)
	}

	if referDialog.inviteCalled != 1 {
		t.Fatalf("expected Invite to be called once, got %d", referDialog.inviteCalled)
	}
	if referDialog.ackCalled != 1 {
		t.Fatalf("expected Ack to be called once, got %d", referDialog.ackCalled)
	}

	stored, exists := ex.sessions.GetDialog("inst-1", "primary")
	if !exists || stored != referDialog {
		t.Fatal("expected referred dialog to replace the original session")
	}

	logs := emitter.GetEventsByName(EventActionLog)
	if len(logs) < 2 {
		t.Fatalf("expected refer flow logs to be emitted, got %d", len(logs))
	}
	if !strings.Contains(logs[0].Data["message"].(string), "REFER received") {
		t.Fatalf("expected first action log to mention received REFER, got %+v", logs[0].Data)
	}
	if !strings.Contains(logs[len(logs)-1].Data["message"].(string), "session replaced") {
		t.Fatalf("expected final action log to mention session replacement, got %+v", logs[len(logs)-1].Data)
	}
}

func TestHandleAnswerRefer_WithReplacesEmitsReplacesAwareLogs(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	node := &GraphNode{ID: "answer-node", Type: "command", Command: "Answer"}
	referDialog := newFakeTransferDialogWithCallID("sip-call-referred")
	referDialog.dialogSIP.InviteRequest.AppendHeader(sip.NewHeader("Replaces", "consult-call-id;to-tag=to-tag;from-tag=from-tag"))

	if err := ex.handleAnswerRefer(nil, "inst-1", "primary", node, referDialog); err != nil {
		t.Fatalf("handleAnswerRefer failed: %v", err)
	}

	logs := emitter.GetEventsByName(EventActionLog)
	if len(logs) < 2 {
		t.Fatalf("expected refer flow logs to be emitted, got %d", len(logs))
	}
	if !strings.Contains(logs[0].Data["message"].(string), "with Replaces") {
		t.Fatalf("expected first refer log to mention Replaces, got %+v", logs[0].Data)
	}
	if !strings.Contains(logs[len(logs)-1].Data["message"].(string), "Replaces dialog") {
		t.Fatalf("expected final refer log to mention Replaces dialog, got %+v", logs[len(logs)-1].Data)
	}
}

func TestHandleAnswerRefer_InviteFailure(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{ID: "answer-node", Type: "command", Command: "Answer"}
	referDialog := newFakeTransferDialogWithCallID("sip-call-referred")
	referDialog.inviteErr = errors.New("invite failed")

	err := ex.handleAnswerRefer(nil, "inst-1", "primary", node, referDialog)
	if err == nil {
		t.Fatal("expected invite failure")
	}
	if !strings.Contains(err.Error(), "referDialog Invite failed") {
		t.Fatalf("expected wrapped invite failure, got %v", err)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); exists {
		t.Fatal("expected dialog not to be stored on invite failure")
	}
}

func TestHandleAnswerRefer_AckFailure(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{ID: "answer-node", Type: "command", Command: "Answer"}
	referDialog := newFakeTransferDialogWithCallID("sip-call-referred")
	referDialog.ackErr = errors.New("ack failed")

	err := ex.handleAnswerRefer(nil, "inst-1", "primary", node, referDialog)
	if err == nil {
		t.Fatal("expected ack failure")
	}
	if !strings.Contains(err.Error(), "referDialog Ack failed") {
		t.Fatalf("expected wrapped ack failure, got %v", err)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); exists {
		t.Fatal("expected dialog not to be stored on ack failure")
	}
}

func TestExecuteMuteTransfer_EmptyConsultCallID(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "test-node",
		Type:          "command",
		Command:       "MuteTransfer",
		PrimaryCallID: "primary",
	}

	err := ex.executeMuteTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for empty consultCallId")
	}
	if !strings.Contains(err.Error(), "consultCallId is required") {
		t.Fatalf("expected consultCallId error, got %v", err)
	}
}

func TestExecuteMuteTransfer_NoPrimaryDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "test-node",
		Type:          "command",
		Command:       "MuteTransfer",
		PrimaryCallID: "primary",
		ConsultCallID: "consult",
	}

	err := ex.executeMuteTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing primary dialog")
	}
	if !strings.Contains(err.Error(), "no primary dialog") {
		t.Fatalf("expected primary dialog error, got %v", err)
	}
}

func TestExecuteMuteTransfer_NoConsultDialog(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "test-node",
		Type:          "command",
		Command:       "MuteTransfer",
		PrimaryCallID: "primary",
		ConsultCallID: "consult",
	}

	primary := &fakeTransferDialog{
		dialogSIP:     newFakeTransferDialogWithCallID("sip-primary").dialogSIP,
		remoteContact: &sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1"}},
	}
	ex.sessions.StoreDialog("inst-1", "primary", primary)

	err := ex.executeMuteTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error for missing consult dialog")
	}
	if !strings.Contains(err.Error(), "no consult dialog") {
		t.Fatalf("expected consult dialog error, got %v", err)
	}
}

func TestExecuteMuteTransfer_Success(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "mute-node",
		Type:          "command",
		Command:       "MuteTransfer",
		PrimaryCallID: "primary",
		ConsultCallID: "consult",
		Timeout:       500 * time.Millisecond,
	}

	primary := newFakeTransferDialogWithCallID("sip-call-primary")
	primary.notifyCodes = []int{180, 200}
	consult := newFakeTransferDialogWithCallID("sip-call-consult")
	ex.sessions.StoreDialog("inst-1", "primary", primary)
	ex.sessions.StoreDialog("inst-1", "consult", consult)

	if err := ex.executeMuteTransfer(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeMuteTransfer failed: %v", err)
	}

	if primary.referCalled != 1 {
		t.Fatalf("expected ReferOptions to be called once, got %d", primary.referCalled)
	}
	if primary.lastReferTo == nil {
		t.Fatal("expected Refer-To URI to be captured")
	}
	replaces, ok := primary.lastReferTo.Headers.Get("Replaces")
	if !ok || replaces == "" {
		t.Fatalf("expected Replaces header on Refer-To URI, got %+v", primary.lastReferTo)
	}
	if primary.hangupCalled != 1 || consult.hangupCalled != 1 {
		t.Fatalf("expected both dialogs to be cleaned up, got primary=%d consult=%d", primary.hangupCalled, consult.hangupCalled)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); exists {
		t.Fatal("expected primary dialog removed after successful transfer")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "consult"); exists {
		t.Fatal("expected consult dialog removed after successful transfer")
	}
}

func TestExecuteMuteTransfer_FinalNotifyTimeout(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "mute-node",
		Type:          "command",
		Command:       "MuteTransfer",
		PrimaryCallID: "primary",
		ConsultCallID: "consult",
		Timeout:       50 * time.Millisecond,
	}

	primary := newFakeTransferDialogWithCallID("sip-call-primary")
	consult := newFakeTransferDialogWithCallID("sip-call-consult")
	ex.sessions.StoreDialog("inst-1", "primary", primary)
	ex.sessions.StoreDialog("inst-1", "consult", consult)

	err := ex.executeMuteTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected final NOTIFY timeout")
	}
	if !strings.Contains(err.Error(), "final NOTIFY timeout") {
		t.Fatalf("expected final NOTIFY timeout error, got %v", err)
	}
	if primary.hangupCalled != 0 || consult.hangupCalled != 0 {
		t.Fatal("expected dialogs not to be cleaned up on timeout")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); !exists {
		t.Fatal("expected primary dialog to remain after timeout")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "consult"); !exists {
		t.Fatal("expected consult dialog to remain after timeout")
	}
}

func TestExecuteMuteTransfer_FinalNotifyFailure(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "mute-node",
		Type:          "command",
		Command:       "MuteTransfer",
		PrimaryCallID: "primary",
		ConsultCallID: "consult",
		Timeout:       500 * time.Millisecond,
	}

	primary := newFakeTransferDialogWithCallID("sip-call-primary")
	primary.notifyCodes = []int{180, 486}
	consult := newFakeTransferDialogWithCallID("sip-call-consult")
	ex.sessions.StoreDialog("inst-1", "primary", primary)
	ex.sessions.StoreDialog("inst-1", "consult", consult)

	err := ex.executeMuteTransfer(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected final NOTIFY failure")
	}
	if !strings.Contains(err.Error(), "final NOTIFY failed") {
		t.Fatalf("expected final NOTIFY failure, got %v", err)
	}
	if primary.hangupCalled != 0 || consult.hangupCalled != 0 {
		t.Fatalf("expected dialogs untouched on failed final NOTIFY, got primary=%d consult=%d", primary.hangupCalled, consult.hangupCalled)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); !exists {
		t.Fatal("expected primary dialog to remain after failed final NOTIFY")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "consult"); !exists {
		t.Fatal("expected consult dialog to remain after failed final NOTIFY")
	}
}

func TestHandleMuteTransferNotifyFinal_SuccessCleansUpDialogs(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	node := &GraphNode{ID: "mute-node", Type: "command", Command: "MuteTransfer"}

	primary := newFakeHangupDialogWithCallID("sip-call-primary")
	consult := newFakeHangupDialogWithCallID("sip-call-consult")
	ex.sessions.StoreDialog("inst-1", "primary", primary)
	ex.sessions.StoreDialog("inst-1", "consult", consult)

	transfer := &muteTransferContext{
		primaryCallID: "primary",
		consultCallID: "consult",
		primaryDialog: primary,
		consultDialog: consult,
	}

	if err := ex.handleMuteTransferNotifyFinal(context.Background(), "inst-1", node, transfer, 200); err != nil {
		t.Fatalf("handleMuteTransferNotifyFinal failed: %v", err)
	}

	if primary.hangupCalled != 1 {
		t.Fatalf("expected primary dialog hangup once, got %d", primary.hangupCalled)
	}
	if consult.hangupCalled != 1 {
		t.Fatalf("expected consult dialog hangup once, got %d", consult.hangupCalled)
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); exists {
		t.Fatal("expected primary dialog to be removed from session store")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "consult"); exists {
		t.Fatal("expected consult dialog to be removed from session store")
	}

	logs := emitter.GetEventsByName(EventActionLog)
	if len(logs) == 0 || !strings.Contains(logs[0].Data["message"].(string), "MuteTransfer succeeded") {
		t.Fatalf("expected success log after final notify, got %+v", logs)
	}
}

func TestHandleMuteTransferNotifyFinal_FailureDoesNotCleanupDialogs(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{ID: "mute-node", Type: "command", Command: "MuteTransfer"}

	primary := newFakeHangupDialogWithCallID("sip-call-primary")
	consult := newFakeHangupDialogWithCallID("sip-call-consult")
	ex.sessions.StoreDialog("inst-1", "primary", primary)
	ex.sessions.StoreDialog("inst-1", "consult", consult)

	transfer := &muteTransferContext{
		primaryCallID: "primary",
		consultCallID: "consult",
		primaryDialog: primary,
		consultDialog: consult,
	}

	err := ex.handleMuteTransferNotifyFinal(context.Background(), "inst-1", node, transfer, 486)
	if err == nil {
		t.Fatal("expected final NOTIFY failure")
	}
	if !strings.Contains(err.Error(), "final NOTIFY failed") {
		t.Fatalf("expected final notify failure, got %v", err)
	}
	if primary.hangupCalled != 0 || consult.hangupCalled != 0 {
		t.Fatal("expected dialogs not to be hung up on failed final NOTIFY")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); !exists {
		t.Fatal("expected primary dialog to remain in session store on failure")
	}
	if _, exists := ex.sessions.GetDialog("inst-1", "consult"); !exists {
		t.Fatal("expected consult dialog to remain in session store on failure")
	}
}

func TestCreateNotifyHandler_ProgressThenFinal(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	node := &GraphNode{ID: "mute-node", Type: "command", Command: "MuteTransfer"}

	primary := newFakeHangupDialogWithCallID("sip-call-primary")
	consult := newFakeHangupDialogWithCallID("sip-call-consult")
	ex.sessions.StoreDialog("inst-1", "primary", primary)
	ex.sessions.StoreDialog("inst-1", "consult", consult)

	transfer := &muteTransferContext{
		primaryCallID: "primary",
		primarySIPID:  "sip-call-primary",
		consultCallID: "consult",
		primaryDialog: primary,
		consultDialog: consult,
	}

	handler := ex.createNotifyHandler(context.Background(), "inst-1", node, transfer, 500*time.Millisecond)
	defer handler.Close()

	if err := ex.sessions.SubscribeSIPEventHandlerBySIPCallID("sip-call-primary", handler); err != nil {
		t.Fatalf("subscribe notify handler failed: %v", err)
	}
	defer ex.sessions.UnsubscribeSIPEventHandler("sip-call-primary", handler)

	go func() {
		time.Sleep(50 * time.Millisecond)
		ex.sessions.emitSIPEventBySIPCallID("sip-call-primary", "inst-1", eventhandler.SIPEventNotify, "primary", 180)
		time.Sleep(50 * time.Millisecond)
		ex.sessions.emitSIPEventBySIPCallID("sip-call-primary", "inst-1", eventhandler.SIPEventNotify, "primary", 200)
	}()

	if err := handler.Poll(context.Background()); err != nil {
		t.Fatalf("expected notify handler to complete, got %v", err)
	}

	if primary.hangupCalled != 1 || consult.hangupCalled != 1 {
		t.Fatalf("expected both dialogs to be cleaned up after final NOTIFY, got primary=%d consult=%d", primary.hangupCalled, consult.hangupCalled)
	}

	logs := emitter.GetEventsByName(EventActionLog)
	progressSeen := false
	for _, event := range logs {
		if strings.Contains(event.Data["message"].(string), "NOTIFY progress 180") {
			progressSeen = true
			break
		}
	}
	if !progressSeen {
		t.Fatalf("expected progress NOTIFY log, got %+v", logs)
	}
}

func TestCreateNotifyHandler_TimesOutWithoutFinalNotify(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{ID: "mute-node", Type: "command", Command: "MuteTransfer"}

	transfer := &muteTransferContext{
		primaryCallID: "primary",
		consultCallID: "consult",
		primaryDialog: newFakeHangupDialogWithCallID("sip-call-primary"),
		consultDialog: newFakeHangupDialogWithCallID("sip-call-consult"),
	}

	handler := ex.createNotifyHandler(context.Background(), "inst-1", node, transfer, 50*time.Millisecond)
	defer handler.Close()

	err := handler.Poll(context.Background())
	if !errors.Is(err, eventhandler.ErrTimeout) {
		t.Fatalf("expected notify handler timeout, got %v", err)
	}
}

func TestExecuteRelease_UsesCallID(t *testing.T) {
	ex, _ := newTestExecutor(t)

	primary := newFakeHangupDialogWithCallID("sip-call-primary")
	consult := newFakeHangupDialogWithCallID("sip-call-consult")
	ex.sessions.StoreDialog("inst-1", "primary", primary)
	ex.sessions.StoreDialog("inst-1", "consult", consult)

	node := &GraphNode{
		ID:      "release-node",
		Type:    "command",
		Command: string(SIPCommandRelease),
		CallID:  "primary",
	}

	if err := ex.executeRelease(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeRelease failed: %v", err)
	}

	if primary.hangupCalled != 1 {
		t.Fatalf("expected primary dialog hangup once, got %d", primary.hangupCalled)
	}
	if consult.hangupCalled != 0 {
		t.Fatalf("expected consult dialog untouched, got %d", consult.hangupCalled)
	}
}

func TestExecuteRelease_ReturnsHangupError(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	dialog := newFakeHangupDialogWithCallID("sip-call-primary")
	dialog.hangupErr = context.DeadlineExceeded
	ex.sessions.StoreDialog("inst-1", "primary", dialog)

	node := &GraphNode{
		ID:      "release-node",
		Type:    "command",
		Command: string(SIPCommandRelease),
		CallID:  "primary",
	}

	err := ex.executeRelease(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected release to fail when Hangup fails")
	}
	if !strings.Contains(err.Error(), "Release failed") {
		t.Fatalf("expected Release failed error, got %v", err)
	}

	for _, event := range emitter.GetEventsByName(EventActionLog) {
		if event.Data["nodeId"] == "release-node" && event.Data["message"] == "Release succeeded" {
			t.Fatal("Release succeeded must not be logged after Hangup failure")
		}
	}
}

func TestExecuteRelease_LogsInviteResponseForPendingInboundDialog(t *testing.T) {
	ex, emitter := newTestExecutor(t)

	dialog, tx := newTestInboundServerDialog(t, "4604", "4603", "release-pending-inbound", nil)
	ex.sessions.StoreDialog("inst-1", defaultCallID, dialog)
	ackDone := make(chan struct{})
	go func() {
		defer close(ackDone)
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			responses := tx.Result()
			if len(responses) == 0 || responses[len(responses)-1].StatusCode != sip.StatusTemporarilyUnavailable {
				time.Sleep(10 * time.Millisecond)
				continue
			}

			ack := sip.NewRequest(sip.ACK, dialog.InviteRequest.Recipient)
			ack.AppendHeader(&sip.CSeqHeader{SeqNo: dialog.InviteRequest.CSeq().SeqNo, MethodName: sip.ACK})
			if err := tx.Receive(ack); err != nil {
				t.Error(err)
			}
			return
		}
	}()

	withHeaders := &GraphNode{Command: string(SIPCommandRelease), SIPHeaders: wireStageHeaders("bye")}
	if err := ex.executeRelease(t.Context(), "inst-1", withHeaders); err == nil || !strings.Contains(err.Error(), "BYE") {
		t.Fatalf("expected pending Release to reject BYE headers, got %v", err)
	}
	for _, response := range tx.Result() {
		if !response.IsProvisional() {
			t.Fatal("invalid Release sent a final INVITE response")
		}
	}

	node := &GraphNode{
		ID:      "release-node",
		Type:    "command",
		Command: string(SIPCommandRelease),
	}

	if err := ex.executeRelease(context.Background(), "inst-1", node); err != nil {
		t.Fatalf("executeRelease failed: %v", err)
	}
	<-ackDone

	responses := tx.Result()
	if len(responses) == 0 {
		t.Fatal("expected SIP response to be recorded")
	}
	response := responses[len(responses)-1]
	if response.StatusCode != sip.StatusTemporarilyUnavailable {
		t.Fatalf("expected 480 Temporarily unavailable, got %d", response.StatusCode)
	}

	actionLogs := emitter.GetEventsByName(EventActionLog)
	found := false
	for _, event := range actionLogs {
		if event.Data["nodeId"] != "release-node" || event.Data["message"] != "Release succeeded" {
			continue
		}
		sipMsg, _ := event.Data["sipMessage"].(map[string]interface{})
		if sipMsg["method"] != "INVITE" || sipMsg["responseCode"] != sip.StatusTemporarilyUnavailable {
			t.Fatalf("unexpected sipMessage payload: %#v", sipMsg)
		}
		found = true
	}
	if !found {
		t.Fatal("missing release success action log")
	}
}

func TestExecuteCommand_RejectSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:           "test-node",
		Type:         "command",
		Command:      string(SIPCommandReject),
		ResponseCode: sip.StatusBusyHere,
	}

	err := ex.executeCommand(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error (no incoming dialog)")
	}
	if !strings.Contains(err.Error(), "no incoming dialog") {
		t.Fatalf("expected Reject handler error, got %v", err)
	}
}

func TestExecuteCommand_RingingSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:      "test-node",
		Type:    "command",
		Command: string(SIPCommandRinging),
	}

	err := ex.executeCommand(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error (no incoming dialog)")
	}
	if !strings.Contains(err.Error(), "no incoming dialog") {
		t.Fatalf("expected Ringing handler error, got %v", err)
	}
}

// TestExecuteCommand_BlindTransferSwitch는 executeCommand switch가 BlindTransfer를 executeBlindTransfer로 라우팅하는지 테스트한다
func TestExecuteCommand_BlindTransferSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.im.instances["inst-1"] = &ManagedInstance{
		Config: SipInstanceConfig{
			ID:      "inst-1",
			DN:      "100",
			PBXHost: "pbx.example.com",
		},
	}
	node := &GraphNode{
		ID:         "test-node",
		Type:       "command",
		Command:    "BlindTransfer",
		InstanceID: "inst-1",
		Number:     "4300",
	}
	err := ex.executeCommand(context.Background(), "inst-1", node)
	// dialog 없으므로 에러는 예상되지만, BlindTransfer 핸들러까지 도달 확인
	if err == nil {
		t.Fatal("expected error (no active dialog)")
	}
	if !strings.Contains(err.Error(), "no active dialog") {
		t.Errorf("expected 'no active dialog' (BlindTransfer handler reached), got: %v", err)
	}
}

func TestExecuteCommand_MuteTransferSwitch(t *testing.T) {
	ex, _ := newTestExecutor(t)
	node := &GraphNode{
		ID:            "test-node",
		Type:          "command",
		Command:       "MuteTransfer",
		PrimaryCallID: "primary",
		ConsultCallID: "consult",
	}

	err := ex.executeCommand(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected error (no primary dialog)")
	}
	if !strings.Contains(err.Error(), "no primary dialog") {
		t.Fatalf("expected MuteTransfer handler error, got %v", err)
	}
}

func TestTransferredTimesOutWithoutHandoff(t *testing.T) {
	ex, _ := newTestExecutor(t)
	ex.sessions.StoreDialog("inst-1", "primary", newFakeTransferDialogWithCallID("sip-call-transferred"))
	node := &GraphNode{
		ID:         "test-node",
		Type:       "event",
		Event:      string(eventhandler.SIPEventTransferred),
		InstanceID: "inst-1",
		CallID:     "primary",
		Timeout:    100 * time.Millisecond,
	}
	err := ex.executeEvent(context.Background(), "inst-1", node)
	if err == nil {
		t.Fatal("expected timeout error")
	}
	if !strings.Contains(err.Error(), "Transferred event timeout") {
		t.Errorf("expected 'Transferred event timeout' error, got: %v", err)
	}
}

func TestAwaitOutboundInviteConnected_EmitsConnectedAfterAck(t *testing.T) {
	ex, _ := newTestExecutor(t)
	dialog := newFakeTransferDialogWithCallID("sip-call-connected")
	ex.sessions.StoreDialog("inst-1", "primary", dialog)

	waitNode := &GraphNode{
		ID:      "evt-connected",
		Type:    "event",
		Event:   string(eventhandler.SIPEventConnected),
		CallID:  "primary",
		Timeout: time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		errCh <- ex.executeConnected(context.Background(), "inst-1", waitNode, time.Second)
	}()

	time.Sleep(20 * time.Millisecond)
	ex.awaitOutboundInviteConnected(context.Background(), "inst-1", &GraphNode{ID: "cmd-make", Type: "command", CallID: "primary"}, dialog, diago.InviteOptions{})

	if err := <-errCh; err != nil {
		t.Fatalf("expected Connected wait to unblock, got %v", err)
	}
	if dialog.inviteCalled != 1 {
		t.Fatalf("expected Invite to be called once, got %d", dialog.inviteCalled)
	}
	if dialog.ackCalled != 1 {
		t.Fatalf("expected Ack to be called once, got %d", dialog.ackCalled)
	}
}

func TestAwaitOutboundInviteConnected_DeletesDialogOnSetupFailure(t *testing.T) {
	ex, _ := newTestExecutor(t)
	dialog := newFakeTransferDialogWithCallID("sip-call-failed")
	dialog.inviteErr = errors.New("486 Busy Here")
	ex.sessions.StoreDialog("inst-1", "primary", dialog)

	ex.awaitOutboundInviteConnected(context.Background(), "inst-1", &GraphNode{ID: "cmd-make", Type: "command", CallID: "primary"}, dialog, diago.InviteOptions{})

	if _, exists := ex.sessions.GetDialog("inst-1", "primary"); exists {
		t.Fatal("expected failed outbound setup to delete active dialog")
	}
	if dialog.closeCalled != 1 {
		t.Fatalf("expected failed outbound setup to close dialog once, got %d", dialog.closeCalled)
	}
}

func TestExecuteMakeCall_CompletesAfterInviteSend(t *testing.T) {
	ex, emitter := newTestExecutor(t)
	ex.im.basePort = 25260
	ex.im.nextPort = 25260

	graph := &ExecutionGraph{
		Instances: map[string]*InstanceChain{
			"inst-1": {
				Config: SipInstanceConfig{
					ID:           "inst-1",
					Label:        "Caller",
					DN:           "4604",
					Codecs:       []string{"PCMU", "PCMA"},
					PBXHost:      "127.0.0.1",
					PBXPort:      "39999",
					PBXTransport: "UDP",
				},
				StartNodes: []*GraphNode{},
			},
		},
		Nodes: map[string]*GraphNode{},
	}

	if err := ex.im.CreateInstances(graph); err != nil {
		t.Fatalf("CreateInstances failed: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() {
		cancel()
		_ = ex.im.Cleanup()
	})

	if err := ex.im.StartServing(ctx); err != nil {
		t.Fatalf("StartServing failed: %v", err)
	}

	node := &GraphNode{
		ID:         "cmd-make",
		Type:       "command",
		InstanceID: "inst-1",
		Command:    "MakeCall",
		Number:     "4603",
		CallID:     "primary",
		Timeout:    time.Second,
	}

	start := time.Now()
	if err := ex.executeMakeCall(ctx, "inst-1", node); err != nil {
		t.Fatalf("executeMakeCall failed: %v", err)
	}
	if time.Since(start) >= 500*time.Millisecond {
		t.Fatalf("expected MakeCall to complete after INVITE send, got %v", time.Since(start))
	}

	dialog, exists := ex.sessions.GetDialog("inst-1", "primary")
	if !exists {
		t.Fatal("expected MakeCall dialog to be stored immediately")
	}
	if dialog.DialogSIP() == nil {
		t.Fatal("expected stored dialog SIP state")
	}
	if dialog.DialogSIP().LoadState() >= sip.DialogStateConfirmed {
		t.Fatalf("expected dialog to remain unconfirmed before answer, got state %v", dialog.DialogSIP().LoadState())
	}

	connectedNode := &GraphNode{
		ID:      "evt-connected",
		Type:    "event",
		Event:   string(eventhandler.SIPEventConnected),
		CallID:  "primary",
		Timeout: 100 * time.Millisecond,
	}
	err := ex.executeConnected(context.Background(), "inst-1", connectedNode, 100*time.Millisecond)
	if err == nil || !strings.Contains(err.Error(), "Connected event timeout") {
		t.Fatalf("expected Connected wait timeout before answer, got %v", err)
	}

	actionLogs := emitter.GetEventsByName(EventActionLog)
	var sawInviteSuccess bool
	for _, event := range actionLogs {
		if event.Data["nodeId"] != "cmd-make" {
			continue
		}
		message, _ := event.Data["message"].(string)
		if strings.Contains(message, "MakeCall succeeded (INVITE sent") {
			sawInviteSuccess = true
		}
	}
	if !sawInviteSuccess {
		t.Fatal("missing MakeCall INVITE sent success log")
	}
}
