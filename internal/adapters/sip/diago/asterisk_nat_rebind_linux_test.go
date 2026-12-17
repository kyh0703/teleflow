package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/pion/rtp"
	"golang.org/x/sys/unix"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type sipNATRebindResult struct {
	AutoEchoFrames     int  `json:"autoEchoFrames"`
	AutomaticRecovered bool `json:"automaticRecovered"`
	Renegotiated       bool `json:"renegotiated"`
	FinalEchoFrames    int  `json:"finalEchoFrames"`
	Recovered          bool `json:"recovered"`
	AfterLocalRTPPort  int  `json:"afterLocalRtpPort"`
	AfterRemoteRTPPort int  `json:"afterRemoteRtpPort"`
}

func probeAsteriskNATRebind(t *testing.T, ctx context.Context, ex *Executor, events *TestEventEmitter, m *diago.DialogMedia, caller, transport string) sipNATRebindResult {
	t.Helper()
	const (
		frames     = 40
		minMatched = 38
	)
	if transport != "udp" && transport != "tls" {
		t.Fatalf("unsupported NAT rebind transport %q", transport)
	}
	secure := transport == "tls"
	node := &GraphNode{}
	call, selectedMedia := ex.sessions.dialogWithMedia(caller, callIDOrDefault(node))
	if call == nil || m == nil || selectedMedia != m {
		t.Fatal("NAT rebind requires the connected instance's default dialog and media")
	}
	initial := call.DialogSIP()
	if initial == nil || initial.InviteRequest == nil || initial.InviteResponse == nil || initial.InviteRequest.CallID() == nil ||
		initial.InviteRequest.From() == nil || initial.InviteResponse.To() == nil || initial.InviteRequest.CSeq() == nil {
		t.Fatal("NAT rebind cannot identify the initial SIP dialog")
	}
	callID := initial.InviteRequest.CallID().Value()
	fromTag := initial.InviteRequest.From().Params.GetOr("tag", "")
	toTag := initial.InviteResponse.To().Params.GetOr("tag", "")
	cseq := initial.InviteRequest.CSeq().SeqNo
	if callID == "" || fromTag == "" || toTag == "" {
		t.Fatal("NAT rebind requires the initial Call-ID and both dialog tags")
	}

	original := requireNATRebindMedia(t, m, secure)
	auto := os.Getenv("TELEFLOW_TEST_NAT_REBIND_AUTO") == "1"
	locked := os.Getenv("TELEFLOW_TEST_NAT_REBIND_LOCK") == "1"
	if auto && !locked {
		t.Fatal("automatic NAT rebind requires the locked Strict RTP profile")
	}
	if locked {
		for range 4 {
			if matched := measureNATRebindEcho(t, ctx, m, original, "pre-rebind Strict RTP learning", 1190, frames); matched < minMatched {
				t.Fatalf("insufficient pre-rebind echo while waiting for the Strict RTP source lock: %d/%d", matched, frames)
			}
		}
	}
	beforeLocal := original.Laddr
	beforeRemote := original.RTPRemoteAddr()
	var socketCookie uint64
	if auto {
		socketCookie = natRebindSocketCookie(t, original)
	}
	if _, err := fmt.Printf("SIP_NAT_REBIND_READY %s %d %d\n", transport, beforeLocal.Port, beforeRemote.Port); err != nil {
		t.Fatalf("printing NAT rebind readiness: %v", err)
	}
	waitAsteriskNATRebind(t, ctx, transport)

	res := sipNATRebindResult{}
	final := original
	if auto {
		const playbackFrames = 200
		playback, _ := writeAsteriskEchoSignalFrames(t, 510, playbackFrames)
		play := &GraphNode{ID: "nat-rebind-auto-play", FilePath: playback, Data: map[string]any{"autoRecoverRtp": true, "measureRtp": true}}
		wireStart := len(events.GetEventsByName(EventActionLog))
		if err := ex.executePlayAudio(ctx, caller, play); err != nil {
			t.Fatalf("automatic NAT rebind PlayAudio: %v", err)
		}
		var reinvites [2]uint32
		count := 0
		for _, event := range events.GetEventsByName(EventActionLog)[wireStart:] {
			msg, _ := event.Data["sipMessage"].(map[string]any)
			if event.Data["source"] != "sip" || msg["method"] != "INVITE" || msg["messageType"] != "request" || msg["direction"] != "sent" {
				continue
			}
			seq, ok := msg["cseq"].(uint32)
			if !ok || msg["callId"] != callID {
				t.Fatal("unexpected INVITE during automatic NAT rebind recovery")
			}
			if slices.Contains(reinvites[:count], seq) {
				continue
			}
			if count == len(reinvites) {
				t.Fatal("unexpected INVITE during automatic NAT rebind recovery")
			}
			reinvites[count] = seq
			count++
		}
		localTag, remoteTag := fromTag, toTag
		_, inbound := call.(*diago.DialogServerSession)
		if inbound {
			localTag, remoteTag = toTag, fromTag
		}
		if count != len(reinvites) || reinvites[1] != reinvites[0]+1 || (!inbound && reinvites[0] != cseq+1) {
			t.Fatalf("expected exactly two consecutive re-INVITEs during automatic NAT rebind recovery, got %v", reinvites[:count])
		}
		requireAsteriskEchoReinvite(t, events, callID, localTag, remoteTag, reinvites[0], "sendonly", "recvonly", secure)
		requireAsteriskEchoReinvite(t, events, callID, localTag, remoteTag, reinvites[1], "sendrecv", "sendrecv", secure)
		final = requireNATRebindMedia(t, m, secure)
		requireNATRebindSocket(t, beforeLocal, original, final)
		if natRebindSocketCookie(t, final) != socketCookie {
			t.Fatal("automatic NAT rebind replaced the caller RTP socket")
		}
		res.AutoEchoFrames = requireNATRebindPlaybackAudio(t, events, play.ID, caller, callID, fromTag, toTag)
		res.FinalEchoFrames = measureNATRebindEcho(t, ctx, m, final, "independent automatic recovery probe", 2310, frames)
		if res.FinalEchoFrames != frames {
			t.Fatalf("independent automatic recovery probe matched %d/%d frames", res.FinalEchoFrames, frames)
		}
		res.AutomaticRecovered, res.Renegotiated = true, true
	} else {
		res.AutoEchoFrames = measureNATRebindEcho(t, ctx, m, original, "first post-rebind probe", 1510, frames)
		res.FinalEchoFrames = res.AutoEchoFrames
		if res.AutoEchoFrames < minMatched {
			res.FinalEchoFrames = measureNATRebindEcho(t, ctx, m, original, "automatic recovery follow-up", 1710, frames)
		}
		res.AutomaticRecovered = res.FinalEchoFrames >= minMatched
		if !res.AutomaticRecovered {
			if err := ex.executeHold(ctx, caller, node); err != nil {
				t.Fatalf("NAT rebind Hold: %v", err)
			}
			requireAsteriskEchoReinvite(t, events, callID, fromTag, toTag, cseq+1, "sendonly", "recvonly", secure)
			requireNATRebindSocket(t, beforeLocal, original, requireNATRebindMedia(t, m, secure))
			if err := ex.executeRetrieve(ctx, caller, node); err != nil {
				t.Fatalf("NAT rebind Retrieve: %v", err)
			}
			requireAsteriskEchoReinvite(t, events, callID, fromTag, toTag, cseq+2, "sendrecv", "sendrecv", secure)
			final = requireNATRebindMedia(t, m, secure)
			requireNATRebindSocket(t, beforeLocal, original, final)
			res.Renegotiated = true
			measureNATRebindEcho(t, ctx, m, final, "renegotiated warm-up", 1910, 10)
			res.FinalEchoFrames = measureNATRebindEcho(t, ctx, m, final, "renegotiated recovery", 2310, frames)
		}
	}

	afterRemote := final.RTPRemoteAddr()
	if !afterRemote.IP.Equal(beforeRemote.IP) || afterRemote.Port < 10000 || afterRemote.Port > 10099 {
		t.Fatalf("NAT rebind changed the remote endpoint outside the PBX media range: %s -> %s", &beforeRemote, &afterRemote)
	}
	res.AfterLocalRTPPort, res.AfterRemoteRTPPort = final.Laddr.Port, afterRemote.Port
	res.Recovered = res.FinalEchoFrames >= minMatched
	return res
}

