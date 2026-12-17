package binding

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/app/execution/report"
	"teleflow/internal/app/runlog"
)

func (b *LogBinding) ExportIncidentBundle(runID string, recordingIDs []string, choosePCAP bool, locale string) (string, error) {
	WorkspaceGate.RLock()
	defer WorkspaceGate.RUnlock()
	if err := b.available(); err != nil {
		return "", err
	}
	run, err := b.service.GetRun(b.ctx, runID)
	if err != nil {
		return "", err
	}
	if run.Outcome == "running" {
		return "", errors.New("wait for the run to finish before exporting evidence")
	}
	app := application.Get()
	if app == nil {
		return "", errors.New("incident export requires the desktop app")
	}
	var capture string
	if choosePCAP {
		title := "Attach one capture in full, including unmasked credentials and traffic"
		if locale == "ko" {
			title = "인증 정보와 다른 통화가 포함될 수 있는 캡처 원본 전체 첨부"
		}
		capture, err = app.Dialog.OpenFile().SetTitle(title).AddFilter("PCAP, PCAPNG", "*.pcap;*.pcapng").PromptForSingleSelection()
		if err != nil || capture == "" {
			return "", err
		}
	}
	title := "Save incident ZIP"
	if locale == "ko" {
		title = "장애 증거 ZIP 저장"
	}
	if len(recordingIDs) != 0 || choosePCAP {
		if locale == "ko" {
			title += " · 마스킹하지 않은 첨부 파일 포함"
		} else {
			title += " · Includes unmasked attachments"
		}
	}
	name := "teleflow-incident-" + time.UnixMilli(run.StartedAt).Format("20060102-150405") + ".zip"
	dialog := app.Dialog.SaveFile()
	dialog.SetOptions(&application.SaveFileDialogOptions{Title: title, Message: title})
	path, err := dialog.SetFilename(name).AddFilter("ZIP", "*.zip").PromptForSingleSelection()
	if err != nil || path == "" {
		return "", err
	}
	if err := b.saveIncidentBundle(path, runID, recordingIDs, capture, locale); err != nil {
		return "", err
	}
	return path, nil
}

func (b *LogBinding) saveIncidentBundle(path, runID string, recordingIDs []string, capture, locale string) error {
	if !strings.EqualFold(filepath.Ext(path), ".zip") {
		return errors.New("choose a ZIP file name")
	}
	bundle := report.IncidentBundle{RunID: runID, Locale: locale, RecordingIDs: recordingIDs}
	bundle.WriteWAV = func(rec runlog.Recording, dst io.Writer) error {
		return b.recordings.WriteWAV(b.recordings.Publish(rec.Path), "stereo", dst)
	}
	if capture != "" {
		info, err := os.Lstat(capture)
		if err != nil || !info.Mode().IsRegular() {
			return errors.New("select a regular capture file")
		}
		file, err := os.Open(capture)
		if err != nil {
			return errors.New("cannot read the selected capture")
		}
		defer file.Close()
		opened, err := file.Stat()
		if err != nil || !os.SameFile(info, opened) || info.Size() != opened.Size() {
			return errors.New("selected capture changed")
		}
		bundle.Capture = io.NewSectionReader(file, 0, info.Size())
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	err = errors.Join(bundle.Write(b.ctx, b.service.Store, file), file.Close())
	if err != nil {
		return errors.Join(err, os.Remove(path))
	}
	return nil
}
