package binding

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/wailsapp/wails/v3/pkg/application"
	"os"
	"teleflow/internal/adapters/wails/eventemitter"
	"teleflow/internal/app/runlog"
)

type LogBinding struct {
	ctx        context.Context
	service    *runlog.Service
	recordings *eventemitter.Recordings
}

func NewLogBinding(service *runlog.Service, recordings *eventemitter.Recordings) *LogBinding {
	return &LogBinding{ctx: context.Background(), service: service, recordings: recordings}
}
func (b *LogBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	b.ctx = ctx
	return nil
}
func (b *LogBinding) available() error {
	if b.service == nil || b.service.Store == nil {
		return errors.New("run log storage unavailable")
	}
	return nil
}
func (b *LogBinding) ListLogRuns(filter runlog.RunFilter) (runlog.RunPage, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.RunPage{}, err
	}
	return b.service.ListRuns(b.ctx, filter)
}
func (b *LogBinding) GetLogRun(id string) (runlog.RunDetail, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.RunDetail{}, err
	}
	detail, err := b.service.GetRunDetail(b.ctx, id)
	if err != nil {
		return runlog.RunDetail{}, err
	}
	for i := range detail.Recordings {
		rec := &detail.Recordings[i]
		if rec.Path != "" {
			rec.URL = b.recordings.Publish(rec.Path)
			rec.Path = ""
		}
	}
	return detail, nil
}

func (b *LogBinding) DeleteLogRecording(runID, recordingID string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return err
	}
	detail, err := b.service.GetRunDetail(b.ctx, runID)
	if err != nil {
		return err
	}
	for _, rec := range detail.Recordings {
		if rec.ID != recordingID {
			continue
		}
		if err := b.service.DeleteRecording(b.ctx, runID, recordingID); err != nil {
			return err
		}
		b.recordings.Revoke(rec.Path)
		return nil
	}
	return errors.New("recording not found")
}
func (b *LogBinding) QueryLogEvents(runID string, filter runlog.EventFilter) (runlog.EventPage, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.EventPage{}, err
	}
	return b.service.QueryEvents(b.ctx, runID, filter)
}
func (b *LogBinding) GetLogRawMessage(runID string, sequence int64) (string, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return "", err
	}
	return b.service.RawMessage(b.ctx, runID, sequence)
}
func (b *LogBinding) SetLogRunPinned(runID string, pinned bool) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return err
	}
	return b.service.SetPinned(b.ctx, runID, pinned)
}
func (b *LogBinding) DeleteLogRun(runID string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return err
	}
	return b.service.Delete(b.ctx, runID)
}
func (b *LogBinding) ListLogCalls(runID string, filter runlog.CallFilter) (runlog.CallPage, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.CallPage{}, err
	}
	return b.service.ListCalls(b.ctx, runID, filter)
}
func (b *LogBinding) GetLogStorage() (runlog.Storage, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.Storage{}, err
	}
	return b.service.Storage(b.ctx)
}
func (b *LogBinding) SetLogRetention(retention runlog.Retention) (runlog.Storage, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.Storage{}, err
	}
	return b.service.SetRetention(b.ctx, retention)
}
func (b *LogBinding) ClearLogs() error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return err
	}
	return b.service.Clear(b.ctx)
}
func (b *LogBinding) GetLogSeries(runID string) (runlog.Series, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.Series{}, err
	}
	return b.service.Series(b.ctx, runID)
}
func (b *LogBinding) GetLogCallRTP(runID, sipCallID string) ([]runlog.CallRTPPoint, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return nil, err
	}
	return b.service.CallRTP(b.ctx, runID, sipCallID)
}
func (b *LogBinding) SearchLogCalls(search runlog.CallSearch) (runlog.CallHitPage, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.CallHitPage{}, err
	}
	return b.service.SearchCalls(b.ctx, search)
}
func (b *LogBinding) CompareLogCalls(baseRunID, otherRunID string, filter runlog.CompareFilter) (runlog.CallComparison, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return runlog.CallComparison{}, err
	}
	return b.service.CompareCalls(b.ctx, baseRunID, otherRunID, filter)
}
func (b *LogBinding) SaveDiagnostics(report string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if !json.Valid([]byte(report)) {
		return errors.New("invalid diagnostics JSON")
	}
	path, err := application.Get().Dialog.SaveFile().
		SetFilename("teleflow-diagnostics.json").
		AddFilter("JSON (*.json)", "*.json").PromptForSingleSelection()
	if err != nil || path == "" {
		return err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = file.WriteString(report)
	if err = errors.Join(err, file.Close()); err != nil {
		_ = os.Remove(path)
	}
	return err
}

func (b *LogBinding) SaveRecording(url, channel string) error {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if channel != "stereo" && channel != "rx" && channel != "tx" {
		return errors.New("unknown recording channel")
	}
	path, err := application.Get().Dialog.SaveFile().
		SetFilename("teleflow-"+channel+".wav").
		AddFilter("WAV (*.wav)", "*.wav").PromptForSingleSelection()
	if err != nil || path == "" {
		return err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	if err = errors.Join(b.recordings.WriteWAV(url, channel, file), file.Close()); err != nil {
		_ = os.Remove(path)
	}
	return err
}

func (b *LogBinding) ExportLogRun(runID string) (string, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return "", err
	}
	if _, err := b.service.GetRun(b.ctx, runID); err != nil {
		return "", err
	}
	path, err := application.Get().Dialog.SaveFile().SetFilename("teleflow-run-"+runID+".zip").AddFilter("Run logs (*.zip)", "*.zip").PromptForSingleSelection()
	if err != nil || path == "" {
		return "", err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return "", err
	}
	err = errors.Join(b.service.Export(b.ctx, runID, file), file.Close())
	if err != nil {
		return "", err
	}
	return path, nil
}
