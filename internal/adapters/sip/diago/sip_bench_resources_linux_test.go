package diago

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"strconv"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

type sipBenchResourceResult struct {
	GeneratorCPUPercent float64 `json:"generatorCPUPercent"`
	GeneratorPeakRSSMiB float64 `json:"generatorPeakRSSMiB"`
	PBXCPUPercent       float64 `json:"pbxCPUPercent"`
	PBXRSSMiB           float64 `json:"pbxRSSMiB"`
}

type sipBenchResourceSnapshot struct {
	at                  time.Time
	generatorCPUTime    time.Duration
	generatorPeakRSSKiB int64
	pbx                 sipBenchPBXStat
}

type sipBenchResources struct {
	statPath       string
	ticksPerSecond int
	start          sipBenchResourceSnapshot
}

func startSIPBenchResources() (*sipBenchResources, error) {
	pidValue := os.Getenv("TELEFLOW_BENCH_PBX_PID")
	pid, err := strconv.Atoi(pidValue)
	if err != nil || pid <= 0 {
		return nil, fmt.Errorf("invalid TELEFLOW_BENCH_PBX_PID %q: expected a positive integer", pidValue)
	}
	ticksValue := os.Getenv("TELEFLOW_BENCH_CLK_TCK")
	ticksPerSecond, err := strconv.Atoi(ticksValue)
	if err != nil || ticksPerSecond <= 0 {
		return nil, fmt.Errorf("invalid TELEFLOW_BENCH_CLK_TCK %q: expected a positive integer", ticksValue)
	}

	statPath := fmt.Sprintf("/proc/%d/stat", pid)
	start, err := readSIPBenchResourceSnapshot(statPath)
	if err != nil {
		return nil, err
	}
	return &sipBenchResources{statPath: statPath, ticksPerSecond: ticksPerSecond, start: start}, nil
}

func (r *sipBenchResources) finish() (sipBenchResourceResult, error) {
	end, err := readSIPBenchResourceSnapshot(r.statPath)
	if err != nil {
		return sipBenchResourceResult{}, err
	}
	elapsed := end.at.Sub(r.start.at).Seconds()
	if elapsed <= 0 {
		return sipBenchResourceResult{}, errors.New("no elapsed time between SIP benchmark resource snapshots")
	}
	if end.pbx.cpuTicks < r.start.pbx.cpuTicks {
		return sipBenchResourceResult{}, fmt.Errorf("PBX CPU counter decreased for %s", r.statPath)
	}

	generatorCPUSeconds := (end.generatorCPUTime - r.start.generatorCPUTime).Seconds()
	pbxCPUSeconds := float64(end.pbx.cpuTicks-r.start.pbx.cpuTicks) / float64(r.ticksPerSecond)
	return sipBenchResourceResult{
		GeneratorCPUPercent: 100 * generatorCPUSeconds / elapsed,
		GeneratorPeakRSSMiB: float64(end.generatorPeakRSSKiB) / 1024,
		PBXCPUPercent:       100 * pbxCPUSeconds / elapsed,
		PBXRSSMiB:           float64(end.pbx.rssPages) * float64(os.Getpagesize()) / (1 << 20),
	}, nil
}

func readSIPBenchResourceSnapshot(statPath string) (sipBenchResourceSnapshot, error) {
	data, err := os.ReadFile(statPath)
	if err != nil {
		return sipBenchResourceSnapshot{}, fmt.Errorf("read PBX process statistics: %w", err)
	}
	pbx, err := parseSIPBenchPBXStat(data)
	if err != nil {
		return sipBenchResourceSnapshot{}, fmt.Errorf("parse %s: %w", statPath, err)
	}

	var usage unix.Rusage
	if err := unix.Getrusage(unix.RUSAGE_SELF, &usage); err != nil {
		return sipBenchResourceSnapshot{}, fmt.Errorf("read generator resource usage: %w", err)
	}
	return sipBenchResourceSnapshot{
		at:                  time.Now(),
		generatorCPUTime:    time.Duration(usage.Utime.Nano() + usage.Stime.Nano()),
		generatorPeakRSSKiB: int64(usage.Maxrss),
		pbx:                 pbx,
	}, nil
}

type sipBenchPBXStat struct {
	cpuTicks uint64
	rssPages uint64
}

func parseSIPBenchPBXStat(data []byte) (sipBenchPBXStat, error) {
	open, close := bytes.IndexByte(data, '('), bytes.LastIndexByte(data, ')')
	if open < 0 || close <= open {
		return sipBenchPBXStat{}, errors.New("missing process name delimiters")
	}

	const (
		userTimeField   = 14
		systemTimeField = 15
		rssField        = 24
	)
	var stat sipBenchPBXStat
	fieldNumber := 2
	for field := range bytes.FieldsSeq(data[close+1:]) {
		fieldNumber++
		switch fieldNumber {
		case userTimeField, systemTimeField, rssField:
			value, err := strconv.ParseUint(string(field), 10, 64)
			if err != nil {
				return sipBenchPBXStat{}, fmt.Errorf("field %d: %w", fieldNumber, err)
			}
			if fieldNumber == rssField {
				stat.rssPages = value
				return stat, nil
			}
			stat.cpuTicks += value
		}
	}
	return sipBenchPBXStat{}, errors.New("truncated process statistics")
}

func TestParseSIPBenchPBXStat(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, stat string
		want       sipBenchPBXStat
		wantErr    bool
	}{
		{
			name: "spaces and parentheses in command",
			stat: "42 (a (b) c)) S 1 2 3 4 5 6 7 8 9 10 33 17 99 77 20 0 3 0 124 2048 256 4096",
			want: sipBenchPBXStat{cpuTicks: 50, rssPages: 256},
		},
		{
			name:    "truncated fields",
			stat:    "42 (asterisk) S 1 2 3",
			wantErr: true,
		},
		{
			name:    "invalid CPU counter",
			stat:    "42 (asterisk) S 1 2 3 4 5 6 7 8 9 10 invalid 17 99 77 20 0 3 0 124 2048 256 4096",
			wantErr: true,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := parseSIPBenchPBXStat([]byte(tc.stat))
			if tc.wantErr {
				if err == nil {
					t.Fatal("accepted malformed PBX process statistics")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if got != tc.want {
				t.Errorf("parsed PBX stat = %+v, want %+v", got, tc.want)
			}
		})
	}
}
