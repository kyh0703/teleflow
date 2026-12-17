package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"golang.org/x/sync/errgroup"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
)

func TestRingGroupBranchClosureOnWire(t *testing.T) {
	t.Run("normal", func(t *testing.T) { checkRingGroupBranchClosureOnWire(t, false) })
	t.Run("winner-trace-delayed-past-cancel", func(t *testing.T) { checkRingGroupBranchClosureOnWire(t, true) })
}

func checkRingGroupBranchClosureOnWire(t *testing.T, delayWinnerTrace bool) {
	requireUDPNetworking(t)
	const timeout = 4 * time.Second
	ctx, cancel := context.WithTimeout(ports.WithRingGroupChecks(ports.WithLinkMarkers(t.Context())), timeout)
	defer cancel()
	local := ringGroupLoopbackPorts(t)
	port := local[0]
	configs := [...]SipInstanceConfig{{ID: "caller", DN: "100"}, {ID: "desk-a", DN: "200"}, {ID: "desk-b", DN: "201"}, {ID: "desk-c", DN: "202"}}
	for i := range configs {
		configs[i].UseCustomLocalEndpoint = true
		configs[i].LocalIP, configs[i].LocalPort = "127.0.0.1", local[i+1]
	}
	members := configs[1:]
	ex, baseEvents := newCorrelationWireExecutor(t, ctx, port, configs[:]...)
	events := &ringGroupWireEvents{events: baseEvents, changed: make(chan struct{}, 1)}
	ex.engine.SetEventEmitter(events)
	ex.engine.executor = ex
	if delayWinnerTrace {
		cancelTraced := make(chan struct{})
		signalCancel := sync.OnceFunc(func() { close(cancelTraced) })
		ex.im.SetSIPTraceHandler(func(observed time.Time, instance, direction string, msg sip.Message, wire sipTraceWire) {
			if res, ok := msg.(*sip.Response); ok && instance == "desk-a" && direction == "sent" &&
				res.StatusCode == 200 && res.CSeq() != nil && res.CSeq().MethodName == sip.INVITE {
				select {
				case <-cancelTraced:
				case <-ctx.Done():
				}
			}
			ex.engine.emitTracedSIPMessage(observed, instance, direction, msg, wire)
			if req, ok := msg.(*sip.Request); ok && instance == "desk-b" && direction == "received" && req.Method == sip.CANCEL {
				signalCancel()
			}
		})
	}

	var targets [3]sip.Uri
	for i, member := range members {
		instance, err := ex.im.GetInstance(member.ID)
		if err != nil {
			t.Fatal(err)
		}
		targets[i] = sip.Uri{Scheme: "sip", User: member.DN, Host: "127.0.0.1", Port: instance.Port}
	}
	pbx := diago.NewDiago(newSIPInfoTestUA(t), diago.WithTransport(diago.Transport{
		Transport: "udp", BindHost: "127.0.0.1", BindPort: port, ExternalHost: "127.0.0.1", ExternalPort: port,
	}))
	allRinging, answerLate, lateConfirmed := make(chan struct{}), make(chan struct{}), make(chan struct{})
	finished := make(chan error, 1)
	if err := pbx.ServeBackground(ctx, func(caller *diago.DialogServerSession) {
		finished <- forwardRingGroup(ctx, pbx, caller, targets, allRinging, answerLate, lateConfirmed)
	}); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeMakeCall(ctx, "caller", &GraphNode{Number: "300", Timeout: timeout}); err != nil {
		t.Fatal(err)
	}

	actions, actionsCtx := errgroup.WithContext(ctx)
	for _, member := range members {
		actions.Go(func() error {
			if err := ex.executeIncoming(actionsCtx, member.ID, &GraphNode{CalledNumber: member.DN}, timeout); err != nil {
				return fmt.Errorf("%s: %w", member.ID, err)
			}
			return ex.executeRinging(actionsCtx, member.ID, &GraphNode{})
		})
	}
	if err := actions.Wait(); err != nil {
		t.Fatal(err)
	}
	awaitRingGroupSignal(t, ctx, allRinging, finished, "receive all three 180s at the PBX")
	answer := func(instance string) {
		done := make(chan error, 1)
		go func() { done <- ex.executeAnswer(ctx, instance, &GraphNode{}) }()
		if err := awaitRingGroupBranch(ctx, done); err != nil {
			t.Fatalf("answer %s: %v", instance, err)
		}
	}
	answer("desk-a")
	if err := ex.executeDisconnected(ctx, "desk-b", &GraphNode{Data: map[string]any{"requireCancel": true}}, timeout); err != nil {
		t.Fatal(err)
	}
	awaitRingGroupSignal(t, ctx, answerLate, finished, "connect the caller and cancel desk-b")
	cancelACK := events.message(t, ctx, "desk-b", "received", "ACK", 0)
	if err := ex.executeConnected(ctx, "caller", &GraphNode{}, timeout); err != nil {
		t.Fatal(err)
	}
	answer("desk-c")
	lateACK := events.message(t, ctx, "desk-c", "received", "ACK", 0)
	beforeLateBYE := baseEvents.GetEventsByName(EventActionLog)
	close(lateConfirmed)
	if err := ex.executeDisconnected(ctx, "desk-c", &GraphNode{}, timeout); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-finished:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatalf("finish PBX cleanup: %v", ctx.Err())
	}

	callerInvite := events.message(t, ctx, "caller", "sent", "INVITE", 0)
	callToken, _ := callerInvite.detail["correlationToken"].(string)
	if callToken == "" || callerInvite.detail["callId"] != callToken {
		t.Fatalf("initial caller INVITE did not carry its correlation token: %v", callerInvite.detail)
	}
	callIDs := map[string]bool{callToken: true}
	winner := events.message(t, ctx, "desk-a", "sent", "INVITE", 200)
	for _, member := range members {
		invite := events.message(t, ctx, member.ID, "received", "INVITE", 0)
		callID, _ := invite.detail["callId"].(string)
		if invite.detail["correlationToken"] != callToken || invite.detail["to"] != member.DN || invite.detail["from"] != "100" ||
			callID == "" || callIDs[callID] {
			t.Fatalf("%s did not receive a distinct branch INVITE carrying the caller token and ANI: %v", member.ID, invite.detail)
		}
		callIDs[callID] = true
		ringing := events.message(t, ctx, member.ID, "sent", "INVITE", 180)
		assertRingGroupTransaction(t, invite, ringing)
		assertRingGroupOrder(t, invite, ringing, winner)
	}
	winnerACK := events.message(t, ctx, "desk-a", "received", "ACK", 0)
	upstreamOK := events.message(t, ctx, "caller", "received", "INVITE", 200)
	upstreamACK := events.message(t, ctx, "caller", "sent", "ACK", 0)
	assertRingGroupTransaction(t, callerInvite, upstreamOK)
	assertRingGroupDialog(t, winner, winnerACK, "cseq")
	assertRingGroupDialog(t, upstreamOK, upstreamACK, "cseq")
	assertRingGroupOrder(t, winner, winnerACK)
	assertRingGroupOrder(t, winner, upstreamOK, upstreamACK)

	cancelInvite := events.message(t, ctx, "desk-b", "received", "INVITE", 0)
	cancelRequest := events.message(t, ctx, "desk-b", "received", "CANCEL", 0)
	cancelOK := events.message(t, ctx, "desk-b", "sent", "CANCEL", 200)
	terminated := events.message(t, ctx, "desk-b", "sent", "INVITE", 487)
	for _, event := range []ringGroupWireTrace{cancelRequest, cancelOK, terminated, cancelACK} {
		assertRingGroupTransaction(t, cancelInvite, event)
	}
	assertRingGroupDialog(t, terminated, cancelACK, "cseq")
	if delayWinnerTrace {
		cancelLog, _ := cancelRequest.event["sequence"].(int64)
		winnerLog, _ := winner.event["sequence"].(int64)
		if cancelLog >= winnerLog {
			t.Fatalf("did not invert the callback order: winner %d, CANCEL %d", winnerLog, cancelLog)
		}
	}
	assertRingGroupOrder(t, winner, cancelRequest, cancelOK, terminated, cancelACK)

	lateInvite := events.message(t, ctx, "desk-c", "received", "INVITE", 0)
	lateOK := events.message(t, ctx, "desk-c", "sent", "INVITE", 200)
	lateBYE := events.message(t, ctx, "desk-c", "received", "BYE", 0)
	lateBYEOK := events.message(t, ctx, "desk-c", "sent", "BYE", 200)
	assertRingGroupTransaction(t, lateInvite, lateOK)
	assertRingGroupDialog(t, lateOK, lateACK, "cseq")
	assertRingGroupDialog(t, lateOK, lateBYE)
	assertRingGroupTransaction(t, lateBYE, lateBYEOK)
	assertRingGroupDialog(t, lateBYE, lateBYEOK)
	assertRingGroupOrder(t, winner, lateOK, lateACK, lateBYE, lateBYEOK)

	t.Run("closed", func(t *testing.T) {
		assertRingGroupReport(t, baseEvents.GetEventsByName(EventActionLog), callToken, "late-closed", true)
	})
	t.Run("missing-peer-bye", func(t *testing.T) {
		assertRingGroupReport(t, beforeLateBYE, callToken, "late-not-closed", false)
	})
}

