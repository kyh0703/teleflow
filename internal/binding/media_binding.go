package binding

import (
	"context"
	"fmt"
	"os"

	"github.com/go-audio/wav"
	"github.com/wailsapp/wails/v2/pkg/runtime"

	"teleflow/internal/logbridge"
)

// MediaBinding provides frontend bindings for media operations
type MediaBinding struct {
	ctx context.Context
}

// NewMediaBinding creates a new MediaBinding instance
func NewMediaBinding() *MediaBinding {
	return &MediaBinding{}
}

// SetContext sets the Wails runtime context
func (m *MediaBinding) SetContext(ctx context.Context) {
	m.ctx = ctx
}

// WAVValidationResult represents the result of WAV file validation
type WAVValidationResult struct {
	Valid   bool   `json:"valid"`
	Error   string `json:"error,omitempty"`
	Details string `json:"details,omitempty"`
}

// validateWAVFormat은 WAV 파일 포맷을 검증하는 순수 함수 (Wails runtime 의존성 없음)
func validateWAVFormat(filePath string) *WAVValidationResult {
	f, err := os.Open(filePath)
	if err != nil {
		return &WAVValidationResult{
			Valid: false,
			Error: fmt.Sprintf("Cannot open file: %v", err),
		}
	}
	defer f.Close()

	decoder := wav.NewDecoder(f)
	if !decoder.IsValidFile() {
		return &WAVValidationResult{
			Valid: false,
			Error: "Not a valid WAV file",
		}
	}

	// ReadInfo populates decoder fields (doesn't return error)
	decoder.ReadInfo()

	// Validate 8kHz mono PCM
	if decoder.SampleRate != 8000 {
		return &WAVValidationResult{
			Valid: false,
			Error: fmt.Sprintf("Sample rate must be 8kHz (file is %d Hz)", decoder.SampleRate),
		}
	}

	if decoder.NumChans != 1 {
		return &WAVValidationResult{
			Valid: false,
			Error: fmt.Sprintf("Must be mono (file has %d channels)", decoder.NumChans),
		}
	}

	// PCM format is 1 in WAV spec (WavAudioFormat field)
	if decoder.WavAudioFormat != 1 {
		return &WAVValidationResult{
			Valid: false,
			Error: "Audio format must be PCM",
		}
	}

	return &WAVValidationResult{
		Valid:   true,
		Details: fmt.Sprintf("8kHz mono PCM, %d-bit", decoder.BitDepth),
	}
}

// ValidateWAVFile validates WAV file format for 8kHz mono PCM (Wails binding wrapper)
func (m *MediaBinding) ValidateWAVFile(filePath string) (*WAVValidationResult, error) {
	message := fmt.Sprintf("Validating WAV: %s", filePath)
	logbridge.RuntimeInfo(m.ctx, message)
	result := validateWAVFormat(filePath)
	if result.Valid {
		logbridge.RuntimeInfo(m.ctx, "WAV validation passed")
	}
	return result, nil
}

// SelectWAVFile opens file dialog and validates selection
func (m *MediaBinding) SelectWAVFile() (string, error) {
	logbridge.RuntimeInfo(m.ctx, "Opening WAV file dialog")

	selected, err := runtime.OpenFileDialog(m.ctx, runtime.OpenDialogOptions{
		Title: "Select WAV Audio File",
		Filters: []runtime.FileFilter{
			{
				DisplayName: "WAV Audio (*.wav)",
				Pattern:     "*.wav",
			},
		},
	})

	if err != nil {
		logbridge.RuntimeError(m.ctx, "File dialog error", err)
		return "", err
	}

	if selected == "" {
		// User cancelled
		return "", nil
	}

	// Validate immediately
	result, err := m.ValidateWAVFile(selected)
	if err != nil {
		return "", err
	}

	if !result.Valid {
		warnMessage := fmt.Sprintf("WAV validation failed: %s", result.Error)
		logbridge.RuntimeWarning(m.ctx, warnMessage)
		return "", fmt.Errorf("%s", result.Error)
	}

	successMessage := fmt.Sprintf("Selected valid WAV: %s", selected)
	logbridge.RuntimeInfo(m.ctx, successMessage)
	return selected, nil
}
