package pcap

import (
	"bufio"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"net/netip"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

const MaxCaptureBytes = 128 << 20
const MaxCaptureDuration = 10 * time.Minute

var fileHeader = []byte{0xd4, 0xc3, 0xb2, 0xa1, 2, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 101, 0, 0, 0}

type CaptureStatus struct {
	Name    string `json:"name"`
	Active  bool   `json:"active"`
	Packets int64  `json:"packets"`
	Dropped int64  `json:"dropped"`
	Bytes   int64  `json:"bytes"`
	EndsAt  int64  `json:"endsAt"`
	Error   string `json:"error"`
}

type Recorder struct {
	mu      sync.Mutex
	current atomic.Pointer[captureFile]
}

type captureFile struct {
	name    string
	ends    time.Time
	mu      sync.RWMutex
	stopped bool
	closed  chan struct{}
	queue   chan []byte
	reuse   chan []byte
	packets atomic.Int64
	dropped atomic.Int64
	bytes   atomic.Int64
	err     string
}

func (r *Recorder) Enabled() bool {
	s := r.current.Load()
	return s != nil && !s.isStopped()
}
func (s *captureFile) isStopped() bool { s.mu.RLock(); defer s.mu.RUnlock(); return s.stopped }

func (r *Recorder) Start(dir string, duration time.Duration) (CaptureStatus, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if duration <= 0 || duration > MaxCaptureDuration {
		return CaptureStatus{}, errors.New("invalid capture duration")
	}
	if old := r.current.Load(); old != nil {
		select {
		case <-old.closed:
		default:
			return CaptureStatus{}, errors.New("capture already running")
		}
	}
	name := "teleflow-" + time.Now().Format("20060102-150405") + "-" + rand.Text() + ".pcap"
	path := filepath.Join(dir, name)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return CaptureStatus{}, err
	}
	if _, err = file.Write(fileHeader); err != nil {
		file.Close()
		os.Remove(path)
		return CaptureStatus{}, err
	}
	s := &captureFile{name: name, ends: time.Now().Add(duration), closed: make(chan struct{}), queue: make(chan []byte, 256), reuse: make(chan []byte, 256)}
	s.bytes.Store(int64(len(fileHeader)))
	r.current.Store(s)
	go s.write(file)
	return s.status(), nil
}

func (r *Recorder) Status() CaptureStatus {
	if s := r.current.Load(); s != nil {
		return s.status()
	}
	return CaptureStatus{}
}
func (s *captureFile) status() CaptureStatus {
	status := CaptureStatus{Name: s.name, EndsAt: s.ends.UnixMilli()}
	select {
	case <-s.closed:
		status.Error = s.err
	default:
		status.Active = true
	}
	status.Packets = s.packets.Load()
	status.Bytes = s.bytes.Load()
	status.Dropped = s.dropped.Load()
	return status
}
func (r *Recorder) Stop() CaptureStatus {
	s := r.current.Load()
	if s == nil {
		return CaptureStatus{}
	}
	s.stop()
	<-s.closed
	return s.status()
}
func (s *captureFile) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.stopped {
		s.stopped = true
		close(s.queue)
	}
}

func (s *captureFile) write(file *os.File) {
	timer := time.AfterFunc(time.Until(s.ends), s.stop)
	defer timer.Stop()
	writer := bufio.NewWriterSize(file, 64<<10)
	for record := range s.queue {
		if s.err != "" {
			s.dropped.Add(1)
			continue
		}
		if s.bytes.Load()+int64(len(record)) > MaxCaptureBytes {
			s.err = "limit"
			s.dropped.Add(1)
			s.stop()
			continue
		}
		if _, err := writer.Write(record); err != nil {
			s.err = "write"
			s.dropped.Add(1)
			s.stop()
			continue
		}
		s.bytes.Add(int64(len(record)))
		s.packets.Add(1)
		if cap(record) <= 2048 {
			select {
			case s.reuse <- record[:0]:
			default:
			}
		}
	}
	if err := errors.Join(writer.Flush(), file.Close()); err != nil {
		s.err = "write"
	}
	close(s.reuse)
	for range s.reuse {
	}
	close(s.closed)
}

func (r *Recorder) ObserveUDP(at time.Time, source, destination netip.AddrPort, payload []byte) {
	s := r.current.Load()
	if s == nil {
		return
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.stopped {
		return
	}
	src, dst := source.Addr().Unmap(), destination.Addr().Unmap()
	ipv4 := src.Is4()
	ipSize := 40
	if ipv4 {
		ipSize = 20
	}
	length := ipSize + 8 + len(payload)
	if !src.IsValid() || !dst.IsValid() || ipv4 != dst.Is4() || source.Port() == 0 || destination.Port() == 0 || length > 65535 || len(s.queue) == cap(s.queue) {
		s.dropped.Add(1)
		return
	}
	var record []byte
	if length+16 <= 2048 {
		select {
		case record = <-s.reuse:
		default:
			record = make([]byte, 0, 2048)
		}
		record = record[:length+16]
	} else {
		record = make([]byte, length+16)
	}
	binary.LittleEndian.PutUint32(record, uint32(at.Unix()))
	binary.LittleEndian.PutUint32(record[4:], uint32(at.Nanosecond()/1000))
	binary.LittleEndian.PutUint32(record[8:], uint32(length))
	binary.LittleEndian.PutUint32(record[12:], uint32(length))
	ip := record[16:]
	clear(ip[:ipSize+8])
	udp := ip[ipSize:]
	binary.BigEndian.PutUint16(udp, source.Port())
	binary.BigEndian.PutUint16(udp[2:], destination.Port())
	binary.BigEndian.PutUint16(udp[4:], uint16(len(udp)))
	copy(udp[8:], payload)
	if ipv4 {
		ip[0], ip[8], ip[9] = 0x45, 64, 17
		binary.BigEndian.PutUint16(ip[2:], uint16(length))
		a, b := src.As4(), dst.As4()
		copy(ip[12:16], a[:])
		copy(ip[16:20], b[:])
		binary.BigEndian.PutUint16(ip[10:], checksum(ip[:20], 0))
	} else {
		ip[0], ip[6], ip[7] = 0x60, 17, 64
		binary.BigEndian.PutUint16(ip[4:], uint16(len(udp)))
		a, b := src.As16(), dst.As16()
		copy(ip[8:24], a[:])
		copy(ip[24:40], b[:])
		check := checksum(ip[8:], uint32(len(udp))+17)
		if check == 0 {
			check = 0xffff
		}
		binary.BigEndian.PutUint16(udp[6:], check)
	}
	select {
	case s.queue <- record:
	default:
		s.dropped.Add(1)
	}
}
func checksum(data []byte, sum uint32) uint16 {
	for len(data) >= 2 {
		sum += uint32(binary.BigEndian.Uint16(data))
		data = data[2:]
	}
	if len(data) > 0 {
		sum += uint32(data[0]) << 8
	}
	for sum>>16 != 0 {
		sum = (sum & 0xffff) + (sum >> 16)
	}
	return ^uint16(sum)
}
