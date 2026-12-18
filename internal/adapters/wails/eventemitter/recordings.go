package eventemitter

import (
	"container/list"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/google/uuid"

	"teleflow/internal/config"
)

const (
	recordingPrefix = "/call-audio/"
	maxRecordings   = 4096
	wavHeaderSize   = 44
	wavRate         = 8000
)

var recordingName = regexp.MustCompile(`^call-[0-9]+\.wav$`)

type Recordings struct {
	mu     sync.Mutex
	recent list.List
	byPath map[string]*list.Element
	byURL  map[string]*list.Element
}

type publishedRecording struct {
	path string
	url  string
	info os.FileInfo
}

func (p *publishedRecording) matches(info os.FileInfo) bool {
	return os.SameFile(p.info, info) && p.info.Size() == info.Size() && p.info.ModTime().Equal(info.ModTime())
}

func (r *Recordings) Reset() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.recent.Init()
	r.byPath, r.byURL = nil, nil
}

func (r *Recordings) Publish(path string) string {
	file, info := openRecording(path)
	if file == nil {
		return ""
	}
	file.Close()
	r.mu.Lock()
	defer r.mu.Unlock()
	if prev := r.byPath[path]; prev != nil {
		p := prev.Value.(*publishedRecording)
		if p.matches(info) {
			r.recent.MoveToFront(prev)
			return p.url
		}
		r.remove(prev)
	}
	if r.byPath == nil {
		r.byPath = make(map[string]*list.Element)
		r.byURL = make(map[string]*list.Element)
	}
	if r.recent.Len() == maxRecordings {
		r.remove(r.recent.Back())
	}
	target := recordingPrefix + uuid.NewString() + ".wav"
	e := r.recent.PushFront(&publishedRecording{path: path, url: target, info: info})
	r.byPath[path], r.byURL[target] = e, e
	return target
}

func (r *Recordings) Revoke(path string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if e := r.byPath[path]; e != nil {
		r.remove(e)
	}
}

func (r *Recordings) remove(e *list.Element) {
	p := r.recent.Remove(e).(*publishedRecording)
	delete(r.byPath, p.path)
	delete(r.byURL, p.url)
}

func (r *Recordings) open(target string) (*os.File, os.FileInfo) {
	r.mu.Lock()
	e := r.byURL[target]
	if e == nil {
		r.mu.Unlock()
		return nil, nil
	}
	r.recent.MoveToFront(e)
	p := e.Value.(*publishedRecording)
	r.mu.Unlock()
	file, info := openRecording(p.path)
	if file != nil && !p.matches(info) {
		file.Close()
		return nil, nil
	}
	return file, info
}

func openRecording(path string) (*os.File, os.FileInfo) {
	workspace, err := config.LogDirectory()
	name := filepath.Base(path)
	const dir = "recordings"
	if err != nil || path != filepath.Join(workspace, dir, name) || !recordingName.MatchString(name) {
		return nil, nil
	}
	root, err := os.OpenRoot(workspace)
	if err != nil {
		return nil, nil
	}
	defer root.Close()
	if info, err := root.Lstat(dir); err != nil || !info.IsDir() {
		return nil, nil
	}
	rel := filepath.Join(dir, name)
	info, err := root.Lstat(rel)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= wavHeaderSize || info.Size()%4 != 0 || info.Size()-8 > math.MaxUint32 {
		return nil, nil
	}
	file, err := root.Open(rel)
	if err != nil {
		return nil, nil
	}
	opened, err := file.Stat()
	var header [wavHeaderSize]byte
	if err != nil || !os.SameFile(info, opened) || info.Size() != opened.Size() {
		file.Close()
		return nil, nil
	}
	if _, err := file.ReadAt(header[:], 0); err != nil || header != wavHeader(uint32(info.Size()-wavHeaderSize), 2) {
		file.Close()
		return nil, nil
	}
	return file, opened
}

func wavHeader(size uint32, channels uint16) [wavHeaderSize]byte {
	var h [wavHeaderSize]byte
	le := binary.LittleEndian
	copy(h[:], "RIFF")
	le.PutUint32(h[4:], size+36)
	copy(h[8:], "WAVEfmt ")
	le.PutUint32(h[16:], 16)
	le.PutUint16(h[20:], 1)
	le.PutUint16(h[22:], channels)
	le.PutUint32(h[24:], wavRate)
	le.PutUint32(h[28:], wavRate*2*uint32(channels))
	le.PutUint16(h[32:], 2*channels)
	le.PutUint16(h[34:], 16)
	copy(h[36:], "data")
	le.PutUint32(h[40:], size)
	return h
}

type monoWAV struct {
	file   *os.File
	header [wavHeaderSize]byte
	side   int
}

