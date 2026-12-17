package pcap

import (
	"bytes"
	"net/netip"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"teleflow/internal/app/pcapimport"
)

func TestLocalCaptureRoundTrip(t *testing.T) {
	var r Recorder
	dir := t.TempDir()
	a, b := netip.MustParseAddrPort("192.0.2.1:5060"), netip.MustParseAddrPort("198.51.100.20:5070")
	now := time.Unix(1770000000, 123456000)
	push := func() { r.ObserveUDP(now, a, b, []byte("not captured")) }
	push()
	if r.Enabled() {
		t.Fatal("capture before consent")
	}
	if _, err := r.Start(dir, time.Minute); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Start(dir, time.Minute); err == nil {
		t.Fatal("overlapping writer")
	}
	payload := []byte("SIP/2.0 200 OK\r\n")
	r.ObserveUDP(now, b, a, payload)
	clear(payload)
	src6, dst6 := netip.MustParseAddrPort("[2001:db8::1]:14300"), netip.MustParseAddrPort("[2001:db8::2]:23002")
	r.ObserveUDP(now.Add(20*time.Millisecond), src6, dst6, []byte{0x80, 0, 0x05})
	r.ObserveUDP(now, a, dst6, []byte{1})
	r.ObserveUDP(now, a, b, make([]byte, 65536))
	status := r.Stop()
	push()
	if status.Active || status.Packets != 2 || status.Dropped != 2 || status.Error != "" || status.Bytes <= 24 {
		t.Fatalf("status: %+v", status)
	}
	f, err := os.Open(filepath.Join(dir, status.Name))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() != status.Bytes || info.Mode().Perm()&0077 != 0 {
		t.Fatalf("file: %v %v", info, err)
	}
	var packets []pcapimport.Packet
	_, err = Decode(t.Context(), f, func(packet pcapimport.Packet) error {
		packet.Payload = bytes.Clone(packet.Payload)
		packets = append(packets, packet)
		return nil
	})
	if err != nil || len(packets) != 2 {
		t.Fatalf("decode %+v %v", packets, err)
	}
	p, q := packets[0], packets[1]
	if p.Source != b || p.Destination != a || p.TimestampMS != now.UnixMilli() || string(p.Payload) != "SIP/2.0 200 OK\r\n" || q.Source != src6 || q.Destination != dst6 || q.TimestampMS-p.TimestampMS != 20 || !bytes.Equal(q.Payload, []byte{0x80, 0, 5}) {
		t.Fatalf("incorrect packets: %+v", packets)
	}
}
func TestLocalCaptureConcurrentCutoff(t *testing.T) {
	var r Recorder
	dir := t.TempDir()
	endpoint := netip.MustParseAddrPort("127.0.0.1:30000")
	if _, err := r.Start(dir, time.Minute); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			for range 200 {
				r.ObserveUDP(time.Now(), endpoint, endpoint, []byte{1, 2, 3})
			}
		})
	}
	wg.Go(func() { r.Stop() })
	wg.Wait()
	if r.Enabled() {
		t.Fatal("stop did not drain")
	}
	if _, err := r.Start(dir, time.Minute); err != nil {
		t.Fatal(err)
	}
	if r.Stop().Packets != 0 {
		t.Fatal("previous packets crossed capture boundary")
	}
}
