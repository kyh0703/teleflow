package diago

import (
	"context"
	"fmt"
	"net"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
)

type registerLimitPBX struct {
	socket       *net.UDPConn
	reject       map[string]int
	mu           sync.Mutex
	attempted    []string
	unregistered []string
	others       []string
}

func newRegisterLimitPBX(t *testing.T, reject ...string) *registerLimitPBX {
	t.Helper()
	requireUDPNetworking(t)
	socket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	pbx := &registerLimitPBX{socket: socket, reject: make(map[string]int, len(reject))}
	for _, dn := range reject {
		pbx.reject[dn] = 403
	}
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		pbx.serve()
	}()
	t.Cleanup(func() {
		_ = socket.Close()
		<-stopped
	})
	return pbx
}

func (p *registerLimitPBX) port() int { return p.socket.LocalAddr().(*net.UDPAddr).Port }

func (p *registerLimitPBX) serve() {
	var packet [8192]byte
	for {
		n, remote, err := p.socket.ReadFromUDP(packet[:])
		if err != nil {
			return
		}
		message, err := sip.ParseMessage(packet[:n])
		request, ok := message.(*sip.Request)
		if err != nil || !ok {
			p.record(&p.others, "unparsed")
			continue
		}
		if request.Method != sip.REGISTER {
			p.record(&p.others, string(request.Method))
			continue
		}
		dn, status := request.To().Address.User, 200
		if headerValue(request.GetHeader("Expires")) == "0" {
			p.record(&p.unregistered, dn)
		} else {
			p.record(&p.attempted, dn)
			if code := p.reject[dn]; code != 0 {
				status = code
			}
		}
		response := sip.NewResponseFromRequest(request, status, sipResponseReasonPhrase(status), nil)
		_, _ = p.socket.WriteToUDP([]byte(response.String()), remote)
	}
}

func (p *registerLimitPBX) record(list *[]string, value string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !slices.Contains(*list, value) {
		*list = append(*list, value)
	}
}

func (p *registerLimitPBX) seen() (attempted, unregistered, others []string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	unregistered = slices.Clone(p.unregistered)
	slices.Sort(unregistered)
	return slices.Clone(p.attempted), unregistered, slices.Clone(p.others)
}

func registerLimitPool(id, startDN, endDN string, port, limit int) FlowNode {
	data := map[string]any{
		"register": true, "startDn": startDN, "endDn": endDN, "pbxHost": "127.0.0.1", "pbxPort": strconv.Itoa(port),
		"cps": 1, "maxCall": 1, "concurrencyCall": 1,
	}
	if limit != 0 {
		data["registerFailureLimit"] = limit
	}
	return FlowNode{ID: id, Type: "phonePool", Data: data}
}

func registerLimitDial(instance string) (FlowNode, FlowEdge) {
	return FlowNode{ID: "dial-" + instance, Type: "command", Data: map[string]any{"sipInstanceId": instance, "command": "MakeCall", "number": "3100", "timeout": 1000}},
		FlowEdge{Source: instance, Target: "dial-" + instance}
}

func setRegisterLimitWorkers(t *testing.T, workers int) {
	t.Helper()
	original := startPoolRegisterWorkers
	startPoolRegisterWorkers = workers
	t.Cleanup(func() { startPoolRegisterWorkers = original })
}

func startRegisterLimitRun(t *testing.T, nodes []FlowNode, edges []FlowEdge) (*TestEventEmitter, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	t.Cleanup(cancel)
	engine, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
	scenario, err := repo.CreateScenarioWithFlowData(ctx, "default", "REGISTER failure limit", buildTestFlowData(t, nodes, edges))
	if err != nil {
		t.Fatal(err)
	}
	engine.SetContext(ctx)
	t.Cleanup(func() {
		if engine.IsRunning() {
			_ = engine.StopScenario()
		}
	})
	err = engine.StartScenario(scenario.ID)
	if err == nil {
		t.Fatal("run started although a REGISTER failed")
	}
	if engine.IsRunning() || len(events.GetEventsByName(EventStarted)) != 0 {
		t.Fatal("scenario started although a REGISTER failed")
	}
	return events, err
}

func registerLimitItems(t *testing.T, report registerOverlayReport) map[string]map[string]any {
	t.Helper()
	items := make(map[string]map[string]any, len(report.items))
	for _, item := range report.items {
		dn, _ := item["dn"].(string)
		if _, duplicate := items[dn]; duplicate {
			t.Fatalf("DN %s reported twice: %+v", dn, report.items)
		}
		items[dn] = item
	}
	return items
}

