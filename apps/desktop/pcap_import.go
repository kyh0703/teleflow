package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/pcap"
	"teleflow/internal/adapters/wails/binding"
	"teleflow/internal/app/pcapimport"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/config"
)

const captureByteLimit = 128 << 20

type captureSelection struct {
	mu     sync.Mutex
	token  string
	calls  []pcapimport.Call
	source *os.File
	digest [sha256.Size]byte
	wav    string
	closed bool
}

func (a *App) SelectPCAP() (*pcapimport.Preview, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	app := application.Get()
	if app == nil {
		return nil, errors.New("pcap: unavailable")
	}
	file, err := app.Dialog.OpenFile().SetTitle("Import SIP capture").
		AddFilter("Packet captures (*.pcap, *.pcapng, *.cap)", "*.pcap;*.pcapng;*.cap").PromptForSingleSelection()
	if err != nil {
		return nil, errors.New("pcap: unavailable")
	}
	if file == "" {
		return nil, nil
	}
	return a.previewPCAP(file)
}

func (a *App) previewPCAP(path string) (*pcapimport.Preview, error) {
	selection := &a.captureSelection
	if !selection.mu.TryLock() {
		return nil, errors.New("pcap: unavailable")
	}
	defer selection.mu.Unlock()
	if selection.closed {
		return nil, errors.New("pcap: unavailable")
	}
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("pcap: invalid-file")
	}
	if info.Size() > captureByteLimit {
		return nil, errors.New("pcap: too-large")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errors.New("pcap: unavailable")
	}
	defer func() {
		if selection.source != f {
			f.Close()
		}
	}()
	var analyzer pcapimport.Analyzer
	stats, digest, err := decodePCAP(a.ctx, f, &analyzer)
	if err != nil {
		return nil, err
	}
	preview, err := analyzer.Preview(stats)
	if err != nil {
		return nil, err
	}
	a.clearPCAP()
	preview.Name = filepath.Base(path)
	preview.Token = uuid.NewString()
	selection.token = preview.Token
	selection.calls = make([]pcapimport.Call, len(preview.Calls))
	for i, call := range preview.Calls {
		selection.calls[i] = pcapimport.Call{Steps: call.Steps, FinalCode: call.FinalCode, Blocked: call.Blocked, Audio: call.Audio}
		if call.Audio == "ready" {
			selection.source, selection.digest = f, digest
		}
	}
	return &preview, nil
}

func decodePCAP(ctx context.Context, f *os.File, analyzer *pcapimport.Analyzer) (pcapimport.Stats, [sha256.Size]byte, error) {
	var digest [sha256.Size]byte
	reader := &io.LimitedReader{R: f, N: captureByteLimit + 1}
	hash := sha256.New()
	stats, err := pcap.Decode(ctx, io.TeeReader(reader, hash), analyzer.Observe)
	if reader.N == 0 {
		return stats, digest, errors.New("pcap: too-large")
	}
	if err != nil {
		if errors.Is(err, pcapimport.ErrLimit) {
			return stats, digest, pcapimport.ErrLimit
		}
		return stats, digest, errors.New("pcap: invalid-file")
	}
	hash.Sum(digest[:0])
	return stats, digest, nil
}

func (a *App) PCAPAudio(token string, index int) (pcapimport.Playback, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	selection := &a.captureSelection
	selection.mu.Lock()
	defer selection.mu.Unlock()
	if token == "" || selection.token != token || index < 0 || index >= len(selection.calls) {
		return pcapimport.Playback{}, errors.New("pcap: stale")
	}
	if selection.calls[index].Audio != "ready" || a.recordings == nil {
		return pcapimport.Playback{}, errors.New("pcap: no-audio")
	}
	if _, err := selection.source.Seek(0, io.SeekStart); err != nil {
		return pcapimport.Playback{}, errors.New("pcap: unavailable")
	}
	analyzer := pcapimport.NewPlaybackAnalyzer(index)
	_, digest, err := decodePCAP(a.ctx, selection.source, analyzer)
	if err != nil || digest != selection.digest {
		return pcapimport.Playback{}, errors.New("pcap: stale")
	}
	a.clearPCAPAudio()
	dir, err := config.WorkspaceDir()
	if err != nil {
		return pcapimport.Playback{}, errors.New("pcap: unavailable")
	}
	dir = filepath.Join(dir, "recordings")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return pcapimport.Playback{}, errors.New("pcap: unavailable")
	}
	if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
		return pcapimport.Playback{}, errors.New("pcap: unavailable")
	}
	f, err := os.CreateTemp(dir, "call-*.wav")
	if err != nil {
		return pcapimport.Playback{}, errors.New("pcap: unavailable")
	}
	selection.wav = f.Name()
	track, err := analyzer.WriteWAV(f)
	if errors.Join(err, f.Close()) == nil {
		track.URL = a.recordings.Publish(selection.wav)
		if track.URL != "" {
			return track, nil
		}
	}
	a.clearPCAPAudio()
	return pcapimport.Playback{}, errors.New("pcap: no-audio")
}

func (a *App) clearPCAPAudio() {
	selection := &a.captureSelection
	if selection.wav != "" {
		a.recordings.Revoke(selection.wav)
		if err := os.Remove(selection.wav); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("could not remove temporary capture recording")
		}
		selection.wav = ""
	}
}

func (a *App) clearPCAP() {
	a.clearPCAPAudio()
	selection := &a.captureSelection
	if selection.source != nil {
		selection.source.Close()
		selection.source = nil
	}
	selection.token, selection.calls = "", nil
}

func (a *App) ReleasePCAP(token string) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	selection := &a.captureSelection
	selection.mu.Lock()
	defer selection.mu.Unlock()
	if selection.token == token {
		a.clearPCAP()
	}
}

func (a *App) closePCAP() {
	selection := &a.captureSelection
	selection.mu.Lock()
	defer selection.mu.Unlock()
	selection.closed = true
	a.clearPCAP()
}

func (a *App) CreatePCAPScenario(token string, index int, name string, keepTiming bool) (string, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	selection := &a.captureSelection
	selection.mu.Lock()
	defer selection.mu.Unlock()
	if token == "" || token != selection.token || index < 0 || index >= len(selection.calls) {
		return "", errors.New("pcap: stale")
	}
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 100 || strings.ContainsFunc(name, unicode.IsControl) {
		return "", errors.New("pcap: invalid-name")
	}
	call := selection.calls[index]
	if call.Blocked != "" {
		return "", fmt.Errorf("pcap: %s", call.Blocked)
	}
	flow, err := templates.BuildPCAPScenario(name, call, keepTiming)
	if err != nil {
		return "", errors.New("pcap: unsupported")
	}
	saved, err := a.scenarioRepo.CreateScenarioWithFlowData(a.ctx, "default", flow.Name, flow.FlowData)
	if err != nil {
		return "", errors.New("pcap: unavailable")
	}
	a.clearPCAP()
	return saved.ID, nil
}
