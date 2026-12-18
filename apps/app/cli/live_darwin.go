package main

import "golang.org/x/sys/unix"

func openLiveKeys(fd int) (liveKeyReader, error) {
	state, err := unix.IoctlGetTermios(fd, unix.TIOCGETA)
	if err != nil {
		return nil, err
	}
	state.Cc[unix.VMIN], state.Cc[unix.VTIME] = 0, 0
	if err := unix.IoctlSetTermios(fd, unix.TIOCSETA, state); err != nil {
		return nil, err
	}
	return func(buf []byte) (int, error) {
		n, err := unix.Read(fd, buf)
		if err == unix.EINTR || err == unix.EAGAIN {
			return 0, nil
		}
		return n, err
	}, nil
}

func liveScreen(int) (bool, func()) {
	return true, nil
}