func requireNATRebindPlaybackAudio(t *testing.T, events *TestEventEmitter, nodeID, caller, callID, fromTag, toTag string) int {
	t.Helper()
	const minCaptured = 80
	samples := events.GetEventsByName(ports.EventRTPQuality)
	if len(samples) == 0 {
		t.Fatal("missing automatic NAT rebind playback RTP quality sample")
	}
	data := samples[len(samples)-1].Data
	if data["nodeId"] != nodeID || data["instanceId"] != caller || data["sipCallId"] != callID ||
		data["sipFromTag"] != fromTag || data["sipToTag"] != toTag {
		t.Fatal("automatic NAT rebind playback RTP quality sample does not belong to the original dialog")
	}
	audio, hasAudio := data["connectedAudio"].(ports.ConnectedAudioSample)
	quality, hasQuality := data["rtpQuality"].(rtpquality.Sample)
	if !hasAudio || !hasQuality || !audio.G711 || audio.NonSilentPackets < minCaptured || quality.Received < audio.NonSilentPackets {
		t.Fatalf("automatic NAT rebind playback captured %d non-silent G.711 frames (%d RTP packets); want at least %d", audio.NonSilentPackets, quality.Received, minCaptured)
	}
	t.Logf("automatic NAT rebind playback captured %d accepted non-silent G.711 frames", audio.NonSilentPackets)
	return audio.NonSilentPackets
}

