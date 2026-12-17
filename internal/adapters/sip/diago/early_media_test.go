package diago

import (
	"context"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

type earlyMediaTestEmitter struct {
	TestEventEmitter
	observed chan struct{}
}

func (e *earlyMediaTestEmitter) Emit(name string, data map[string]any) {
	e.TestEventEmitter.Emit(name, data)
	if name == ports.EventEarlyMedia {
		select {
		case e.observed <- struct{}{}:
		default:
		}
	}
}

func TestOutboundEarlyMediaUsesNegotiatedWirePacketsBeforeFinalAnswer(t *testing.T) {
	requireUDPNetworking(t)
	type frame struct {
		pt      uint8
		sample  byte
		foreign bool
	}
	type evidence struct {
		kind  string
		codec string
		pt    int
	}
	for _, tc := range []struct {
		name         string
		disabled     bool
		guarded      bool
		slowResponse bool
		mediaScoped  bool
		frames       []frame
		want         []evidence
	}{
		{
			name: "receives audio and ignores auxiliary and foreign RTP",
			frames: []frame{
				{pt: 8, sample: 0x00, foreign: true},
				{pt: 101, sample: 0x00}, {pt: 13, sample: 0x00},
				{pt: 0, sample: 0xff}, {pt: 0, sample: 0x00}, {pt: 0, sample: 0x00},
			},
			want: []evidence{{"rtp", "PCMU", 0}, {"audio", "PCMU", 0}},
		},
		{
			name:   "silence proves RTP only",
			frames: []frame{{pt: 0, sample: 0x7f}, {pt: 0, sample: 0xff}},
			want:   []evidence{{"rtp", "PCMU", 0}},
		},
		{
			name:         "slow response observer preserves signal time",
			slowResponse: true,
			frames:       []frame{{pt: 0, sample: 0x00}},
			want:         []evidence{{"rtp", "PCMU", 0}, {"audio", "PCMU", 0}},
		},
		{
			name:   "unnegotiated audio payload is not RTP evidence",
			frames: []frame{{pt: 8, sample: 0x00}},
			want:   []evidence{{"mismatch", "PCMA", 8}},
		},
		{
			name:    "guarded same-IP provisional audio proves RTP after latching",
			guarded: true,
			frames:  []frame{{pt: 0, sample: 0x01, foreign: true}, {pt: 0, sample: 0x02, foreign: true}, {pt: 0, sample: 0x03, foreign: true}},
			want:    []evidence{{"rtp", "PCMU", 0}, {"audio", "PCMU", 0}},
		},
		{
			name:    "guarded same-IP probation does not prove early media",
			guarded: true,
			frames:  []frame{{pt: 0, sample: 0x01, foreign: true}, {pt: 0, sample: 0x02, foreign: true}},
		},
		{name: "SDP alone and connected RTP do not prove early media"},
		{
			name:        "audio connection address overrides session address in 183 and 200",
			mediaScoped: true,
			frames:      []frame{{pt: 0, sample: 0x01}},
			want:        []evidence{{"rtp", "PCMU", 0}, {"audio", "PCMU", 0}},
		},
		{name: "early media detection is opt in", disabled: true, frames: []frame{{pt: 0, sample: 0x00}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
			defer cancel()
			emitter := &earlyMediaTestEmitter{observed: make(chan struct{}, 8)}
			var translated *net.UDPConn
			if tc.guarded {
				translated = newNATLoopbackSocket(t)
			}
			transport := diago.WithTransport(diago.Transport{Transport: "udp", BindHost: "127.0.0.1"})
			serverOpts := []diago.DiagoOption{transport}
			if tc.mediaScoped {
				serverOpts = append(serverOpts, diago.WithServerRequestMiddleware(func(next sipgo.RequestHandler) sipgo.RequestHandler {
					return func(req *sip.Request, tx sip.ServerTransaction) {
						next(req, earlyMediaConnectionOverride{tx})
					}
				}))
			}
			server := diago.NewDiago(newSIPInfoTestUA(t), serverOpts...)
			peerErr := make(chan error, 1)
			bodylessObserved, progressObserved := make(chan struct{}), make(chan struct{})
			markBodylessObserved := sync.OnceFunc(func() { close(bodylessObserved) })
			markProgressObserved := sync.OnceFunc(func() { close(progressObserved) })
			if err := server.ServeBackground(ctx, func(dialog *diago.DialogServerSession) {
				if err := dialog.Respond(sip.StatusSessionInProgress, "Session Progress", nil); err != nil {
					peerErr <- err
					return
				}
				select {
				case <-bodylessObserved:
				case <-ctx.Done():
					peerErr <- ctx.Err()
					return
				}
				m, err := dialog.ProgressMedia(diago.ProgressMediaOptions{
					Codecs: []media.Codec{media.CodecAudioUlaw, media.CodecTelephoneEvent8000},
				})
				if err != nil {
					peerErr <- err
					return
				}
				defer m.Close()
				session := m.MediaSession()
				for i, f := range tc.frames {
					pkt := earlyMediaTestPacket(f.pt, uint16(i+1), f.sample)
					if translated != nil && f.foreign {
						var wire []byte
						wire, err = pkt.Marshal()
						if err == nil {
							_, err = translated.WriteToUDP(wire, &session.Raddr)
						}
					} else if f.foreign {
						err = writeForeignEarlyMediaPacket(&session.Raddr, &pkt)
					} else {
						err = session.WriteRTP(&pkt)
					}
					if err != nil {
						peerErr <- err
						return
					}
				}
				for range tc.want {
					select {
					case <-emitter.observed:
					case <-ctx.Done():
						peerErr <- ctx.Err()
						return
					}
				}
				select {
				case <-progressObserved:
				case <-ctx.Done():
					peerErr <- ctx.Err()
					return
				}
				if err := dialog.AnswerEarlyMedia(m, diago.AnswerOptions{}); err != nil {
					peerErr <- err
					return
				}
				connected := earlyMediaTestPacket(0, 100, 0x42)
				if err := session.WriteRTP(&connected); err != nil {
					peerErr <- err
					return
				}
				<-ctx.Done()
			}); err != nil {
				t.Fatal(err)
			}
			client := diago.NewDiago(newSIPInfoTestUA(t), transport)
			if err := client.ServeBackground(ctx, func(*diago.DialogServerSession) {}); err != nil {
				t.Fatal(err)
			}
			dialog, err := client.NewDialog(boundSIPInfoContact(t, server, "udp"), diago.NewDialogOptions{})
			if err != nil {
				t.Fatal(err)
			}
			defer dialog.Close()
			im := &InstanceManager{instances: map[string]*ManagedInstance{
				"caller": {Config: SipInstanceConfig{NATSymmetricRTP: tc.guarded}},
			}}
			ex := NewExecutor(&Engine{emitter: emitter, instanceLogs: map[string]instanceLog{"caller": {label: "Caller"}}}, im)
			node := &GraphNode{}
			ex.sessions.StoreDialog("caller", callIDOrDefault(node), dialog)
			inviteCtx := ctx
			if !tc.disabled {
				inviteCtx = ports.WithEarlyMediaChecks(ctx)
			}
			var progress *sip.Response
			var bodylessTag string
			var progressAt, finalAt int64
			if err := ex.awaitOutboundInviteConnected(inviteCtx, "caller", node, dialog, diago.InviteOptions{
				OnResponse: func(res *sip.Response) error {
					switch res.StatusCode {
					case sip.StatusSessionInProgress:
						if len(res.Body()) == 0 {
							bodylessTag, _ = res.To().Params.Get("tag")
							markBodylessObserved()
							break
						}
						progress, progressAt = res, time.Now().UnixMilli()
						if tc.slowResponse {
							select {
							case <-time.After(2 * time.Millisecond):
							case <-ctx.Done():
								return ctx.Err()
							}
						}
						markProgressObserved()
					case sip.StatusOK:
						finalAt = time.Now().UnixMilli()
					}
					return nil
				},
			}); err != nil {
				select {
				case cause := <-peerErr:
					t.Fatalf("INVITE failed: %v (peer: %v)", err, cause)
				default:
				}
				t.Fatal(err)
			}
			if progress == nil || finalAt < progressAt {
				t.Fatalf("did not receive ordered 183 and final callbacks: progress=%v finalAt=%d", progress != nil, finalAt)
			}
			tag, _ := progress.To().Params.Get("tag")
			if bodylessTag == "" || bodylessTag != tag {
				t.Fatalf("did not receive a bodyless 183 before SDP on the same dialog: %q != %q", bodylessTag, tag)
			}
			logs := negotiatedAudioLogs(t, &emitter.TestEventEmitter)
			if len(logs) != 1 || logs[0]["timestamp"].(int64) < finalAt {
				t.Fatalf("want one selection after the final response, got %v", logs)
			}
			checkNegotiatedAudio(t, logs[0], progress.CallID().Value(), "PCMU", 0, 0)
			m := ex.sessions.dialogMedia("caller", callIDOrDefault(node))
			if m == nil {
				t.Fatal("final answer did not establish media")
			}
			session := m.MediaSession()
			stopRead := context.AfterFunc(ctx, func() { _ = session.StopRTP(1, 0) })
			defer stopRead()
			buf := make([]byte, media.RTPBufSize)
			var packet rtp.Packet
			for packet.SequenceNumber != 100 {
				if _, err := session.ReadRTP(buf, &packet); err != nil {
					t.Fatalf("connected RTP read after stopping early reader: %v", err)
				}
			}
			got := emitter.GetEventsByName(ports.EventEarlyMedia)
			if len(got) != len(tc.want) {
				t.Fatalf("early-media events: got %+v, want %+v", got, tc.want)
			}
			branch, _ := progress.Via().Params.Get("branch")
			toTag, _ := progress.To().Params.Get("tag")
			for i, event := range got {
				d := event.Data
				want := tc.want[i]
				if d["kind"] != want.kind || d["codec"] != want.codec || d["payloadType"] != want.pt {
					t.Errorf("event %d: got %+v, want %+v", i, d, want)
				}
				if d["source"] != "early-media" || d["instanceId"] != "caller" || d["instanceLabel"] != "Caller" ||
					d["callId"] != progress.CallID().Value() || d["branch"] != branch || d["cseq"] != progress.CSeq().SeqNo || d["toTag"] != toTag {
					t.Errorf("event %d not scoped to the provisional response: %+v", i, d)
				}
				signalAt, signalOK := d["signalAt"].(int64)
				at, timestampOK := d["timestamp"].(int64)
				if !signalOK || !timestampOK || signalAt <= 0 || signalAt > progressAt || at < progressAt || at > finalAt {
					t.Errorf("event %d outside the 183/final window: %+v", i, d)
				}
				if _, exposed := d["payload"]; exposed {
					t.Errorf("event %d exposes audio payload", i)
				}
			}
		})
	}
}

type earlyMediaConnectionOverride struct{ sip.ServerTransaction }

func (tx earlyMediaConnectionOverride) Respond(res *sip.Response) error {
	body := string(res.Body())
	if res.CSeq().MethodName != sip.INVITE || body == "" {
		return tx.ServerTransaction.Respond(res)
	}
	lines := strings.Split(body, "\r\n")
	connection := ""
	for i, line := range lines {
		if strings.HasPrefix(line, "c=") {
			connection, lines[i] = line, "c=IN IP4 192.0.2.5"
			break
		}
	}
	for i, line := range lines {
		if strings.HasPrefix(line, "m=audio ") && connection != "" {
			lines[i] = line + "\r\n" + connection
			rewritten := res.Clone()
			rewritten.SetBody([]byte(strings.Join(lines, "\r\n")))
			return tx.ServerTransaction.Respond(rewritten)
		}
	}
	return tx.ServerTransaction.Respond(res)
}

func earlyMediaTestPacket(pt uint8, seq uint16, sample byte) rtp.Packet {
	return rtp.Packet{Header: rtp.Header{Version: 2, PayloadType: pt, SequenceNumber: seq, Timestamp: uint32(seq) * 160, SSRC: 42}, Payload: []byte{sample}}
}

func writeForeignEarlyMediaPacket(dest *net.UDPAddr, packet *rtp.Packet) error {
	conn, err := net.DialUDP("udp4", nil, dest)
	if err != nil {
		return err
	}
	defer conn.Close()
	wire, err := packet.Marshal()
	if err != nil {
		return err
	}
	_, err = conn.Write(wire)
	return err
}