func TestRegisterOverlayFailureLimitTriesEveryDNBelowTheLimit(t *testing.T) {
	for _, workers := range []int{1, 16} {
		t.Run(fmt.Sprintf("workers=%d", workers), func(t *testing.T) {
			setRegisterLimitWorkers(t, workers)
			pbx := newRegisterLimitPBX(t, "1002", "1004")
			dial, edge := registerLimitDial("pool")
			events, err := startRegisterLimitRun(t, []FlowNode{registerLimitPool("pool", "1000", "1005", pbx.port(), 3), dial}, []FlowEdge{edge})
			first := "1002"
			if workers != 1 && strings.Contains(err.Error(), "DN 1004") {
				first = "1004"
			}
			if want := "instance pool register failed: register failed for DN " + first + ": initial register failed: SIP/2.0 403 Forbidden (+1 more)"; err.Error() != want {
				t.Fatalf("start error = %q, want %q", err, want)
			}
			attempted, unregistered, others := pbx.seen()
			slices.Sort(attempted)
			if want := []string{"1000", "1001", "1002", "1003", "1004", "1005"}; !slices.Equal(attempted, want) {
				t.Fatalf("attempted DNs = %v, want %v", attempted, want)
			}
			if want := []string{"1000", "1001", "1003", "1005"}; !slices.Equal(unregistered, want) {
				t.Fatalf("released DNs = %v, want %v", unregistered, want)
			}
			if len(others) != 0 {
				t.Fatalf("PBX received %v although registration failed", others)
			}
			report := registerOverlayReports(t, events, nil)["pool"]
			requireRegisterOverlayTotals(t, report, 6, 4, 2)
			items := registerLimitItems(t, report)
			if len(items) != 6 {
				t.Fatalf("items cover %d DNs, want 6: %+v", len(items), report.items)
			}
			for _, dn := range attempted {
				status, code := "registered", 200
				if dn == "1002" || dn == "1004" {
					status, code = "failed", 403
				}
				if items[dn]["status"] != status || items[dn]["code"] != code {
					t.Fatalf("DN %s reported %+v, want %s %d", dn, items[dn], status, code)
				}
			}
		})
	}
}

func TestRegisterOverlayFailureLimitStopsSendingWhenReached(t *testing.T) {
	rejected := make([]string, 12)
	for i := range rejected {
		rejected[i] = strconv.Itoa(1000 + i)
	}
	for _, workers := range []int{1, 4} {
		t.Run(fmt.Sprintf("workers=%d", workers), func(t *testing.T) {
			setRegisterLimitWorkers(t, workers)
			pbx := newRegisterLimitPBX(t, rejected...)
			events, err := startRegisterLimitRun(t, []FlowNode{registerLimitPool("pool", "1000", "1011", pbx.port(), 2)}, nil)
			attempted, unregistered, others := pbx.seen()
			if len(attempted) < 2 || len(attempted) > 2+workers-1 {
				t.Fatalf("%d DNs were attempted with limit 2 and %d workers: %v", len(attempted), workers, attempted)
			}
			if len(unregistered) != 0 || len(others) != 0 {
				t.Fatalf("PBX received unregister %v and %v", unregistered, others)
			}
			report := registerOverlayReports(t, events, nil)["pool"]
			items := registerLimitItems(t, report)
			requireRegisterOverlayTotals(t, report, 12, 0, len(items))
			if len(items) < 2 {
				t.Fatalf("items = %+v, want at least the two failures that reached the limit", report.items)
			}
			for dn, item := range items {
				if !slices.Contains(attempted, dn) || item["status"] != "failed" || item["code"] != 403 {
					t.Fatalf("DN %s has item %+v but the PBX saw only %v", dn, item, attempted)
				}
			}
			if workers == 1 {
				if want := []string{"1000", "1001"}; !slices.Equal(attempted, want) {
					t.Fatalf("attempted DNs = %v, want %v", attempted, want)
				}
				if want := "instance pool register failed: register failed for DN 1000: initial register failed: SIP/2.0 403 Forbidden (+1 more)"; err.Error() != want {
					t.Fatalf("start error = %q, want %q", err, want)
				}
			} else if want := fmt.Sprintf(": initial register failed: SIP/2.0 403 Forbidden (+%d more)", len(items)-1); !strings.HasSuffix(err.Error(), want) {
				t.Fatalf("start error = %q, want suffix %q", err, want)
			}
		})
	}
}

