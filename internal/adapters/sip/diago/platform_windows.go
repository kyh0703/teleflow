package diago

import (
	"runtime"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var wsaPoll = windows.NewLazySystemDLL("ws2_32.dll").NewProc("WSAPoll")

var processMemory = windows.NewLazySystemDLL("kernel32.dll").NewProc("K32GetProcessMemoryInfo")

func DescriptorHeadroom() (limit uint64, available *uint64) {
	return 0, nil
}

func processUsage() (time.Duration, int64, int64) {
	var created, exited, kernel, user windows.Filetime
	handle := windows.CurrentProcess()
	if windows.GetProcessTimes(handle, &created, &exited, &kernel, &user) != nil {
		return 0, 0, 0
	}
	var counters struct {
		size, faults   uint32
		peak, resident uintptr
		other          [6]uintptr
	}
	counters.size = uint32(unsafe.Sizeof(counters))
	ok, _, _ := processMemory.Call(uintptr(handle), uintptr(unsafe.Pointer(&counters)), uintptr(counters.size))
	if ok == 0 {
		return 0, 0, 0
	}
	ticks := (uint64(user.HighDateTime)<<32 | uint64(user.LowDateTime)) + (uint64(kernel.HighDateTime)<<32 | uint64(kernel.LowDateTime))
	return time.Duration(ticks * 100), int64(counters.peak), int64(counters.resident)
}

func rtpSocketReadable(fd uintptr) (bool, error) {
	const pollReadNormal = 0x0100
	pfd := struct {
		fd      windows.Handle
		events  int16
		revents int16
	}{fd: windows.Handle(fd), events: pollReadNormal}
	n, _, err := wsaPoll.Call(uintptr(unsafe.Pointer(&pfd)), 1, 0)
	runtime.KeepAlive(&pfd)
	if int32(n) < 0 {
		return false, err
	}
	return n != 0, nil
}
