package pcapimport

import (
	"crypto/sha256"
	"strings"

	"github.com/emiago/sipgo/sip"
)

type cancelKey struct {
	branch string
	digest [sha256.Size]byte
}

func requestKey(req *sip.Request, obs observation) cancelKey {
	via := ""
	if v := req.Via(); v != nil {
		via = v.Transport + "/" + v.SentBy()
	}
	identity := strings.Join([]string{req.Recipient.String(), req.From().Address.String(), obs.from, req.To().Address.String(), obs.to, via}, "\x00")
	return cancelKey{obs.branch, sha256.Sum256([]byte(identity))}
}

func (l *leg) matchesCancelledInvite(s Signal, obs observation) bool {
	return s.Caller == (s.Code == 0) && s.CSeq == l.initial && l.inviteKey.branch == obs.branch && l.callerTag == obs.from
}

func (l *leg) observeCancel(s Signal, obs observation, msg sip.Message) {
	if l.answered || l.challenge != nil || s.Code == 0 && l.FinalCode != 0 {
		l.Blocked = "cancel-race"
		return
	}
	if !l.matchesCancelledInvite(s, obs) {
		l.Blocked = "invalid"
		return
	}
	if s.Code == 0 {
		if l.pending == nil || requestKey(msg.(*sip.Request), obs) != l.inviteKey {
			l.Blocked = "invalid"
			return
		}
		l.cancel = &s
		return
	}
	if l.cancel == nil {
		l.Blocked = "cancelled"
	} else if s.Code == sip.StatusOK {
		l.cancelOK = true
	} else if s.Code >= 200 {
		l.Blocked = "cancel-race"
	}
}

func (l *leg) cancelFinal(s Signal, obs observation) {
	if s.Code == 0 || !l.matchesCancelledInvite(s, obs) {
		l.Blocked = "invalid"
		return
	}
	if s.Code < 200 {
		l.warn("provisional")
		return
	}
	if l.FinalCode != 0 || s.Code != sip.StatusRequestTerminated {
		l.Blocked = "cancel-race"
		return
	}
	l.pending = nil
	l.receiverTag, l.FinalCode = obs.to, s.Code
	l.step(Step{AtMS: l.cancel.AtMS, Kind: Cancel, Caller: true})
}
