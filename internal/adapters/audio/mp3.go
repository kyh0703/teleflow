package audio

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"

	"github.com/gen2brain/mp3"
	"github.com/oov/audio/resampler"
)

const (
	sampleRate   = 8000
	frameSamples = sampleRate / 50
)

type mp3PCM struct {
	decoder  *mp3.Reader
	filter   *resampler.Resampler
	input    []float32
	mono     []float32
	frame    [frameSamples * 2]byte
	pending  []byte
	padFinal bool
}

func NewMP3PCM(src io.Reader) (io.Reader, error) {
	return newMP3PCM(src, true)
}

func newMP3PCM(src io.Reader, padFinal bool) (io.Reader, error) {
	stream := bufio.NewReaderSize(src, 512)
	if err := skipID3(stream); err != nil {
		return nil, fmt.Errorf("read MP3 metadata: %w", err)
	}
	normalizeXingChecksum(stream)
	decoder, err := mp3.NewReader(stream)
	if err != nil {
		return nil, fmt.Errorf("read MP3: %w", err)
	}
	header := decoder.Header()
	if header.Layer != 3 {
		return nil, errors.New("expected MP3 (MPEG Layer III)")
	}
	r := &mp3PCM{decoder: decoder, input: make([]float32, header.Samples*header.Channels), padFinal: padFinal}
	if header.SampleRate != sampleRate {
		r.filter = resampler.NewWithSkipZeros(1, header.SampleRate, sampleRate, 4)
	}
	if err := r.nextFrame(); err != nil {
		if err == io.EOF {
			return nil, errors.New("MP3 contains no audio frames")
		}
		return nil, err
	}
	return r, nil
}

func skipID3(stream *bufio.Reader) error {
	for {
		tag, err := stream.Peek(10)
		if err != nil {
			return err
		}
		if string(tag[:3]) != "ID3" {
			return nil
		}
		size := 0
		for _, b := range tag[6:10] {
			if b >= 128 {
				return mp3.ErrInvalid
			}
			size = size<<7 | int(b)
		}
		if tag[3] == 4 && tag[5]&0x10 != 0 {
			size += 10
		}
		if _, err := stream.Discard(10 + size); err != nil {
			return err
		}
	}
}

func normalizeXingChecksum(stream *bufio.Reader) {
	const (
		ffmpegChecksumBytes = 190
		xingSize            = 8 + 4 + 4 + 100 + 4
		encoderFields       = 34
	)
	frame, _ := stream.Peek(ffmpegChecksumBytes)
	h, err := mp3.ParseHeader(frame)
	if err != nil || h.Layer != 3 || h.Version == 1 && h.Channels == 2 {
		return
	}
	offset := 4 + 17
	if h.Version != 1 && h.Channels == 1 {
		offset = 4 + 9
	}
	encoder := offset + xingSize
	checksum := encoder + encoderFields
	if min(len(frame), h.Length) < checksum+2 {
		return
	}
	if tag := string(frame[offset : offset+4]); tag != "Info" && tag != "Xing" {
		return
	}
	if binary.BigEndian.Uint32(frame[offset+4:]) != 15 {
		return
	}
	if name := string(frame[encoder : encoder+4]); name != "Lavc" && name != "Lavf" {
		return
	}
	var crc uint16
	for _, b := range frame[:checksum] {
		crc = mp3CRCByte(crc, b)
	}
	padded := crc
	for i := checksum; i < ffmpegChecksumBytes; i++ {
		padded = mp3CRCByte(padded, 0)
	}
	if padded == binary.BigEndian.Uint16(frame[checksum:]) {
		binary.BigEndian.PutUint16(frame[checksum:], crc)
	}
}

func mp3CRCByte(crc uint16, b byte) uint16 {
	crc ^= uint16(b)
	for range 8 {
		if crc&1 != 0 {
			crc = crc>>1 ^ 0xa001
		} else {
			crc >>= 1
		}
	}
	return crc
}

func (r *mp3PCM) Read(dst []byte) (int, error) {
	if len(dst) == 0 {
		return 0, nil
	}
	if len(r.pending) == 0 {
		if err := r.nextFrame(); err != nil {
			return 0, err
		}
	}
	n := copy(dst, r.pending)
	r.pending = r.pending[n:]
	return n, nil
}

func (r *mp3PCM) nextFrame() error {
	var out [frameSamples]float32
	written := 0
	for written < len(out) {
		if len(r.mono) == 0 {
			if r.decoder == nil {
				break
			}
			n, err := r.decoder.Read(r.input)
			switch err {
			case nil:
				if r.decoder.Header().Channels == 2 {
					n /= 2
					for i := range n {
						r.input[i] = (r.input[2*i] + r.input[2*i+1]) * 0.5
					}
				}
				r.mono = r.input[:n]
			case io.EOF:
				r.decoder = nil
				if r.filter != nil {
					r.mono = r.input[:r.filter.InputLatency()]
					clear(r.mono)
				}
				continue
			default:
				return fmt.Errorf("decode MP3: %w", err)
			}
		}
		if r.filter == nil {
			n := copy(out[written:], r.mono)
			written += n
			r.mono = r.mono[n:]
		} else {
			read, n := r.filter.ProcessFloat32(0, r.mono, out[written:])
			r.mono = r.mono[read:]
			written += n
		}
	}
	if written == 0 {
		return io.EOF
	}
	for i, sample := range out {
		value := math.Round(float64(sample) * 32768)
		binary.LittleEndian.PutUint16(r.frame[2*i:], uint16(int16(max(-32768, min(32767, value)))))
	}
	if r.padFinal {
		written = len(out)
	}
	r.pending = r.frame[:2*written]
	return nil
}
