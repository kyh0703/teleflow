package diago

import (
	"context"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/pion/rtp"
)

func TestRTPDTMFUsesNegotiatedPayloadTypes(t *testing.T) {
	for _, tc := range []struct {
		name    string
		offered bool
		sendPT  uint8
		recvPT  uint8
	}{
		{"default", false, 101, 101},
		{"remote-offer", false, 110, 110},
		{"remote-answer", true, 110, 101},
	} {
		t.Run(tc.name, func(t *testing.T) {
			session, peer := rtpWithRemoteTelephoneEvent(t, tc.sendPT, tc.offered)
			dialog, m := rtpDTMFTestDialog(t, session)
			ex, _ := newTestExecutor(t)
			node := &GraphNode{Digits: "#"}
			ex.sessions.StoreDialog("local", callIDOrDefault(node), dialog)
			ex.sessions.setDialogMedia("local", callIDOrDefault(node), dialog, m)
			if err := ex.executeSendDTMF(t.Context(), "local", node); err != nil {
				t.Fatal(err)
			}
			if err := peer.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
				t.Fatal(err)
			}
			var buf [1500]byte
			for i, event := range media.RTPDTMFEncode8000('#') {
				n, err := peer.Read(buf[:])
				if err != nil {
					t.Fatal(err)
				}
				var packet rtp.Packet
				if err := packet.Unmarshal(buf[:n]); err != nil {
					t.Fatal(err)
				}
				var actual media.DTMFEvent
				if err := media.DTMFDecode(packet.Payload, &actual); err != nil {
					t.Fatal(err)
				}
				if packet.PayloadType != tc.sendPT || actual != event || packet.Marker != (i == 0) {
					t.Fatalf("packet %d: PT %d, marker %v, event %+v; want PT %d and event %+v", i, packet.PayloadType, packet.Marker, actual, tc.sendPT, event)
				}
			}

			writeRTPDTMFTestDigit(t, peer, 111, '5', 1, 160)
			writeRTPDTMFTestDigit(t, peer, tc.recvPT, '9', 8, 1280)
			ctx, cancel := context.WithTimeout(t.Context(), 150*time.Millisecond)
			defer cancel()
			got, err := receiveRTPEventDTMF(ctx, m, "")
			if err != nil || got != '9' {
				t.Fatalf("receive PT %d: got %q (%v), want '9'", tc.recvPT, got, err)
			}
		})
	}
}

func TestRTPDTMFRejectsAudioOnlyNegotiation(t *testing.T) {
	session, _ := rtpWithRemoteTelephoneEvent(t, 0, false)
	dialog, m := rtpDTMFTestDialog(t, session)
	ex, _ := newTestExecutor(t)
	node := &GraphNode{Digits: "1"}
	ex.sessions.StoreDialog("local", callIDOrDefault(node), dialog)
	ex.sessions.setDialogMedia("local", callIDOrDefault(node), dialog, m)
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	if err := ex.executeSendDTMF(ctx, "local", node); err == nil || !strings.Contains(err.Error(), "telephone-event/8000") {
		t.Errorf("sending without telephone-event: %v", err)
	}
	if _, err := receiveRTPEventDTMF(ctx, m, "1"); err == nil || !strings.Contains(err.Error(), "telephone-event/8000") {
		t.Errorf("receiving without telephone-event: %v", err)
	}
}

func rtpWithRemoteTelephoneEvent(t *testing.T, pt uint8, offered bool) (*media.RTPSession, *net.UDPConn) {
	t.Helper()
	session, peer := inbandTestMedia(t, media.CodecAudioUlaw, media.CodecTelephoneEvent8000)
	sdp := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0", peer.LocalAddr().(*net.UDPAddr).Port)
	if pt != 0 {
		sdp += fmt.Sprintf(" %d\r\na=rtpmap:%d telephone-event/8000\r\na=fmtp:%d 0-15", pt, pt, pt)
	}
	if err := session.Sess.RemoteSDP([]byte(sdp+"\r\n"), offered); err != nil {
		t.Fatal(err)
	}
	return session, peer
}

func rtpDTMFTestDialog(t *testing.T, session *media.RTPSession) (*diago.DialogClientSession, *diago.DialogMedia) {
	t.Helper()
	dialog := &diago.DialogClientSession{DialogClientSession: &sipgo.DialogClientSession{}}
	writer := media.NewRTPPacketWriterSession(session)
	t.Cleanup(writer.ClockDisable)
	m := &diago.DialogMedia{}
	m.InitMediaSession(session.Sess, media.NewRTPPacketReaderSession(session), writer)
	return dialog, m
}

func writeRTPDTMFTestDigit(t *testing.T, peer *net.UDPConn, pt uint8, digit rune, seq uint16, timestamp uint32) {
	t.Helper()
	for i, event := range media.RTPDTMFEncode8000(digit) {
		packet := rtp.Packet{Header: rtp.Header{Version: 2, PayloadType: pt, SequenceNumber: seq + uint16(i), Timestamp: timestamp, SSRC: 5, Marker: i == 0}, Payload: media.DTMFEncode(event)}
		wire, err := packet.Marshal()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := peer.Write(wire); err != nil {
			t.Fatal(err)
		}
	}
}
