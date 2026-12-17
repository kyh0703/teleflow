package webrtccheck

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net"
	"net/netip"
	"slices"
	"strings"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"
	"github.com/pion/sdp/v3"
	"github.com/zaf/g711"
)

const (
	loopback          = "127.0.0.1"
	browserToneHz     = 550
	diagoToneHz       = 900
	pcmSampleRate     = 8000
	frameDuration     = 20 * time.Millisecond
	frameSamples      = pcmSampleRate / 50
	minReceivedFrames = 5
)

type DiagoEvidence struct {
	ReceivedToneHz  int    `json:"receivedToneHz"`
	MatchingPackets int    `json:"matchingPackets"`
	SentPackets     int    `json:"sentPackets"`
	ICEScope        string `json:"iceScope"`
}

type peerResult struct {
	evidence DiagoEvidence
	err      error
}

func startPeer(ctx context.Context, config *tls.Config, token string, addresses []string) (addr string, results <-chan peerResult, stop func(), err error) {
	listener, err := net.Listen("tcp4", loopback+":0")
	if err != nil {
		return "", nil, nil, errors.New("could not listen for local SIP WSS")
	}
	log := slog.New(slog.DiscardHandler)
	ua, err := sipgo.NewUA(
		sipgo.WithUserAgent("diago"),
		sipgo.WithUserAgentTransactionLayerOptions(sip.WithTransactionLayerLogger(log)),
		sipgo.WithUserAgentTransportLayerOptions(sip.WithTransportLayerLogger(log)),
	)
	if err != nil {
		_ = listener.Close()
		return "", nil, nil, errors.New("could not create the local SIP user agent")
	}
	stop = func() {
		_ = listener.Close()
		_ = ua.Close()
	}
	server, err := sipgo.NewServer(ua, sipgo.WithServerLogger(log))
	if err != nil {
		stop()
		return "", nil, nil, errors.New("could not create the local SIP server")
	}
	answer := diago.NewDiago(ua, diago.WithServer(server), diago.WithLogger(log), diago.WithTransport(diago.Transport{
		Transport: "wss", BindHost: loopback, BindPort: listener.Addr().(*net.TCPAddr).Port,
		TLSConf: config, TLSURINoSIPS: true,
	}))
	result := make(chan peerResult, 1)
	answer.HandleFunc(func(dialog *diago.DialogServerSession) {
		if callID := dialog.InviteRequest.CallID(); callID == nil || callID.Value() != token {
			_ = dialog.Respond(404, "Not Found", nil)
			return
		}
		evidence, err := checkMedia(ctx, dialog, addresses)
		select {
		case result <- peerResult{evidence, err}:
		case <-ctx.Done():
		}
	})
	go func() {
		if err := server.ServeWSS(tls.NewListener(listener, config)); err != nil && ctx.Err() == nil {
			select {
			case result <- peerResult{err: errors.New("local SIP WSS server stopped before reporting evidence")}:
			case <-ctx.Done():
			}
		}
	}()
	return listener.Addr().String(), result, stop, nil
}

func checkMedia(ctx context.Context, dialog *diago.DialogServerSession, addresses []string) (DiagoEvidence, error) {
	var evidence DiagoEvidence
	selectedIP, err := offeredMediaAddress(dialog.InviteRequest.Body(), addresses)
	if err != nil {
		return evidence, err
	}
	onlySelected := func(addr netip.Addr) bool { return addr == selectedIP }
	session, err := dialog.AnswerWebrtc(diago.AnswerWebrtcOptions{
		Codecs: []media.Codec{media.CodecAudioUlaw},
		WebrtcConfig: media.MediaSessionWebrtcConfig{
			IPFamilies:      []media.ICEIPFamily{media.ICEIPFamilyIPv4},
			CandidateTypes:  []media.ICECandidateType{media.ICECandidateHost},
			IncludeLoopback: true,
			IPFilter:        onlySelected,
			RemoteIPFilter:  onlySelected,
			Timeouts:        media.ICETimeouts{Disconnected: 3 * time.Second, Failed: 4 * time.Second},
		},
	})
	if err != nil {
		return evidence, errors.New("Diago could not answer the WebRTC offer and negotiate ICE/DTLS-SRTP")
	}
	defer session.Close()
	if dialog.LoadState() != sip.DialogStateConfirmed {
		return evidence, fmt.Errorf("Diago did not receive the INVITE ACK")
	}
	selected := session.MediaSession()
	expected := selectedIP.String()
	if selected.Laddr != expected || selected.Raddr != expected {
		return evidence, fmt.Errorf("Diago did not select the authorized same-host IPv4 ICE pair")
	}
	evidence.ICEScope = "same-host-private-ipv4"
	if selectedIP.IsLoopback() {
		evidence.ICEScope = "loopback-ipv4"
	}

	evidence.MatchingPackets, err = readBrowserTone(ctx, session)
	if err != nil {
		return evidence, err
	}
	evidence.ReceivedToneHz = browserToneHz
	evidence.SentPackets, err = sendDiagoTone(ctx, dialog.Context(), session.RTPPacketWriter)
	if err != nil {
		return evidence, err
	}
	if evidence.SentPackets < minReceivedFrames || dialog.LoadState() != sip.DialogStateEnded {
		return evidence, fmt.Errorf("Diago did not finish the audio dialog with BYE")
	}
	return evidence, nil
}

