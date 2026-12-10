//go:build unix

package diago

import "golang.org/x/sys/unix"

func rtpSocketReadable(fd uintptr) (bool, error) {
	fds := [...]unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}
	for {
		n, err := unix.Poll(fds[:], 0)
		if err != unix.EINTR {
			return n > 0, err
		}
	}
}
