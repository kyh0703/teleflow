package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/google/uuid"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

const wireCorrelationHeader = "X-TeleFlow-Correlation-ID"

func TestCorrelationMarkerCrossedDestinationsOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(ports.WithLinkMarkers(t.Context()), 4*time.Second)
	defer cancel()
	port := nextAvailableUDPPort(t)
	legs := []struct {
		caller, ani, dialed, receiver, target string
	}{
		{"caller-a", "1001", "4001", "receiver-b", "4002"},
		{"caller-b", "1002", "4002", "receiver-a", "4001"},
	}
	var configs []SipInstanceConfig
	for _, leg := range legs {
		configs = append(configs, SipInstanceConfig{ID: leg.caller, DN: leg.ani}, SipInstanceConfig{ID: leg.receiver, DN: leg.target})
	}
	ex, events := newCorrelationWireExecutor(t, ctx, port, configs...)
	routes := make(map[string]sip.Uri, len(legs))
	for _, leg := range legs {
		receiver, err := ex.im.GetInstance(leg.receiver)
		if err != nil {
			t.Fatal(err)
		}
		routes[leg.dialed] = sip.Uri{Scheme: "sip", User: leg.target, Host: "127.0.0.1", Port: receiver.Port}
	}

	pbx := diago.NewDiago(newSIPInfoTestUA(t), diago.WithTransport(diago.Transport{
		Transport: "udp", BindHost: "127.0.0.1", BindPort: port, ExternalHost: "127.0.0.1", ExternalPort: port,
	}))
	forwarded := make(chan error, len(legs))
	if err := pbx.ServeBackground(ctx, func(caller *diago.DialogServerSession) {
		forwarded <- forwardCorrelationInvite(ctx, pbx, caller, routes)
	}); err != nil {
		t.Fatal(err)
	}

	for _, leg := range legs {
		if err := ex.executeMakeCall(ctx, leg.caller, &GraphNode{Number: leg.dialed}); err != nil {
			t.Fatal(err)
		}
	}
	for _, leg := range legs {
		if err := ex.executeIncoming(ctx, leg.receiver, &GraphNode{}, 4*time.Second); err != nil {
			t.Fatalf("%s: %v", leg.receiver, err)
		}
		if err := ex.executeReject(ctx, leg.receiver, &GraphNode{ResponseCode: sip.StatusBusyHere}); err != nil {
			t.Fatal(err)
		}
	}
	for range legs {
		select {
		case err := <-forwarded:
			if err != nil {
				t.Fatal(err)
			}
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}

	type inviteTrace struct{ instance, direction string }
	traces := make(map[inviteTrace]map[string]interface{})
	for _, event := range events.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]interface{})
		if event.Data["source"] != "sip" || msg["messageType"] != "request" || msg["method"] != "INVITE" {
			if _, leaked := msg["correlationToken"]; leaked {
				t.Fatalf("correlation marker on a non-wire INVITE event: %v", event.Data)
			}
			continue
		}
		key := inviteTrace{event.Data["instanceId"].(string), msg["direction"].(string)}
		traces[key] = msg
	}
	seen := make(map[string]bool, len(legs))
	for _, leg := range legs {
		sent := traces[inviteTrace{leg.caller, "sent"}]
		received := traces[inviteTrace{leg.receiver, "received"}]
		outboundID, _ := sent["callId"].(string)
		inboundID, _ := received["callId"].(string)
		if uuid.Validate(outboundID) != nil || uuid.Validate(inboundID) != nil || outboundID == inboundID || seen[outboundID] {
			t.Fatalf("expected distinct SIP leg IDs for %s -> %s: %q / %q", leg.caller, leg.receiver, outboundID, inboundID)
		}
		seen[outboundID] = true
		if sent["correlationToken"] != outboundID || received["correlationToken"] != outboundID {
			t.Fatalf("wire TX and crossed RX must carry the outbound Call-ID %q, got %v / %v", outboundID, sent["correlationToken"], received["correlationToken"])
		}
		if sent["to"] != leg.dialed || received["to"] != leg.target || sent["from"] != leg.ani || received["from"] != leg.ani {
			t.Fatalf("unexpected leg identities: sent %v -> %v, received %v -> %v", sent["from"], sent["to"], received["from"], received["to"])
		}
		for _, detail := range []map[string]interface{}{sent, received} {
			if detail["fromTag"] == nil || detail["toTag"] != nil || detail["inDialog"] != nil {
				t.Fatalf("expected initial INVITE From/To tags: %v", detail)
			}
		}
	}

	rules := []string{
		`LINK caller-a -> receiver-a BY TOKEN TO 4001`,
		`LINK caller-b -> receiver-b BY TOKEN TO 4002`,
		`LINK caller-a -> receiver-b BY TOKEN TO 4002`,
		`LINK caller-b -> receiver-a BY TOKEN TO 4001`,
	}
	checks := make([]sipcheck.Expectation, 0, len(rules))
	for _, rule := range rules {
		check, err := sipcheck.Parse(rule)
		if err != nil {
			t.Fatal(err)
		}
		checks = append(checks, check)
	}
	tracker := sipcheck.NewTracker(checks, false)
	for _, event := range events.GetEventsByName(EventActionLog) {
		tracker.Observe(event.Data)
	}
	result := tracker.Finish("completed", "", nil)
	if result.Passed || len(result.CallChecks) != 4 {
		t.Fatalf("expected both crossed calls to fail, got %+v", result.CallChecks)
	}
	for i, check := range result.CallChecks {
		if check.Passed != (i >= 2) || check.Calls != 1 || len(check.Links) != 1 ||
			check.Links[0].OutboundCallID == check.Links[0].InboundCallID {
			t.Fatalf("unexpected real B2BUA leg result: %+v", check)
		}
	}
}