func localMediaAddresses() ([]string, error) {
	current, err := net.InterfaceAddrs()
	if err != nil {
		return nil, errors.New("could not enumerate host addresses for the local fixture")
	}
	addresses := []string{loopback}
	for _, addr := range current {
		prefix, err := netip.ParsePrefix(addr.String())
		if err != nil {
			continue
		}
		ip := prefix.Addr()
		if ip.Is4() && ip.IsPrivate() {
			addresses = append(addresses, ip.String())
		}
	}
	return addresses, nil
}

func offeredMediaAddress(body []byte, addresses []string) (netip.Addr, error) {
	var offer sdp.SessionDescription
	if err := offer.Unmarshal(body); err != nil {
		return netip.Addr{}, fmt.Errorf("invalid Chromium SDP")
	}
	var selected netip.Addr
	for _, stream := range offer.MediaDescriptions {
		for _, attr := range stream.Attributes {
			if attr.Key != "candidate" {
				continue
			}
			fields := strings.Fields(attr.Value)
			if selected.IsValid() || len(fields) < 8 || fields[1] != "1" || !strings.EqualFold(fields[2], "udp") ||
				fields[6] != "typ" || fields[7] != "host" || !slices.Contains(addresses, fields[4]) {
				return netip.Addr{}, fmt.Errorf("expected only one allowlisted IPv4 host UDP candidate")
			}
			selected, _ = netip.ParseAddr(fields[4])
		}
	}
	if !selected.IsValid() {
		return netip.Addr{}, fmt.Errorf("Chromium offered no allowlisted IPv4 host UDP candidate")
	}
	return selected, nil
}

func readBrowserTone(ctx context.Context, session *diago.DialogWebrtc) (int, error) {
	mediaSession := session.MediaSession()
	if err := mediaSession.StopRTP(0, 4500*time.Millisecond); err != nil {
		return 0, errors.New("could not set the browser SRTP read deadline")
	}
	stop := context.AfterFunc(ctx, func() { _ = mediaSession.StopRTP(0, time.Nanosecond) })
	defer stop()
	buf := make([]byte, media.RTPBufSize)
	var packet rtp.Packet
	matched := 0
	for matched < minReceivedFrames {
		if _, err := session.RTPSession().ReadRTP(buf, &packet); err != nil {
			if cause := ctx.Err(); cause != nil {
				return matched, cause
			}
			return matched, fmt.Errorf("could not receive the browser %d Hz PCMU tone (%d matching packets)", browserToneHz, matched)
		}
		if packet.PayloadType == media.CodecAudioUlaw.PayloadType && containsBrowserTone(packet.Payload) {
			matched++
		} else {
			matched = 0
		}
	}
	return matched, nil
}

func containsBrowserTone(payload []byte) bool {
	if len(payload) < frameSamples/2 {
		return false
	}
	var power, q1, q2 float64
	coefficient := 2 * math.Cos(2*math.Pi*browserToneHz/pcmSampleRate)
	for _, sample := range payload {
		x := float64(g711.DecodeUlawFrame(sample))
		power += x * x
		q1, q2 = x+coefficient*q1-q2, q1
	}
	n := float64(len(payload))
	tonePower := q1*q1 + q2*q2 - coefficient*q1*q2
	return power/n > 320*320 && 2*tonePower > 0.65*n*power
}

func sendDiagoTone(ctx, dialogCtx context.Context, writer *media.RTPPacketWriter) (int, error) {
	var payload [frameSamples]byte
	for i := range payload {
		angle := 2 * math.Pi * diagoToneHz * float64(i) / pcmSampleRate
		payload[i] = g711.EncodeUlawFrame(int16(9000 * math.Sin(angle)))
	}
	writer.ClockDisable()
	ticker := time.NewTicker(frameDuration)
	defer ticker.Stop()
	sent := 0
	for {
		select {
		case <-ctx.Done():
			return sent, fmt.Errorf("wait for browser BYE after %d packets: %w", sent, ctx.Err())
		case <-dialogCtx.Done():
			return sent, nil
		case <-ticker.C:
			if _, err := writer.WriteSamples(payload[:], frameSamples, sent == 0, media.CodecAudioUlaw.PayloadType); err != nil {
				if dialogCtx.Err() != nil {
					return sent, nil
				}
				return sent, fmt.Errorf("could not send the Diago %d Hz PCMU tone", diagoToneHz)
			}
			sent++
		}
	}
}