func (m *monoWAV) ReadAt(dst []byte, off int64) (int, error) {
	n := 0
	if off < wavHeaderSize {
		n = copy(dst, m.header[off:])
		off += int64(n)
	}
	var buf [32 * 1024]byte
	for n < len(dst) {
		pos := off - wavHeaderSize
		skip := int(pos % 2)
		frames := min(len(buf)/4, (len(dst)-n+skip+1)/2)
		if _, err := m.file.ReadAt(buf[:frames*4], wavHeaderSize+pos/2*4); err != nil {
			return n, err
		}
		for i := range frames {
			j := i*4 + m.side
			buf[i*2], buf[i*2+1] = buf[j], buf[j+1]
		}
		copied := copy(dst[n:], buf[skip:frames*2])
		n += copied
		off += int64(copied)
	}
	return n, nil
}

func wavStream(file *os.File, size int64, channel string) *io.SectionReader {
	if channel == "stereo" {
		return io.NewSectionReader(file, 0, size)
	}
	pcm := (size - wavHeaderSize) / 2
	mono := &monoWAV{file: file, header: wavHeader(uint32(pcm), 1)}
	if channel == "tx" {
		mono.side = 2
	}
	return io.NewSectionReader(mono, 0, wavHeaderSize+pcm)
}

func validChannel(channel string) bool {
	return channel == "stereo" || channel == "rx" || channel == "tx"
}

func (r *Recordings) WriteWAV(target, channel string, out io.Writer) error {
	if !validChannel(channel) {
		return os.ErrInvalid
	}
	file, info := r.open(target)
	if file == nil {
		return os.ErrNotExist
	}
	defer file.Close()
	stream := wavStream(file, info.Size(), channel)
	_, err := io.CopyN(out, stream, stream.Size())
	return err
}

type recordingPeaks struct {
	RX       []float64 `json:"rx"`
	TX       []float64 `json:"tx"`
	Duration float64   `json:"duration"`
}

func readPeaks(ctx context.Context, file *os.File, size int64) (recordingPeaks, error) {
	frames := (size - wavHeaderSize) / 4
	bins := min(frames, 1024)
	peaks := recordingPeaks{RX: make([]float64, bins), TX: make([]float64, bins), Duration: float64(frames) / wavRate}
	var buf [32 * 1024]byte
	for start := int64(0); start < frames; {
		if err := ctx.Err(); err != nil {
			return recordingPeaks{}, err
		}
		count := min(frames-start, int64(len(buf)/4))
		if _, err := file.ReadAt(buf[:count*4], wavHeaderSize+start*4); err != nil {
			return recordingPeaks{}, err
		}
		for i := range count {
			bin := (start + i) * bins / frames
			rx := int16(binary.LittleEndian.Uint16(buf[i*4:]))
			tx := int16(binary.LittleEndian.Uint16(buf[i*4+2:]))
			peaks.RX[bin] = max(peaks.RX[bin], math.Abs(float64(rx))/32768)
			peaks.TX[bin] = max(peaks.TX[bin], math.Abs(float64(tx))/32768)
		}
		start += count
	}
	return peaks, nil
}

type recordingResponse struct{ http.ResponseWriter }

func (w recordingResponse) WriteHeader(status int) {
	w.Header().Set("Cache-Control", "no-store")
	w.ResponseWriter.WriteHeader(status)
}

func (r *Recordings) Assets(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if !strings.HasPrefix(req.URL.Path, recordingPrefix) {
			next.ServeHTTP(w, req)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if req.Method != http.MethodGet && req.Method != http.MethodHead {
			http.NotFound(w, req)
			return
		}
		file, info := r.open(req.URL.Path)
		if file == nil {
			http.NotFound(w, req)
			return
		}
		defer file.Close()
		q, err := url.ParseQuery(req.URL.RawQuery)
		channel := "stereo"
		if q.Has("channel") {
			channel = q.Get("channel")
		}
		if err != nil || !validChannel(channel) || !validRecordingQuery(q) {
			http.Error(w, "invalid recording options", http.StatusBadRequest)
			return
		}
		if q.Get("peaks") == "1" {
			w.Header().Set("Content-Type", "application/json")
			if req.Method == http.MethodHead {
				return
			}
			peaks, err := readPeaks(req.Context(), file, info.Size())
			if err != nil {
				http.Error(w, "cannot read recording", http.StatusInternalServerError)
				return
			}
			json.NewEncoder(w).Encode(peaks)
			return
		}
		name := "recording-" + channel + ".wav"
		if q.Get("download") == "1" {
			w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
		}
		w.Header().Set("Content-Type", "audio/wav")
		http.ServeContent(recordingResponse{w}, req, name, info.ModTime(), wavStream(file, info.Size(), channel))
	})
}

func validRecordingQuery(q url.Values) bool {
	for key, values := range q {
		if len(values) != 1 {
			return false
		}
		switch key {
		case "channel":
		case "download", "peaks":
			if values[0] != "0" && values[0] != "1" {
				return false
			}
		default:
			return false
		}
	}
	return true
}
