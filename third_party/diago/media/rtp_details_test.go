package media

import (
	"bytes"
	"encoding/json"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/pion/rtcp"
	"github.com/pion/rtp"
	"github.com/stretchr/testify/require"
)

func diagnosticSession() (*RTPSession, *RTPDiagnostics) {
	s := &RTPSession{Sess: &MediaSession{}}
	d := &RTPDiagnostics{localAddr: "127.0.0.1:5000"}
	d.rx.enabled, d.tx.enabled = true, true
	s.diagnostics.Store(d)
	return s, d
}

func decodedDiagnostics(t *testing.T, snapshot map[string]any) map[string]any {
	t.Helper()
	encoded, err := json.Marshal(snapshot)
	require.NoError(t, err)
	var saved map[string]any
	require.NoError(t, json.Unmarshal(encoded, &saved))
	return saved
}

func TestRTPDetailsRepairAcrossWrap(t *testing.T) {
	s, d := diagnosticSession()
	pkt := rtp.Packet{Header: rtp.Header{SSRC: 9}, Payload: bytes.Repeat([]byte{0xff}, 160)}
	receive := func(seq uint16, at int64) {
		pkt.SequenceNumber, pkt.Timestamp = seq, uint32(seq+2)*160
		d.receive(s, &pkt, rtpPCMU, 8000, true, time.UnixMilli(at))
	}
	receive(65534, 1000)
	receive(2, 1080)
	before := d.Snapshot()
	receive(0, 1082)
	receive(0, 1083)
	receive(65535, 1084)
	receive(3, 1100)
	saved := decodedDiagnostics(t, d.Snapshot())
	require.Contains(t, saved, "rxDetails")
	details := saved["rxDetails"].(map[string]any)
	for k, want := range map[string]float64{"gaps": 1, "missing": 1, "late": 2, "duplicates": 1, "wraps": 1, "intervalMs": 16, "meanIntervalMs": 20, "maxIntervalMs": 80, "ptimeMs": 20, "silenceMs": 100} {
		require.Equal(t, want, details[k], k)
	}
	gaps := func(snapshot map[string]any) []any {
		var found []any
		for _, m := range snapshot["markers"].([]any) {
			if m.(map[string]any)["kind"] == "gap" {
				found = append(found, m)
			}
		}
		return found
	}
	require.JSONEq(t, `[{"kind":"gap","side":"rx","seq":1,"at":1060,"durationMs":20,"count":1}]`, string(mustDiagnosticJSON(t, gaps(saved))))
	require.JSONEq(t, `[{"kind":"gap","side":"rx","seq":65535,"at":1020,"durationMs":60,"count":3}]`, string(mustDiagnosticJSON(t, gaps(decodedDiagnostics(t, before)))))
	receive(1, 1110)
	require.Empty(t, gaps(decodedDiagnostics(t, d.Snapshot())))
}

func mustDiagnosticJSON(t *testing.T, data any) []byte {
	t.Helper()
	b, err := json.Marshal(data)
	require.NoError(t, err)
	return b
}

func TestRTPDetailsChangesAndPrivateEvents(t *testing.T) {
	s, d := diagnosticSession()
	pkt := rtp.Packet{Header: rtp.Header{PayloadType: 8, SSRC: 4294967295, SequenceNumber: 400}, Payload: bytes.Repeat([]byte{0xd5}, 80)}
	d.send(s, &pkt, CodecAudioAlaw, nil, time.UnixMilli(1000))
	pkt.PayloadType, pkt.SSRC, pkt.SequenceNumber, pkt.Payload[0] = 0, 0, 0, 4
	d.send(s, &pkt, CodecAudioUlaw, nil, time.UnixMilli(1010))
	pkt.PayloadType, pkt.Payload, pkt.Timestamp = 101, []byte{7, 0x0a, 0, 160}, 3000
	for i := range 5 {
		pkt.SequenceNumber++
		if i >= 2 {
			pkt.Payload[1], pkt.Payload[2], pkt.Payload[3] = 0x8a, 3, 32
		}
		d.send(s, &pkt, CodecTelephoneEvent8000, nil, time.UnixMilli(int64(1020+20*i)))
	}
	saved := decodedDiagnostics(t, d.Snapshot())
	require.Contains(t, saved, "txDetails")
	details := saved["txDetails"].(map[string]any)
	require.Equal(t, float64(0), details["gaps"])
	require.Equal(t, float64(2), details["ptChanges"])
	require.Equal(t, float64(10), details["silenceMs"])
	require.Equal(t, float64(10), details["voiceMs"])
	require.Equal(t, float64(1), saved["dtmfTx"])
	require.JSONEq(t, `[
		{"kind":"silence","side":"tx","seq":400,"at":1000},
		{"kind":"ssrc","side":"tx","seq":0,"at":1010,"from":4294967295,"to":0},
		{"kind":"pt","side":"tx","seq":0,"at":1010,"from":8,"to":0},
		{"kind":"voice","side":"tx","seq":0,"at":1010},
		{"kind":"pt","side":"tx","seq":1,"at":1020,"from":0,"to":101},
		{"kind":"dtmfStart","side":"tx","seq":1,"at":1020},
		{"kind":"dtmfEnd","side":"tx","seq":3,"at":1060,"durationMs":100}
	]`, string(mustDiagnosticJSON(t, saved["markers"])))
}