func natRebindSocketCookie(t *testing.T, session *media.MediaSession) uint64 {
	t.Helper()
	socket, err := session.RTPReadSocket()
	if err != nil {
		t.Fatalf("accessing caller RTP socket: %v", err)
	}
	var cookie uint64
	var socketErr error
	if err := socket.Control(func(fd uintptr) {
		cookie, socketErr = unix.GetsockoptUint64(int(fd), unix.SOL_SOCKET, unix.SO_COOKIE)
	}); err != nil {
		t.Fatalf("controlling caller RTP socket: %v", err)
	}
	if socketErr != nil {
		t.Fatalf("reading caller RTP socket cookie: %v", socketErr)
	}
	return cookie
}

func waitAsteriskNATRebind(t *testing.T, parent context.Context, transport string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(parent, 6*time.Second)
	defer cancel()
	marker := "/tmp/teleflow-nat-rebind-" + transport
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	for {
		if err := ctx.Err(); err != nil {
			t.Fatalf("waiting for NAT rebind marker %s: %v", marker, err)
		}
		if _, err := os.Stat(marker); err == nil {
			return
		} else if !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("reading NAT rebind marker %s: %v", marker, err)
		}
		select {
		case <-ctx.Done():
		case <-ticker.C:
		}
	}
}

func requireNATRebindMedia(t *testing.T, m *diago.DialogMedia, secure bool) *media.MediaSession {
	t.Helper()
	rtpSession := m.RTPSession()
	if rtpSession == nil || rtpSession.Sess == nil {
		t.Fatal("NAT rebind requires a negotiated RTP session")
	}
	session := rtpSession.Sess
	wantSecureRTP := 0
	if secure {
		wantSecureRTP = 1
	}
	if session.SecureRTP != wantSecureRTP || session.RTPNAT != media.RTPNATSymmetricGuarded {
		t.Fatalf("unexpected NAT rebind media policy: SecureRTP=%d (want %d), RTPNAT=%d", session.SecureRTP, wantSecureRTP, session.RTPNAT)
	}
	return session
}