func ringGroupLoopbackPorts(t *testing.T) [5]int {
	t.Helper()
	var ports [5]int
	for i := range ports {
		conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		ports[i] = conn.LocalAddr().(*net.UDPAddr).Port
	}
	return ports
}

func assertRingGroupReport(t *testing.T, events []TestEvent, callID, lateStatus string, passed bool) {
	t.Helper()
	const rule = `RINGGROUP caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 WITH desk-c TO 202 <= 500ms`
	expectation, err := sipcheck.Parse(rule)
	if err != nil {
		t.Fatal(err)
	}
	tracker := sipcheck.NewTracker([]sipcheck.Expectation{expectation}, false)
	for _, event := range events {
		tracker.Observe(event.Data)
	}
	result := tracker.Finish("completed", "", nil)
	if result.Passed != passed || len(result.CallChecks) != 1 {
		t.Fatalf("RINGGROUP passed = %t, want %t: %+v", result.Passed, passed, result.CallChecks)
	}
	check := result.CallChecks[0]
	if check.Calls != 1 || len(check.RingGroups) != 1 {
		t.Fatalf("expected one reported ring group: %+v", check)
	}
	group := check.RingGroups[0]
	if group.Passed != passed || !group.CallerConfirmed || group.OutboundCallID != callID || len(group.Branches) != 3 ||
		group.RingSkewMS == nil || group.LimitMS == nil || *group.LimitMS != 500 || *group.RingSkewMS > *group.LimitMS {
		t.Fatalf("expected the original caller and all three ringing branches: %+v", group)
	}
	wantBye := 0
	if passed {
		wantBye = 200
	}
	for i, want := range []struct {
		status             string
		final, cancel, bye int
	}{{"winner", 200, 0, 0}, {"cancelled", 487, 200, 0}, {lateStatus, 200, 0, wantBye}} {
		branch := group.Branches[i]
		if branch.Status != want.status || !branch.Ringing || !branch.InviteAck ||
			branch.FinalCode != want.final || branch.CancelCode != want.cancel || branch.ByeCode != want.bye {
			t.Fatalf("branch %d closure = %+v, want %+v", i, branch, want)
		}
	}
}

