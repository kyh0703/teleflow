package diago

import (
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

var wsaPoll = windows.NewLazySystemDLL("ws2_32.dll").NewProc("WSAPoll")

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