func requireNATRebindSocket(t *testing.T, before net.UDPAddr, original, current *media.MediaSession) {
	t.Helper()
	if current.Laddr.Port != before.Port || current.Laddr.Zone != before.Zone || !current.Laddr.IP.Equal(before.IP) {
		t.Fatalf("NAT rebind replaced the caller RTP endpoint: %s -> %s", &before, &current.Laddr)
	}
	if err := original.StartRTP(1); err != nil {
		t.Fatalf("original caller RTP socket is no longer usable: %v", err)
	}
}

func measureNATRebindEcho(t *testing.T, ctx context.Context, m *diago.DialogMedia, session *media.MediaSession, phase string, startHz float64, frames int) int {
	t.Helper()
	rtpSession := m.RTPSession()
	if rtpSession == nil || rtpSession.Sess != session {
		t.Fatalf("%s: probe requires the current RTP session", phase)
	}
	const frameSamples = 160
	path, want := writeAsteriskEchoSignalFrames(t, startHz, frames)
	if err := session.StopRTP(2, natRebindWindow(ctx, 1200*time.Millisecond)); err != nil {
		t.Fatalf("%s: setting RTP write deadline: %v", phase, err)
	}
	defer func() {
		if err := session.StartRTP(0); err != nil {
			t.Errorf("%s: clearing RTP deadlines: %v", phase, err)
		}
	}()
	played, err := playAudioFile(ctx, m, path)
	if err != nil {
		t.Fatalf("%s: sending PCMU probe: %v", phase, err)
	}
	if played != int64(frames*frameSamples*2) {
		t.Fatalf("%s: truncated PCMU probe: played %d PCM bytes for %d frames", phase, played, frames)
	}
	if err := session.StopRTP(1, natRebindWindow(ctx, 350*time.Millisecond)); err != nil {
		t.Fatalf("%s: setting RTP read deadline: %v", phase, err)
	}

	buf := make([]byte, media.RTPBufSize)
	var packet rtp.Packet
	matched, next := 0, 0
	for {
		n, err := rtpSession.ReadRTP(buf, &packet)
		if ctxErr := ctx.Err(); ctxErr != nil {
			t.Fatalf("%s: waiting for echoed RTP: %v", phase, ctxErr)
		}
		if err != nil {
			if errors.Is(err, os.ErrDeadlineExceeded) {
				break
			}
			t.Fatalf("%s: reading echoed RTP: %v", phase, err)
		}
		from, ok := session.ReadRTPFromAddr.(*net.UDPAddr)
		if !ok || !from.IP.Equal(session.Raddr.IP) || from.Port < 10000 || from.Port > 10099 {
			t.Fatalf("%s: RTP decoder rejected a datagram or traffic arrived outside the PBX media range: %v", phase, session.ReadRTPFromAddr)
		}
		if n == 0 {
			continue
		}
		if packet.PayloadType != 0 || len(packet.Payload) != frameSamples {
			t.Fatalf("%s: expected %d PCMU samples, got %d bytes with payload type %d", phase, frameSamples, len(packet.Payload), packet.PayloadType)
		}
		for next < len(want) && !pcmuFrameMatchesPCM(packet.Payload, want[next]) {
			next++
		}
		if next == len(want) {
			t.Fatalf("%s: RTP sequence %d is not the next frame in the played PCMU subsequence (%d already matched)", phase, packet.SequenceNumber, matched)
		}
		matched++
		next++
	}
	t.Logf("%s: %d/%d echoed PCMU frames match the probe", phase, matched, frames)
	return matched
}

func natRebindWindow(ctx context.Context, window time.Duration) time.Duration {
	if deadline, ok := ctx.Deadline(); ok {
		return min(window, time.Until(deadline))
	}
	return window
}
