package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

func openLiveKeys(fd int) (liveKeyReader, error) {
	handle := windows.Handle(fd)
	if err := windows.SetConsoleMode(handle, windows.ENABLE_EXTENDED_FLAGS); err != nil {
		return nil, err
	}
	read := windows.NewLazySystemDLL("kernel32.dll").NewProc("ReadConsoleInputW")
	type inputRecord struct {
		kind, padding     uint16
		down              int32
		repeat, key, scan uint16
		char              uint16
		modifiers         uint32
	}
	var events [32]inputRecord
	return func(buf []byte) (int, error) {
		status, err := windows.WaitForSingleObject(handle, 0)
		if err != nil || status != windows.WAIT_OBJECT_0 {
			return 0, err
		}
		var count uint32
		ok, _, err := read.Call(uintptr(handle), uintptr(unsafe.Pointer(&events[0])), uintptr(min(len(buf), len(events))), uintptr(unsafe.Pointer(&count)))
		if ok == 0 {
			return 0, err
		}
		n := 0
		for _, event := range events[:count] {
			if event.kind == 1 && event.down != 0 && event.char > 0 && event.char < 128 {
				buf[n] = byte(event.char)
				n++
			}
		}
		return n, nil
	}, nil
}

func liveScreen(fd int) (bool, func()) {
	handle := windows.Handle(fd)
	var mode uint32
	if windows.GetConsoleMode(handle, &mode) != nil || windows.SetConsoleMode(handle, mode|windows.ENABLE_VIRTUAL_TERMINAL_PROCESSING|windows.ENABLE_PROCESSED_OUTPUT) != nil {
		return false, nil
	}
	return true, func() { _ = windows.SetConsoleMode(handle, mode) }
}
