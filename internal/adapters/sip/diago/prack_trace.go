package diago

import (
	"sync"
	"sync/atomic"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
)

type sipSendTraceKey struct {
	instance, callID, branch, toTag string
	method                          sip.RequestMethod
	cseq, rseq                      uint32
	code                            int
}

type sipSendTrace struct {
	nextSequence func() int64
	sendKey      func(string, sip.Message) (sipSendTraceKey, bool)
	pending      sync.Map
	active       atomic.Int64
}

func prackSendKey(instance string, msg sip.Message) (sipSendTraceKey, bool) {
	key := sipSendTraceKey{instance: instance}
	cseq, id, via, to := msg.CSeq(), msg.CallID(), msg.Via(), msg.To()
	if cseq == nil || id == nil || via == nil || to == nil {
		return key, false
	}
	switch m := msg.(type) {
	case *sip.Request:
		if m.Method != sip.PRACK {
			return key, false
		}
	case *sip.Response:
		if cseq.MethodName != sip.INVITE || (!m.IsSuccess() && !(m.IsProvisional() && diago.Has100rel(m, "Require"))) {
			return key, false
		}
		key.code = m.StatusCode
		key.rseq, _ = diago.ReliableSequence(m)
	default:
		return key, false
	}
	key.callID, key.method, key.cseq = id.Value(), cseq.MethodName, cseq.SeqNo
	key.branch, _ = via.Params.Get("branch")
	key.toTag, _ = sipTraceTag(to.Params)
	return key, key.callID != "" && key.branch != "" && key.toTag != ""
}

func (s *sipSendTrace) begin(instance string, msg sip.Message) func() {
	if s != nil {
		if key, ok := s.sendKey(instance, msg); ok {
			stamp := ringGroupSendStamp{sequence: s.nextSequence(), at: time.Now().UnixMilli()}
			if _, loaded := s.pending.LoadOrStore(key, stamp); !loaded {
				s.active.Add(1)
				return func() {
					s.pending.Delete(key)
					s.active.Add(-1)
				}
			}
		}
	}
	return func() {}
}

func (s *sipSendTrace) stamp(instance string, msg sip.Message) ringGroupSendStamp {
	if s != nil && s.active.Load() != 0 {
		if key, ok := s.sendKey(instance, msg); ok {
			value, _ := s.pending.Load(key)
			stamp, _ := value.(ringGroupSendStamp)
			return stamp
		}
	}
	return ringGroupSendStamp{}
}

type stampedServerTx struct {
	sip.ServerTransaction
	instance string
	sends    *sipSendTrace
}

func (tx stampedServerTx) Respond(res *sip.Response) error {
	defer tx.sends.begin(tx.instance, res)()
	return tx.ServerTransaction.Respond(res)
}
