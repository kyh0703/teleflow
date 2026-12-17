package audio

import (
	"context"
	"errors"
	"fmt"
	"io"

	diagoaudio "github.com/emiago/diago/audio"
)

type loopingPCM struct {
	ctx    context.Context
	source io.ReadSeeker
	pcm    io.Reader
	mp3    bool
}

func NewLoopingPCM(ctx context.Context, file io.ReadSeeker, mimeType string) (io.Reader, error) {
	loop := &loopingPCM{ctx: ctx, source: file, mp3: mimeType == "audio/mpeg"}
	if !loop.mp3 {
		size, err := file.Seek(0, io.SeekEnd)
		if err != nil {
			return nil, err
		}
		reader, ok := file.(io.ReaderAt)
		if !ok {
			return nil, errors.New("audio loop requires random access")
		}
		section := io.NewSectionReader(reader, 0, size)
		if mimeType == "audio/wav" {
			wav := diagoaudio.NewWavReader(section)
			if err := wav.ReadHeaders(); err != nil {
				return nil, fmt.Errorf("read WAV headers: %w", err)
			}
			if wav.WavAudioFormat != diagoaudio.WavAudioFormatPCM || wav.BitsPerSample != 16 || wav.SampleRate != sampleRate || wav.NumChannels != 1 {
				return nil, errors.New("audio loop requires 16-bit mono 8000 Hz PCM WAV")
			}
			offset, err := section.Seek(0, io.SeekCurrent)
			if err != nil {
				return nil, err
			}
			if int64(wav.DataSize) > size-offset {
				return nil, fmt.Errorf("read WAV data: %w", io.ErrUnexpectedEOF)
			}
			section = io.NewSectionReader(reader, offset, int64(wav.DataSize))
		}
		if section.Size() == 0 || section.Size()%2 != 0 {
			return nil, errors.New("audio loop requires complete 16-bit PCM samples")
		}
		loop.source = section
	}
	return loop, loop.rewind()
}

func (r *loopingPCM) rewind() error {
	if _, err := r.source.Seek(0, io.SeekStart); err != nil {
		return err
	}
	r.pcm = r.source
	if r.mp3 {
		decoder, err := newMP3PCM(r.source, false)
		if err != nil {
			return err
		}
		r.pcm = decoder
	}
	return nil
}

func (r *loopingPCM) Read(p []byte) (int, error) {
	written := 0
	for written < len(p) {
		if err := r.ctx.Err(); err != nil {
			return written, err
		}
		n, err := r.pcm.Read(p[written:])
		written += n
		if err == io.EOF {
			if !r.mp3 {
				section := r.source.(*io.SectionReader)
				pos, _ := section.Seek(0, io.SeekCurrent)
				if pos != section.Size() {
					return written, io.ErrUnexpectedEOF
				}
			}
			err = r.rewind()
		}
		if err != nil {
			return written, err
		}
	}
	return written, nil
}
