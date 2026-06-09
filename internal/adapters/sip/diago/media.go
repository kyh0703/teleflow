package diago

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/emiago/diago"
)

func ensureAudioFileExists(filePath string) error {
	if strings.TrimSpace(filePath) == "" {
		return fmt.Errorf("audio file path is empty")
	}

	if _, err := os.Stat(filePath); err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("audio file not found: %s", filePath)
		}
		return fmt.Errorf("cannot access audio file: %w", err)
	}

	return nil
}

func playbackMimeType(filePath string) string {
	if strings.EqualFold(filepath.Ext(filePath), ".pcm") {
		return "audio/pcm"
	}
	return "audio/wav"
}

func playAudioFile(ctx context.Context, dialog diago.DialogSession, filePath string) (int64, error) {
	file, err := os.Open(filePath)
	if err != nil {
		return 0, fmt.Errorf("failed to open audio file: %w", err)
	}
	defer file.Close()

	pb, err := dialog.Media().PlaybackCreate()
	if err != nil {
		return 0, fmt.Errorf("PlaybackCreate failed: %w", err)
	}

	select {
	case <-ctx.Done():
		return 0, ctx.Err()
	default:
	}

	bytesPlayed, err := pb.Play(file, playbackMimeType(filePath))
	if err != nil {
		return 0, fmt.Errorf("Play failed: %w", err)
	}

	return bytesPlayed, nil
}