func TestRegisterOverlayFailureLimitAbsentStopsAtFirstRejection(t *testing.T) {
	setRegisterLimitWorkers(t, 1)
	pbx := newRegisterLimitPBX(t, "1001")
	dial, edge := registerLimitDial("pool")
	events, err := startRegisterLimitRun(t, []FlowNode{registerLimitPool("pool", "1000", "1003", pbx.port(), 0), dial}, []FlowEdge{edge})
	if want := "instance pool register failed: register failed for DN 1001: initial register failed: SIP/2.0 403 Forbidden"; err.Error() != want {
		t.Fatalf("start error = %q, want %q", err, want)
	}
	attempted, unregistered, others := pbx.seen()
	if !slices.Equal(attempted, []string{"1000", "1001"}) || !slices.Equal(unregistered, []string{"1000"}) || len(others) != 0 {
		t.Fatalf("attempted %v, released %v, other requests %v", attempted, unregistered, others)
	}
	report := registerOverlayReports(t, events, nil)["pool"]
	requireRegisterOverlayTotals(t, report, 4, 1, 1)
	if items := registerLimitItems(t, report); len(items) != 2 || items["1001"]["status"] != "failed" {
		t.Fatalf("items = %+v", report.items)
	}
}

func TestRegisterOverlayFailureLimitCountsTransportFailures(t *testing.T) {
	setRegisterLimitWorkers(t, 1)
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	pool := registerLimitPool("pool", "1000", "1002", port, 2)
	pool.Data["pbxTransport"] = "TCP"
	events, startErr := startRegisterLimitRun(t, []FlowNode{pool}, nil)
	if !strings.HasPrefix(startErr.Error(), "instance pool register failed: register failed for DN 1000: ") || !strings.HasSuffix(startErr.Error(), " (+1 more)") {
		t.Fatalf("start error = %q", startErr)
	}
	report := registerOverlayReports(t, events, nil)["pool"]
	requireRegisterOverlayTotals(t, report, 3, 0, 2)
	items := registerLimitItems(t, report)
	for _, dn := range []string{"1000", "1001"} {
		if item := items[dn]; item["status"] != "failed" || item["code"] != 0 || item["reason"] != "REGISTER failed" || item["registrar"] != fmt.Sprintf("127.0.0.1:%d", port) {
			t.Fatalf("DN %s reported %+v", dn, item)
		}
	}
	if len(items) != 2 {
		t.Fatalf("items = %+v, want only the two attempted DNs", report.items)
	}
}

func TestRegisterOverlayFailureLimitCountsAcrossPools(t *testing.T) {
	pbx := newRegisterLimitPBX(t, "1001", "2000")
	dial, edge := registerLimitDial("third")
	events, err := startRegisterLimitRun(t, []FlowNode{
		registerLimitPool("first", "1000", "1001", pbx.port(), 3),
		registerLimitPool("second", "2000", "2001", pbx.port(), 3),
		registerLimitPool("third", "3000", "3002", pbx.port(), 3),
		dial,
	}, []FlowEdge{edge})
	if !strings.HasSuffix(err.Error(), ": initial register failed: SIP/2.0 403 Forbidden (+1 more)") ||
		!strings.HasPrefix(err.Error(), "instance first register failed: register failed for DN 1001: ") && !strings.HasPrefix(err.Error(), "instance second register failed: register failed for DN 2000: ") {
		t.Fatalf("start error = %q", err)
	}
	attempted, unregistered, others := pbx.seen()
	slices.Sort(attempted)
	if want := []string{"1000", "1001", "2000", "2001", "3000", "3001", "3002"}; !slices.Equal(attempted, want) {
		t.Fatalf("attempted DNs = %v, want %v", attempted, want)
	}
	if want := []string{"1000", "2001", "3000", "3001", "3002"}; !slices.Equal(unregistered, want) {
		t.Fatalf("released DNs = %v, want %v", unregistered, want)
	}
	if len(others) != 0 {
		t.Fatalf("PBX received %v although registration failed", others)
	}
	reports := registerOverlayReports(t, events, nil)
	requireRegisterOverlayTotals(t, reports["first"], 2, 1, 1)
	requireRegisterOverlayTotals(t, reports["second"], 2, 1, 1)
	requireRegisterOverlayTotals(t, reports["third"], 3, 3, 0)
	states := make(map[string]string)
	for _, event := range events.GetEventsByName(EventInstanceState) {
		id, _ := event.Data["instanceId"].(string)
		states[id], _ = event.Data["newState"].(string)
	}
	if states["first"] != NodeStateFailed || states["second"] != NodeStateFailed || states["third"] != NodeStateCompleted {
		t.Fatalf("instance registration states = %v", states)
	}
}