func forwardCorrelationInvite(ctx context.Context, pbx *diago.Diago, caller *diago.DialogServerSession, routes map[string]sip.Uri) error {
	dialed := caller.InviteRequest.Recipient.User
	target, ok := routes[dialed]
	if !ok {
		return fmt.Errorf("no fixture route for %q", dialed)
	}
	receiver, err := pbx.NewDialog(target, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		return err
	}
	defer receiver.Close()
	options := diago.InviteClientOptions{Headers: []sip.Header{&sip.ToHeader{Address: caller.InviteRequest.To().Address}}}
	options.WithCaller("", caller.FromUser(), "127.0.0.1")
	for _, header := range caller.InviteRequest.GetHeaders(wireCorrelationHeader) {
		options.Headers = append(options.Headers, sip.HeaderClone(header))
	}
	_, err = receiver.Invite(ctx, options)
	var rejected *sipgo.ErrDialogResponse
	if !errors.As(err, &rejected) || rejected.Res.StatusCode != sip.StatusBusyHere {
		return fmt.Errorf("fixture receiver did not reject the INVITE: %v", err)
	}
	return caller.Respond(rejected.Res.StatusCode, rejected.Res.Reason, nil)
}

func wireStageHeaders(values ...string) []domain.SIPHeader {
	headers := make([]domain.SIPHeader, len(values))
	for i, value := range values {
		headers[i] = domain.SIPHeader{Name: "X-Stage", Value: value}
	}
	return headers
}

func assertWireStages(t *testing.T, raw string, want ...string) {
	t.Helper()
	var got []string
	for line := range strings.SplitSeq(raw, "\r\n") {
		if line == "" {
			break
		}
		name, value, ok := strings.Cut(line, ":")
		if ok && strings.EqualFold(name, "X-Stage") {
			got = append(got, strings.TrimSpace(value))
		}
	}
	if !slices.Equal(got, want) {
		first, _, _ := strings.Cut(raw, "\r\n")
		t.Errorf("%s X-Stage = %q, want %q", first, got, want)
	}
}

func TestCorrelationMarkerAcrossInviteRetryOnWire(t *testing.T) {
	requireUDPNetworking(t)
	for _, enabled := range []bool{true, false} {
		t.Run(fmt.Sprintf("opt-in=%t", enabled), func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			if enabled {
				ctx = ports.WithLinkMarkers(ctx)
			}
			peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer peer.Close()
			deadline, _ := ctx.Deadline()
			if err := peer.SetReadDeadline(deadline); err != nil {
				t.Fatal(err)
			}
			ex, _ := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port, SipInstanceConfig{
				ID: "caller", DN: "1001", Register: true, RegisterAuth: true, AuthPassword: "fixture-secret",
			})
			if err := ex.executeMakeCall(ctx, "caller", &GraphNode{Number: "4001", SIPHeaders: wireStageHeaders("first", "second")}); err != nil {
				t.Fatal(err)
			}

			first, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
			retransmit, _ := readCorrelationWireRequest(t, peer, sip.INVITE)
			if retransmit.Via().Value() != first.Via().Value() || retransmit.CSeq().SeqNo != first.CSeq().SeqNo {
				t.Fatal("second INVITE was not a retransmission of the first transaction")
			}
			challenge := sip.NewResponseFromRequest(first, sip.StatusUnauthorized, "Unauthorized", nil)
			challenge.AppendHeader(sip.NewHeader("WWW-Authenticate", `Digest realm="loopback", nonce="retry", algorithm=MD5`))
			if _, err := peer.WriteToUDP([]byte(challenge.String()), addr); err != nil {
				t.Fatal(err)
			}
			ack, _ := readCorrelationWireRequest(t, peer, sip.ACK)
			retry, _ := readCorrelationWireRequest(t, peer, sip.INVITE)
			if retry.GetHeader("Authorization") == nil || retry.Via().Value() == first.Via().Value() || retry.CSeq().SeqNo <= first.CSeq().SeqNo {
				t.Fatal("INVITE was not retried in a fresh transaction with credentials")
			}
			busy := sip.NewResponseFromRequest(retry, sip.StatusBusyHere, "Busy Here", nil)
			if _, err := peer.WriteToUDP([]byte(busy.String()), addr); err != nil {
				t.Fatal(err)
			}
			finalAck, _ := readCorrelationWireRequest(t, peer, sip.ACK)

			outboundID := first.CallID().Value()
			for _, request := range []*sip.Request{first, retransmit, retry} {
				assertWireStages(t, request.String(), "first", "second")
				if request.CallID().Value() != outboundID {
					t.Fatal("outbound Call-ID changed within one MakeCall")
				}
				headers := request.GetHeaders(wireCorrelationHeader)
				if enabled && (len(headers) != 1 || headers[0].Value() != outboundID) {
					t.Errorf("expected one marker equal to the outbound Call-ID on each INVITE, got %v", headers)
				}
				if !enabled && len(headers) != 0 {
					t.Errorf("unmarked INVITE acquired correlation headers: %v", headers)
				}
			}
			assertWireStages(t, ack.String())
			assertWireStages(t, finalAck.String())
			if ack.GetHeader(wireCorrelationHeader) != nil || finalAck.GetHeader(wireCorrelationHeader) != nil {
				t.Fatal("correlation marker leaked onto an ACK")
			}
		})
	}
}

