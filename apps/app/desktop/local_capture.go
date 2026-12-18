package main

import (
	"errors"
	"os"
	"path/filepath"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"teleflow/internal/adapters/pcap"
	"teleflow/internal/adapters/wails/binding"
	"teleflow/internal/app/entitlement"
	"teleflow/internal/app/pcapimport"
	"teleflow/internal/config"
)

var errLocalCapture = errors.New("local packet capture unavailable")

func captureDirectory() (string, error) {
	root, err := config.WorkspaceDir()
	if err != nil {
		return "", errLocalCapture
	}
	dir := filepath.Join(root, "captures")
	if err := os.Mkdir(dir, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return "", errLocalCapture
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return "", errLocalCapture
	}
	return dir, nil
}

func (a *App) StartLocalPCAP(seconds int, approved bool) (pcap.CaptureStatus, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	if !approved || seconds < 1 || seconds > int(pcap.MaxCaptureDuration/time.Second) {
		return pcap.CaptureStatus{}, errLocalCapture
	}
	if err := entitlement.CheckRun(a.ctx); err != nil {
		return pcap.CaptureStatus{}, err
	}
	dir, err := captureDirectory()
	if err != nil {
		return pcap.CaptureStatus{}, err
	}
	status, err := a.localPackets.Start(dir, time.Duration(seconds)*time.Second)
	if err != nil {
		return pcap.CaptureStatus{}, errLocalCapture
	}
	return status, nil
}
func (a *App) StopLocalPCAP() pcap.CaptureStatus {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.localPackets.Stop()
}
func (a *App) LocalPCAPStatus() pcap.CaptureStatus {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	return a.localPackets.Status()
}
func (a *App) OpenLocalPCAPFolder() error {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	dir, err := captureDirectory()
	if err != nil {
		return err
	}
	return application.Get().Browser.OpenFile(dir)
}
func (a *App) PreviewSavedPCAP() (*pcapimport.Preview, error) {
	binding.WorkspaceGate.RLock()
	defer binding.WorkspaceGate.RUnlock()
	status := a.localPackets.Status()
	if status.Active || status.Name == "" || status.Error == "write" {
		return nil, errLocalCapture
	}
	dir, err := captureDirectory()
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, status.Name)
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() != status.Bytes {
		return nil, errLocalCapture
	}
	return a.previewPCAP(path)
}
