package binding

import (
	"context"
	"errors"
	"github.com/wailsapp/wails/v3/pkg/application"
	"os"
	"teleflow/internal/app/runlog"
)

type LogBinding struct {
	ctx     context.Context
	service *runlog.Service
}

func NewLogBinding(service *runlog.Service) *LogBinding {
	return &LogBinding{ctx: context.Background(), service: service}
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
	if err := b.available(); err != nil {
		return runlog.RunPage{}, err
	}
	return b.service.ListRuns(b.ctx, filter)
}
func (b *LogBinding) GetLogRun(id string) (runlog.Run, error) {
	if err := b.available(); err != nil {
		return runlog.Run{}, err
	}
	return b.service.GetRun(b.ctx, id)
}
func (b *LogBinding) QueryLogEvents(runID string, filter runlog.EventFilter) (runlog.EventPage, error) {
	if err := b.available(); err != nil {
		return runlog.EventPage{}, err
	}
	return b.service.QueryEvents(b.ctx, runID, filter)
}
func (b *LogBinding) GetLogRawMessage(runID string, sequence int64) (string, error) {
	if err := b.available(); err != nil {
		return "", err
	}
	return b.service.RawMessage(b.ctx, runID, sequence)
}
func (b *LogBinding) SetLogRunPinned(runID string, pinned bool) error {
	if err := b.available(); err != nil {
		return err
	}
	return b.service.SetPinned(b.ctx, runID, pinned)
}
func (b *LogBinding) DeleteLogRun(runID string) error {
	if err := b.available(); err != nil {
		return err
	}
	return b.service.Delete(b.ctx, runID)
}
func (b *LogBinding) ListLogCalls(runID string, filter runlog.CallFilter) (runlog.CallPage, error) {
	if err := b.available(); err != nil {
		return runlog.CallPage{}, err
	}
	return b.service.ListCalls(b.ctx, runID, filter)
}
func (b *LogBinding) GetLogStorage() (runlog.Storage, error) {
	if err := b.available(); err != nil {
		return runlog.Storage{}, err
	}
	return b.service.Storage(b.ctx)
}
func (b *LogBinding) SetLogRetention(retention runlog.Retention) (runlog.Storage, error) {
	if err := b.available(); err != nil {
		return runlog.Storage{}, err
	}
	return b.service.SetRetention(b.ctx, retention)
}
func (b *LogBinding) ClearLogs() error {
	if err := b.available(); err != nil {
		return err
	}
	return b.service.Clear(b.ctx)
}
func (b *LogBinding) GetLogSeries(runID string) (runlog.Series, error) {
	if err := b.available(); err != nil {
		return runlog.Series{}, err
	}
	return b.service.Series(b.ctx, runID)
}
func (b *LogBinding) SearchLogCalls(search runlog.CallSearch) (runlog.CallHitPage, error) {
	if err := b.available(); err != nil {
		return runlog.CallHitPage{}, err
	}
	return b.service.SearchCalls(b.ctx, search)
}
func (b *LogBinding) CompareLogCalls(baseRunID, otherRunID string, filter runlog.CompareFilter) (runlog.CallComparison, error) {
	if err := b.available(); err != nil {
		return runlog.CallComparison{}, err
	}
	return b.service.CompareCalls(b.ctx, baseRunID, otherRunID, filter)
}
func (b *LogBinding) ExportLogRun(runID string) (string, error) {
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