func TestRegisterOverlayFailureLimitDoesNotStartInstancesAtTheirOwnLimit(t *testing.T) {
	pbx := newRegisterLimitPBX(t, "1001")
	agents := registerLimitPool("agents", "1000", "1001", pbx.port(), 3)
	agents.Data["poolRole"], agents.Data["startPaused"] = "uas", true
	delete(agents.Data, "cps")
	delete(agents.Data, "maxCall")
	delete(agents.Data, "concurrencyCall")
	dial, edge := registerLimitDial("desk")
	events, err := startRegisterLimitRun(t, []FlowNode{
		agents,
		{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "matchMode": "any_caller"}},
		{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer", "answerTrigger": "immediate"}},
		{ID: "end", Type: "command", Data: map[string]any{"command": "PlayAudio", "builtinAudio": "hello-ko", "playbackMode": "until_bye"}},
		{ID: "desk", Type: "phone", Data: map[string]any{"dn": "2000", "pbxHost": "127.0.0.1", "pbxPort": strconv.Itoa(pbx.port())}},
		dial,
		registerLimitPool("plain", "4000", "4001", pbx.port(), 0),
	}, []FlowEdge{{Source: "agents", Target: "incoming"}, {Source: "incoming", Target: "answer"}, {Source: "answer", Target: "end"}, edge})
	if want := "instance agents register failed: register failed for DN 1001: initial register failed: SIP/2.0 403 Forbidden"; err.Error() != want {
		t.Fatalf("start error = %q, want %q", err, want)
	}
	attempted, unregistered, others := pbx.seen()
	slices.Sort(attempted)
	if !slices.Equal(attempted, []string{"1000", "1001"}) || !slices.Equal(unregistered, []string{"1000"}) || len(others) != 0 {
		t.Fatalf("attempted %v, released %v, other requests %v", attempted, unregistered, others)
	}
	reports := registerOverlayReports(t, events, nil)
	requireRegisterOverlayTotals(t, reports["agents"], 2, 1, 1)
	if len(reports) != 1 {
		t.Fatalf("instances at their own limit still reported registration: %+v", reports)
	}
	for _, event := range events.GetEventsByName(EventInstanceState) {
		if id := event.Data["instanceId"]; id == "desk" || id == "plain" {
			t.Fatalf("instance %v was started after the run reached its limit: %+v", id, event.Data)
		}
	}
}

func TestRegisterOverlayFailureLimitSpendsOneBudgetAcrossInstances(t *testing.T) {
	setRegisterLimitWorkers(t, 1)
	pbx := newRegisterLimitPBX(t, "1001", "4000", "4001", "4002", "4003")
	agents := registerLimitPool("agents", "1000", "1001", pbx.port(), 3)
	agents.Data["poolRole"], agents.Data["startPaused"] = "uas", true
	delete(agents.Data, "cps")
	delete(agents.Data, "maxCall")
	delete(agents.Data, "concurrencyCall")
	events, err := startRegisterLimitRun(t, []FlowNode{
		agents,
		{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "matchMode": "any_caller"}},
		{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer", "answerTrigger": "immediate"}},
		{ID: "end", Type: "command", Data: map[string]any{"command": "PlayAudio", "builtinAudio": "hello-ko", "playbackMode": "until_bye"}},
		registerLimitPool("callers", "4000", "4003", pbx.port(), 3),
	}, []FlowEdge{{Source: "agents", Target: "incoming"}, {Source: "incoming", Target: "answer"}, {Source: "answer", Target: "end"}})
	if want := "instance agents register failed: register failed for DN 1001: initial register failed: SIP/2.0 403 Forbidden (+2 more)"; err.Error() != want {
		t.Fatalf("start error = %q, want %q", err, want)
	}
	attempted, unregistered, _ := pbx.seen()
	if want := []string{"1000", "1001", "4000", "4001"}; !slices.Equal(attempted, want) {
		t.Fatalf("attempted DNs = %v, want %v", attempted, want)
	}
	if !slices.Equal(unregistered, []string{"1000"}) {
		t.Fatalf("released DNs = %v", unregistered)
	}
	reports := registerOverlayReports(t, events, nil)
	requireRegisterOverlayTotals(t, reports["agents"], 2, 1, 1)
	requireRegisterOverlayTotals(t, reports["callers"], 4, 0, 2)
}
