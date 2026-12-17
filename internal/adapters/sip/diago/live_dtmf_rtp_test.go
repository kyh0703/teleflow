package diago

import (
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/diago/media"
	"github.com/pion/rtp"
)

func TestLiveDTMFRTPDirectionAndRepeatedDigit(t *testing.T) {
	for _, direction := range []string{"inactive", "sendonly", "sendrecv"} {
		t.Run(direction, func(t *testing.T) {
			session, peer := inbandTestMedia(t, media.CodecAudioUlaw, media.CodecTelephoneEvent8000)
			offer := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0 110\r\na=rtpmap:110 telephone-event/8000\r\na=%s\r\n", peer.LocalAddr().(*net.UDPAddr).Port, direction)
			if err := session.Sess.RemoteSDP([]byte(offer), false); err != nil {
				t.Fatal(err)
			}
			_, m := rtpDTMFTestDialog(t, session)
			writer, err := m.AudioWriterDTMF()
			if err != nil {
				t.Fatal(err)
			}
			if direction != "sendrecv" {
				if err := writer.WriteDTMF('3'); err == nil {
					t.Fatal("reported success for a disabled RTP sender")
				}
				return
			}
			if err := peer.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
				t.Fatal(err)
			}
			var buf [1500]byte
			var start uint32
			for i := range 2 {
				if err := writer.WriteDTMF('3'); err != nil {
					t.Fatal(err)
				}
				for {
					n, err := peer.Read(buf[:])
					if err != nil {
						t.Fatal(err)
					}
					var packet rtp.Packet
					if err := packet.Unmarshal(buf[:n]); err != nil {
						t.Fatal(err)
					}
					if !packet.Marker {
						continue
					}
					if packet.PayloadType != 110 || len(packet.Payload) != 4 || packet.Payload[0] != 3 || i > 0 && packet.Timestamp-start < 800 {
						t.Fatalf("missing distinct negotiated event for repeated digit: %+v", packet.Header)
					}
					start = packet.Timestamp
					break
				}
			}
		})
	}
}
