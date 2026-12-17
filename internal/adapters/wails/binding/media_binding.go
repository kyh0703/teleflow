package binding

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/go-audio/wav"
	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/audio"
	"teleflow/internal/adapters/wails/logbridge"
)

const rawPCMFrameBytes = 320 // 20 ms of 8kHz mono signed 16-bit PCM.

// MediaBinding provides frontend bindings for media operations
type MediaBinding struct {
	ctx context.Context
}

// NewMediaBinding creates a new MediaBinding instance
func NewMediaBinding() *MediaBinding {
	return &MediaBinding{}
}

func (m *MediaBinding) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	m.ctx = ctx
	return nil
}

// WAVValidationResult represents the result of audio file validation.
// The name is kept for Wails binding compatibility.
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

	if decoder.BitDepth != 16 {
		return &WAVValidationResult{
			Valid: false,
			Error: fmt.Sprintf("Bit depth must be 16-bit (file is %d-bit)", decoder.BitDepth),
		}
	}

	return &WAVValidationResult{
		Valid:   true,
		Details: fmt.Sprintf("8kHz mono PCM, %d-bit", decoder.BitDepth),
	}
}

// validateRawPCMFormat validates headerless 8kHz mono signed 16-bit PCM.
func validateRawPCMFormat(filePath string) *WAVValidationResult {
	f, err := os.Open(filePath)
	if err != nil {
		return &WAVValidationResult{
			Valid: false,
			Error: fmt.Sprintf("Cannot open file: %v", err),
		}
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil {
		return &WAVValidationResult{
			Valid: false,
			Error: fmt.Sprintf("Cannot inspect file: %v", err),
		}
	}
	if info.IsDir() {
		return &WAVValidationResult{
			Valid: false,
			Error: "Raw PCM path must be a file",
		}
	}
	if info.Size() == 0 {
		return &WAVValidationResult{
			Valid: false,
			Error: "Raw PCM file is empty",
		}
	}
	if info.Size()%rawPCMFrameBytes != 0 {
		return &WAVValidationResult{
			Valid: false,
			Error: fmt.Sprintf("Raw PCM file size must be a multiple of %d bytes (8kHz mono 16-bit 20ms frames)", rawPCMFrameBytes),
		}
	}

	return &WAVValidationResult{
		Valid:   true,
		Details: "8kHz mono signed 16-bit little-endian raw PCM",
	}
}

func validateAudioFormat(filePath string) *WAVValidationResult {
	switch strings.ToLower(filepath.Ext(filePath)) {
	case ".wav":
		return validateWAVFormat(filePath)
	case ".pcm":
		return validateRawPCMFormat(filePath)
	case ".mp3":
		file, err := os.Open(filePath)
		if err != nil {
			return &WAVValidationResult{Error: fmt.Sprintf("Cannot open MP3: %v", err)}
		}
		defer file.Close()
		if _, err := audio.NewMP3PCM(file); err != nil {
			return &WAVValidationResult{Error: fmt.Sprintf("Invalid MP3: %v", err)}
		}
		return &WAVValidationResult{Valid: true, Details: "MP3 decoded to 8 kHz mono 16-bit PCM during playback"}
	default:
		return &WAVValidationResult{
			Valid: false,
			Error: "Unsupported audio file type: use .mp3, .wav or .pcm",
		}
	}
}

func (m *MediaBinding) ValidateWAVFile(filePath string) (*WAVValidationResult, error) {
	message := fmt.Sprintf("Validating audio file: %s", filePath)
	logbridge.RuntimeInfo(m.ctx, message)
	result := validateAudioFormat(filePath)
	if result.Valid {
		logbridge.RuntimeInfo(m.ctx, "Audio validation passed")
	}
	return result, nil
}

// SelectWAVFile opens file dialog and validates selection.
// The name is kept for Wails binding compatibility.
func (m *MediaBinding) SelectWAVFile() (string, error) {
	logbridge.RuntimeInfo(m.ctx, "Opening audio file dialog")

	app := application.Get()
	if app == nil {
		return "", fmt.Errorf("application is not ready")
	}

	selected, err := app.Dialog.OpenFile().
		SetTitle("Select Audio File").
		AddFilter("Audio (*.mp3, *.wav, *.pcm)", "*.mp3;*.wav;*.pcm").
		PromptForSingleSelection()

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
		warnMessage := fmt.Sprintf("Audio validation failed: %s", result.Error)
		logbridge.RuntimeWarning(m.ctx, warnMessage)
		return "", fmt.Errorf("%s", result.Error)
	}

	successMessage := fmt.Sprintf("Selected valid audio file: %s", selected)
	logbridge.RuntimeInfo(m.ctx, successMessage)
	return selected, nil
}
