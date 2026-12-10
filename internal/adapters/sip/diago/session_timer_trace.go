package diago

import "github.com/emiago/sipgo/sip"

func sessionTimerSendKey(instance string, msg sip.Message) (sipSendTraceKey, bool) {
	key := sipSendTraceKey{instance: instance}
	cseq, callID, via, to := msg.CSeq(), msg.CallID(), msg.Via(), msg.To()
	if cseq == nil || callID == nil || via == nil || to == nil {
		return key, false
	}
	switch cseq.MethodName {
	case sip.INVITE, sip.UPDATE, sip.ACK, sip.BYE:
	default:
		return key, false
	}
	if res, ok := msg.(*sip.Response); ok {
		if res.IsProvisional() {
			return key, false
		}
		key.code = res.StatusCode
	}
	key.callID, key.method, key.cseq = callID.Value(), cseq.MethodName, cseq.SeqNo
	key.branch, _ = via.Params.Get("branch")
	key.toTag, _ = sipTraceTag(to.Params)
	return key, key.callID != "" && key.branch != ""
}
