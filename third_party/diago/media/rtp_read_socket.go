package media

import (
	"errors"
	"syscall"
)

func (s *MediaSession) RTPReadSocket() (syscall.RawConn, error) {
	conn, ok := s.rtpConn.(syscall.Conn)
	if !ok {
		return nil, errors.New("RTP connection has no native socket")
	}
	return conn.SyscallConn()
}
