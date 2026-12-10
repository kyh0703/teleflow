package runlog

import (
	"context"
	"fmt"
	"path/filepath"
	app "teleflow/internal/app/runlog"
	"testing"
	"time"
)

func BenchmarkInsertWire(b *testing.B) {
	s, err := Open(filepath.Join(b.TempDir(), "logs.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	s.Start(app.Run{ID: "wire", Kind: "cli", StartedAt: time.Now().UnixMilli(), Outcome: "running"})
	started := time.Now()
	i := int64(0)
	for b.Loop() {
		i++
		callID := fmt.Sprintf("wire-call-%d", i)
		raw := fmt.Sprintf("INVITE sip:200@127.0.0.1 SIP/2.0\r\nVia: SIP/2.0/UDP 127.0.0.1:5060;branch=z9hG4bK-%d\r\nFrom: <sip:100@127.0.0.1>;tag=caller\r\nTo: <sip:200@127.0.0.1>\r\nCall-ID: %s\r\nCSeq: 1 INVITE\r\nAuthorization: Digest private-token\r\nContent-Length: 0\r\n\r\n", i, callID)
		s.Append(app.Entry{RunID: "wire", SIPCallID: callID, Raw: raw, Event: app.Event{Sequence: i, Timestamp: i, Kind: "sip", Level: "info", Source: "sip", Message: "TX INVITE", SIPMessage: map[string]any{"callId": callID, "direction": "sent", "method": "INVITE"}}})
	}
	if err := s.Flush(context.Background()); err != nil {
		b.Fatal(err)
	}
	b.ReportMetric(float64(i)/time.Since(started).Seconds(), "rows/s")
	var n int64
	if err := s.db.QueryRow(`SELECT count(*) FROM raw_messages`).Scan(&n); err != nil || n != i {
		b.Fatalf("raw writes lost: %d/%d %v", n, i, err)
	}
}