func awaitRingGroupSignal(t *testing.T, ctx context.Context, signal <-chan struct{}, finished <-chan error, stage string) {
	t.Helper()
	select {
	case <-signal:
	case err := <-finished:
		t.Fatalf("PBX terminated before it could %s: %v", stage, err)
	case <-ctx.Done():
		t.Fatalf("wait for PBX to %s: %v", stage, ctx.Err())
	}
}

func forwardRingGroup(ctx context.Context, pbx *diago.Diago, caller *diago.DialogServerSession, targets [3]sip.Uri, allRinging, answerLate chan<- struct{}, lateConfirmed <-chan struct{}) error {
	marker := caller.InviteRequest.GetHeaders(wireCorrelationHeader)
	if len(marker) != 1 {
		return fmt.Errorf("PBX expected exactly one caller correlation header, got %v", marker)
	}
	var branches [3]*diago.DialogClientSession
	for i, target := range targets {
		branch, err := pbx.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
		if err != nil {
			return err
		}
		defer branch.Close()
		branches[i] = branch
	}

	inviteCtx, abort := context.WithCancelCause(context.WithoutCancel(ctx))
	forceAbort := func() { abort(sipgo.WaitAnswerForceCancelErr) }
	stopAbort := context.AfterFunc(ctx, forceAbort)
	cancelCtx, cancel := context.WithCancel(inviteCtx)
	callerNumber := caller.FromUser()
	var ringing [3]chan struct{}
	var results [3]chan error
	var calls sync.WaitGroup
	defer func() {
		stopAbort()
		forceAbort()
		cancel()
		calls.Wait()
	}()
	for i, branch := range branches {
		ringing[i] = make(chan struct{})
		results[i] = make(chan error, 1)
		branchCtx := inviteCtx
		if i == 1 {
			branchCtx = cancelCtx
		}
		calls.Go(func() {
			seenRinging := false
			options := diago.InviteClientOptions{
				Headers: []sip.Header{sip.HeaderClone(marker[0])},
				OnResponse: func(response *sip.Response) error {
					if response.StatusCode == sip.StatusRinging && !seenRinging {
						seenRinging = true
						close(ringing[i])
					}
					return nil
				},
			}
			options.WithCaller("", callerNumber, "127.0.0.1")
			_, err := branch.Invite(branchCtx, options)
			results[i] <- err
		})
	}
	for i, ready := range ringing {
		select {
		case <-ready:
		case err := <-results[i]:
			return fmt.Errorf("branch %s finished before ringing: %v", targets[i].User, err)
		case <-ctx.Done():
			return fmt.Errorf("wait for branch %s to ring: %w", targets[i].User, ctx.Err())
		}
	}
	close(allRinging)
	if err := awaitRingGroupBranch(ctx, results[0]); err != nil {
		return fmt.Errorf("winner final response: %w", err)
	}
	if err := branches[0].Ack(ctx); err != nil {
		return fmt.Errorf("ACK winner: %w", err)
	}
	if _, err := caller.Answer(diago.AnswerOptions{}); err != nil {
		return fmt.Errorf("answer caller: %w", err)
	}
	cancel()
	if err := awaitRingGroupBranch(ctx, results[1]); !errors.Is(err, context.Canceled) {
		return fmt.Errorf("pending branch did not complete CANCEL: %v", err)
	}
	close(answerLate)
	if err := awaitRingGroupBranch(ctx, results[2]); err != nil {
		return fmt.Errorf("late final response: %w", err)
	}
	if err := branches[2].Ack(ctx); err != nil {
		return fmt.Errorf("ACK late branch: %w", err)
	}
	select {
	case <-lateConfirmed:
	case <-ctx.Done():
		return ctx.Err()
	}
	if err := branches[2].Hangup(ctx); err != nil {
		return fmt.Errorf("BYE late branch: %w", err)
	}
	return errors.Join(branches[0].Hangup(ctx), caller.Hangup(ctx))
}

