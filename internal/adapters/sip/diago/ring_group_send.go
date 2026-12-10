package diago

import (
	"sync"
	"sync/atomic"
	"time"

	"github.com/emiago/sipgo/sip"
)

type ringGroupSendKey struct {
	instance, callID, branch, fromTag, toTag string
	cseq                                     uint32
	code                                     int
}

type ringGroupSendStamp struct{ sequence, at int64 }

type ringGroupSends struct {
	nextSequence func() int64
	pending      sync.Map
	active       atomic.Int64
}

func ringGroupResponseKey(instance string, res *sip.Response) (ringGroupSendKey, bool) {
	code := res.StatusCode
	if code != sip.StatusRinging && !res.IsSuccess() {
		return ringGroupSendKey{}, false
	}
	cseq := res.CSeq()
	if cseq == nil || cseq.MethodName != sip.INVITE {
		return ringGroupSendKey{}, false
	}
	id, via, from, to := res.CallID(), res.Via(), res.From(), res.To()
	if id == nil || id.Value() == "" || via == nil || from == nil || to == nil {
		return ringGroupSendKey{}, false
	}
	branch, _ := via.Params.Get("branch")
	fromTag, _ := sipTraceTag(from.Params)
	toTag, _ := sipTraceTag(to.Params)
	if branch == "" || fromTag == "" || toTag == "" {
		return ringGroupSendKey{}, false
	}
	return ringGroupSendKey{instance: instance, callID: id.Value(), branch: branch, fromTag: fromTag, toTag: toTag, cseq: cseq.SeqNo, code: code}, true
}

func (s *ringGroupSends) stamp(instance string, msg sip.Message) ringGroupSendStamp {
	if s == nil || s.active.Load() == 0 {
		return ringGroupSendStamp{}
	}
	res, ok := msg.(*sip.Response)
	if !ok {
		return ringGroupSendStamp{}
	}
	key, ok := ringGroupResponseKey(instance, res)
	if !ok {
		return ringGroupSendStamp{}
	}
	value, _ := s.pending.Load(key)
	stamp, _ := value.(ringGroupSendStamp)
	return stamp
}

type ringGroupServerTx struct {
	sip.ServerTransaction
	instance string
	sends    *ringGroupSends
}

func (tx ringGroupServerTx) Respond(res *sip.Response) error {
	if key, ok := ringGroupResponseKey(tx.instance, res); ok {
		stamp := ringGroupSendStamp{sequence: tx.sends.nextSequence(), at: time.Now().UnixMilli()}
		if _, loaded := tx.sends.pending.LoadOrStore(key, stamp); !loaded {
			tx.sends.active.Add(1)
			defer func() {
				tx.sends.pending.Delete(key)
				tx.sends.active.Add(-1)
			}()
		}
	}
	return tx.ServerTransaction.Respond(res)
}
