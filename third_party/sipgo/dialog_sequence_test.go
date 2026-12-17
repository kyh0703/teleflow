package sipgo

import (
	"context"
	"sync"
	"testing"

	"github.com/emiago/sipgo/sip"
)

func TestConcurrentDialogRequestSequences(t *testing.T) {
	for _, role := range []string{"client", "server"} {
		t.Run(role, func(t *testing.T) {
			base := endpointTestInvite(t)
			ua := &DialogUA{Client: endpointTestClient("192.0.2.1", nil), ContactHDR: *endpointTestContact("local", "192.0.2.1")}
			var d interface {
				TransactionRequest(context.Context, *sip.Request) (sip.ClientTransaction, error)
				WriteRequest(*sip.Request) error
				CSEQ() uint32
			}
			if role == "client" {
				s := &DialogClientSession{UA: ua}
				s.InviteRequest, s.InviteResponse = base.InviteRequest, base.InviteResponse
				s.Init()
				d = s
			} else {
				s := &DialogServerSession{ua: ua}
				s.InviteRequest, s.InviteResponse = base.InviteRequest, base.InviteResponse
				s.Init()
				d = s
			}
			request := func(method sip.RequestMethod, seq uint32) uint32 {
				req := sip.NewRequest(method, base.InviteRequest.Recipient)
				req.AppendHeader(&sip.CSeqHeader{MethodName: method, SeqNo: seq})
				var err error
				if method == sip.ACK {
					err = d.WriteRequest(req)
				} else {
					_, err = d.TransactionRequest(context.Background(), req)
				}
				if err != nil {
					t.Errorf("%s: %v", method, err)
				}
				return req.CSeq().SeqNo
			}
			const count = 256
			var sequences [count]uint32
			start := make(chan struct{})
			var wg sync.WaitGroup
			for i, method := range []sip.RequestMethod{sip.UPDATE, sip.OPTIONS, sip.INFO, sip.INVITE} {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-start
					for j := i; j < count; j += 4 {
						sequences[j] = request(method, 9000)
					}
				}()
			}
			close(start)
			wg.Wait()
			seen := make(map[uint32]bool, count)
			for _, seq := range sequences {
				if seq < 42 || seq > 41+count || seen[seq] {
					t.Fatalf("duplicate or out-of-range in-dialog CSeq %d", seq)
				}
				seen[seq] = true
			}
			if request(sip.ACK, 43) != 43 || request(sip.CANCEL, 41+count) != 41+count || d.CSEQ() != 41+count || request(sip.BYE, 0) != 42+count {
				t.Fatal("ACK or CANCEL changed the dialog sequence")
			}
		})
	}
}