func TestRTPDetailsUnnegotiatedPacketIsNotMissing(t *testing.T) {
	s, d := diagnosticSession()
	pkt := rtp.Packet{Header: rtp.Header{SSRC: 4}, Payload: bytes.Repeat([]byte{0xff}, 160)}
	for i, pt := range []uint8{0, 119, 0} {
		pkt.SequenceNumber, pkt.PayloadType = uint16(i), pt
		d.receive(s, &pkt, rtpPCMU, 8000, pt == 0, time.UnixMilli(int64(1000+20*i)))
	}
	saved := decodedDiagnostics(t, d.Snapshot())
	require.Equal(t, float64(119), saved["unexpectedPT"])
	require.Equal(t, float64(0), saved["rxPT"])
	details := saved["rxDetails"].(map[string]any)
	require.Equal(t, float64(0), details["missing"])
	require.Equal(t, float64(40), details["silenceMs"])
	require.Equal(t, float64(2), details["ptChanges"])
}

func TestRTPDetailsOnlyCountsDeliveredSenderReports(t *testing.T) {
	local, peer, _ := symmetricRTPSessions(t, false)
	s := NewRTPSession(local)
	defer s.Close()
	d := &RTPDiagnostics{}
	s.SetRTPDiagnostics(d)
	pkt := rtp.Packet{Header: rtp.Header{Version: 2, SSRC: 9, SequenceNumber: 1, Timestamp: 160}, Payload: []byte{0x80}}
	require.NoError(t, s.WriteRTP(&pkt))
	require.NoError(t, s.writeRTCP(time.Now()))
	var packets [1]rtcp.Packet
	n, err := peer.ReadRTCP(make([]byte, RTPBufSize), packets[:])
	require.NoError(t, err)
	require.Equal(t, 1, n)
	sr := packets[0].(*rtcp.SenderReport)
	require.NoError(t, local.rtcpConn.SetWriteDeadline(time.Now().Add(-time.Second)))
	require.ErrorIs(t, s.writeRTCP(time.Now()), os.ErrDeadlineExceeded)
	saved := decodedDiagnostics(t, d.Snapshot())
	report := saved["txDetails"].(map[string]any)["sr"].(map[string]any)
	require.Equal(t, float64(1), report["count"])
	require.Equal(t, float64(sr.RTPTime), report["rtpTime"])
	require.Equal(t, float64(9), report["ssrc"])
}

func TestRTPDetailsRTCPAndBoundedHistory(t *testing.T) {
	s, d := diagnosticSession()
	s.readRTCPPacket(&rtcp.SenderReport{SSRC: 4, PacketCount: 901, OctetCount: 144160, RTPTime: 42424242})
	s.readRTCPPacket(&rtcp.ReceiverReport{SSRC: 4, Reports: []rtcp.ReceptionReport{{FractionLost: 32, TotalLost: 2, Jitter: 17, LastSequenceNumber: 65539}}})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		pkt := rtp.Packet{Header: rtp.Header{SSRC: 4, Marker: true}, Payload: []byte{42}}
		for i := range 1000 {
			pkt.SequenceNumber = uint16(i)
			d.receive(s, &pkt, rtpPCMU, 8000, true, time.UnixMilli(int64(1000+i)))
		}
	}()
	for range 20 {
		mustDiagnosticJSON(t, d.Snapshot())
	}
	wg.Wait()
	saved := decodedDiagnostics(t, d.Snapshot())
	require.Contains(t, saved, "rxDetails")
	details := saved["rxDetails"].(map[string]any)
	sr, rr := details["sr"].(map[string]any), details["rr"].(map[string]any)
	require.Equal(t, float64(901), sr["packets"])
	require.Equal(t, float64(144160), sr["octets"])
	require.Positive(t, sr["at"])
	require.Equal(t, float64(12.5), rr["lossPercent"])
	require.Equal(t, float64(2), rr["lost"])
	require.Equal(t, float64(17), rr["jitter"])
	require.Equal(t, float64(65539), rr["lastSeq"])
	markers := saved["markers"].([]any)
	require.LessOrEqual(t, len(markers), 64)
	require.Equal(t, float64(999), markers[len(markers)-1].(map[string]any)["seq"])
	require.Positive(t, saved["markersDropped"])
}