func awaitRingGroupBranch(ctx context.Context, result <-chan error) error {
	select {
	case err := <-result:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

type ringGroupWireEvents struct {
	events  *TestEventEmitter
	changed chan struct{}
}

func (e *ringGroupWireEvents) Emit(name string, data map[string]any) {
	e.events.Emit(name, data)
	if name == EventActionLog && data["source"] == "sip" {
		select {
		case e.changed <- struct{}{}:
		default:
		}
	}
}

type ringGroupWireTrace struct {
	event  map[string]any
	detail map[string]any
}

func (e *ringGroupWireEvents) message(t *testing.T, ctx context.Context, instance, direction, method string, status int) ringGroupWireTrace {
	t.Helper()
	return e.messageWhen(t, ctx, instance, direction, method, status, nil)
}

func (e *ringGroupWireEvents) messageWhen(t *testing.T, ctx context.Context, instance, direction, method string, status int, matches func(map[string]any) bool) ringGroupWireTrace {
	t.Helper()
	messageType := "request"
	if status != 0 {
		messageType = "response"
	}
	for {
		for _, record := range e.events.GetEventsByName(EventActionLog) {
			data := record.Data
			detail, _ := data["sipMessage"].(map[string]any)
			if data["source"] == "sip" && data["instanceId"] == instance && detail["direction"] == direction &&
				detail["method"] == method && detail["messageType"] == messageType && (status == 0 || detail["responseCode"] == status) {
				if matches != nil && !matches(detail) {
					continue
				}
				if data["scenarioCleanup"] == true {
					t.Fatalf("%s %s %s %d only seen during scenario cleanup", instance, direction, method, status)
				}
				return ringGroupWireTrace{event: data, detail: detail}
			}
		}
		select {
		case <-e.changed:
		case <-ctx.Done():
			t.Fatalf("missing wire trace: %s %s %s %d: %v", instance, direction, method, status, ctx.Err())
		}
	}
}

func assertRingGroupOrder(t *testing.T, traces ...ringGroupWireTrace) {
	t.Helper()
	var previous int64
	for _, trace := range traces {
		got, _ := trace.event["sequence"].(int64)
		if start, _ := trace.event["ringGroupSendSequence"].(int64); start > 0 {
			got = start
		}
		if got <= previous {
			t.Fatalf("expected increasing SIP order after %d: %v", previous, trace.event)
		}
		previous = got
	}
}

func assertRingGroupTransaction(t *testing.T, a, b ringGroupWireTrace) {
	t.Helper()
	assertRingGroupFields(t, a, b, "callId", "branch", "cseq", "fromTag")
}

func assertRingGroupDialog(t *testing.T, a, b ringGroupWireTrace, extra ...string) {
	t.Helper()
	assertRingGroupFields(t, a, b, "callId", "fromTag", "toTag")
	assertRingGroupFields(t, a, b, extra...)
}

func assertRingGroupFields(t *testing.T, a, b ringGroupWireTrace, fields ...string) {
	t.Helper()
	for _, field := range fields {
		want := a.detail[field]
		if got := b.detail[field]; want == nil || want == "" || got != want {
			t.Fatalf("wire %s differs: %v and %v", field, a.detail, b.detail)
		}
	}
}