func newCorrelationWireExecutor(t *testing.T, ctx context.Context, pbxPort int, configs ...SipInstanceConfig) (*Executor, *TestEventEmitter) {
	t.Helper()
	engine := NewEngine(nil)
	engine.SetContext(ctx)
	events := &TestEventEmitter{}
	engine.SetEventEmitter(events)
	graph := &ExecutionGraph{Instances: make(map[string]*InstanceChain, len(configs))}
	for _, config := range configs {
		config.PBXHost = "127.0.0.1"
		config.PBXPort = strconv.Itoa(pbxPort)
		if config.PBXTransport == "" {
			config.PBXTransport = "udp"
		}
		graph.Instances[config.ID] = &InstanceChain{Config: config}
	}
	t.Cleanup(func() { _ = engine.im.Cleanup() })
	if err := engine.im.CreateInstances(graph); err != nil {
		t.Fatal(err)
	}
	if err := engine.im.StartServing(ctx); err != nil {
		t.Fatal(err)
	}
	return NewExecutor(engine, engine.im), events
}

func readCorrelationWireRequest(t *testing.T, peer *net.UDPConn, method sip.RequestMethod) (*sip.Request, *net.UDPAddr) {
	t.Helper()
	var packet [4096]byte
	n, addr, err := peer.ReadFromUDP(packet[:])
	if err != nil {
		t.Fatalf("read %s: %v", method, err)
	}
	message, err := sip.ParseMessage(packet[:n])
	if err != nil {
		t.Fatal(err)
	}
	request, ok := message.(*sip.Request)
	if !ok || request.Method != method {
		t.Fatalf("expected %s, got %s", method, message)
	}
	return request, addr
}

func TestInitialInviteTraceRejectsAmbiguousCorrelationHeaders(t *testing.T) {
	const token = "12345678-90ab-4def-8123-456789abcdef"
	const header = "X-TeleFlow-Correlation-ID: " + token + "\r\n"
	for _, tc := range []struct {
		name, firstLine, toTag, headers, want string
	}{
		{"unique", "INVITE sip:4002@localhost SIP/2.0", "", "x-teleflow-correlation-id: " + token + "\r\n", token},
		{"duplicate", "INVITE sip:4002@localhost SIP/2.0", "", header + "x-teleflow-correlation-id: " + token + "\r\n", ""},
		{"comma list", "INVITE sip:4002@localhost SIP/2.0", "", "X-TeleFlow-Correlation-ID: " + token + ", " + token + "\r\n", ""},
		{"malformed UUID", "INVITE sip:4002@localhost SIP/2.0", "", "X-TeleFlow-Correlation-ID: 12345678-90ab-4def-8123-456789abcdez\r\n", ""},
		{"re-INVITE", "INVITE sip:4002@localhost SIP/2.0", ";tag=established", header, ""},
		{"uppercase tag", "INVITE sip:4002@localhost SIP/2.0", ";TAG=established", header, ""},
		{"response", "SIP/2.0 180 Ringing", ";tag=early", header, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := tc.firstLine + "\r\nFrom: <sip:1001@localhost>;tag=caller\r\nTo: <sip:4001@localhost>" + tc.toTag + "\r\nCSeq: 1 INVITE\r\n" + tc.headers + "Content-Length: 0\r\n\r\n"
			msg, err := sip.ParseMessage([]byte(raw))
			if err != nil {
				t.Fatal(err)
			}
			var event ActionLogEvent
			WithSIPTraceMessage("received", msg, raw)(&event)
			got, present := event.SIPMessage.Map()["correlationToken"]
			if tc.want == "" && present || tc.want != "" && got != tc.want {
				t.Errorf("correlationToken = %v, want %q (empty means absent)", got, tc.want)
			}
		})
	}
}
