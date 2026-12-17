//go:build unix

package diago

import (
	"bytes"
	"errors"
	"os"
	"runtime"
	"strconv"
	"time"

	"golang.org/x/sys/unix"
)

var residentMemory = func() int64 {
	if runtime.GOOS != "linux" {
		return 0
	}
	data, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		return 0
	}
	fields := bytes.Fields(data)
	if len(fields) < 2 {
		return 0
	}
	pages, err := strconv.ParseInt(string(fields[1]), 10, 64)
	if err != nil {
		return 0
	}
	return pages * int64(os.Getpagesize())
}

func DescriptorHeadroom() (limit uint64, available *uint64) {
	var r unix.Rlimit
	if unix.Getrlimit(unix.RLIMIT_NOFILE, &r) != nil || r.Cur > 1<<53-1 {
		return 0, nil
	}
	path := "/dev/fd"
	if runtime.GOOS == "linux" {
		path = "/proc/self/fd"
	}
	dir, err := os.Open(path)
	if errors.Is(err, unix.EMFILE) {
		return r.Cur, new(uint64)
	}
	if err != nil {
		return r.Cur, nil
	}
	defer dir.Close()
	names, err := dir.Readdirnames(-1)
	if err != nil {
		return r.Cur, nil
	}
	self := uint64(dir.Fd())
	free := r.Cur
	for _, name := range names {
		fd, err := strconv.ParseUint(name, 10, 64)
		if err == nil && fd < r.Cur && fd != self {
			free--
		}
	}
	return r.Cur, &free
}

func processUsage() (time.Duration, int64, int64) {
	var usage unix.Rusage
	if unix.Getrusage(unix.RUSAGE_SELF, &usage) != nil {
		return 0, 0, 0
	}
	rss := int64(usage.Maxrss)
	if runtime.GOOS != "darwin" {
		rss *= 1024
	}
	return time.Duration(usage.Utime.Nano() + usage.Stime.Nano()), rss, residentMemory()
}

func rtpSocketReadable(fd uintptr) (bool, error) {
	fds := [...]unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}
	for {
		n, err := unix.Poll(fds[:], 0)
		if err != unix.EINTR {
			return n > 0, err
		}
	}
}
