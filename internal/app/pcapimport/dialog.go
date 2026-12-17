package pcapimport

import (
	"strings"

	"github.com/emiago/sipgo/sip"
)

type offer struct {
	transaction
	at       int
	audio    audioStream
	earlyTag string
}

func (l *leg) advance(a *Analyzer, s Signal, obs observation, kind string, msg sip.Message) {
	tx := transaction{caller: s.Caller == (s.Code == 0), seq: s.CSeq}
	from, to, body := obs.from, obs.to, msg.Body()
	if !l.invited {
		l.invited, l.initial, l.callerTag = true, s.CSeq, from
	}
	callerTag, receiverTag := from, to
	if !tx.caller {
		callerTag, receiverTag = receiverTag, callerTag
	}
	if tagsConflict(l.callerTag, callerTag) || s.Method != "CANCEL" && tagsConflict(l.receiverTag, receiverTag) {
		l.Blocked = "ambiguous"
		return
	}
	if kind == "application/sdp" && len(body) > 0 {
		l.warn("media")
		if s.Method == "UPDATE" || s.Method == "PRACK" {
			l.Audio = "ambiguous"
			a.unbind(l)
		}
	}
	switch s.Method {
	case "INVITE":
		if l.cancel != nil {
			l.cancelFinal(s, obs)
			if s.Code >= 200 {
				a.unbind(l)
			}
			return
		}
		if l.bye != nil || l.FinalCode >= 300 {
			l.Blocked = "ambiguous"
			return
		}
		var audio audioStream
		if kind == "application/sdp" {
			audio = readAudio(body)
		}
		if s.Code == 0 {
			if l.pending != nil || !l.answered && (!tx.caller || l.initial != s.CSeq && l.challenge == nil) {
				l.Blocked = "ambiguous"
				return
			}
			if !l.answered {
				l.initial = s.CSeq
				l.inviteKey = requestKey(msg.(*sip.Request), obs)
				l.challenge, l.ack = nil, false
			}
			l.pending = &offer{transaction: tx, at: s.AtMS, audio: audio}
			return
		}
		if l.pending == nil || l.pending.transaction != tx {
			l.Blocked = "ambiguous"
			return
		}
		if tagsConflict(l.pending.earlyTag, receiverTag) {
			l.Audio = "ambiguous"
		}
		if s.Code < 200 {
			if !l.answered && receiverTag != "" && l.pending.audio.address.IsValid() && audio.address.IsValid() {
				l.pending.earlyTag = receiverTag
				a.bind(l, l.pending.audio, audio)
			}
			if s.Code == 180 && !l.answered && len(l.Steps) == 0 {
				l.step(Step{AtMS: s.AtMS, Kind: Ring, Code: 180})
			} else if s.Code != 100 {
				l.warn("provisional")
			}
			return
		}
		request := l.pending
		l.pending = nil
		if l.answered {
			l.renegotiate(a, request, s.Code, audio)
			return
		}
		if s.Code != 200 {
			a.unbind(l)
		}
		switch {
		case s.Code == 401 || s.Code == 407:
			l.challenge = &s
			l.warn("auth")
		case s.Code == 200:
			l.receiverTag, l.FinalCode, l.answered = receiverTag, s.Code, true
			l.step(Step{AtMS: s.AtMS, Kind: Answer, Code: s.Code})
			if len(body) != 0 || request.earlyTag == "" || request.earlyTag != receiverTag {
				a.bind(l, request.audio, audio)
			}
		case s.Code == sip.StatusRequestTerminated:
			l.Blocked, l.FinalCode = "cancelled", s.Code
		case s.Code >= 400:
			l.FinalCode = s.Code
			l.step(Step{AtMS: s.AtMS, Kind: Reject, Code: s.Code})
		default:
			l.Blocked, l.FinalCode = "unsupported", s.Code
		}
	case "ACK":
		if l.cancel != nil && (l.FinalCode != sip.StatusRequestTerminated || !l.matchesCancelledInvite(s, obs)) {
			l.Blocked = "invalid"
			return
		}
		if s.Code == 0 && tx.caller && tx.seq == l.initial && (l.FinalCode != 0 || l.challenge != nil) {
			l.ack = true
			if l.answered && kind == "application/sdp" && !l.local.address.IsValid() {
				a.bind(l, readAudio(body), l.remote)
			}
		}
	case "CANCEL":
		l.observeCancel(s, obs, msg)
	case "INFO":
		if s.Code != 0 {
			if _, exists := l.info[tx]; exists && s.Code >= 200 {
				delete(l.info, tx)
				if s.Code >= 300 {
					l.Blocked = "unsupported"
				}
			}
			return
		}
		if !l.answered || l.bye != nil || l.pending != nil {
			l.Blocked = "incomplete"
			return
		}
		if !isDTMF(kind, body) {
			l.warn("ignored")
			return
		}
		if l.info == nil {
			l.info = make(map[transaction]struct{})
		}
		l.info[tx] = struct{}{}
		l.warn("dtmf")
		l.step(Step{AtMS: s.AtMS, Kind: Info, Caller: tx.caller})
	case "BYE":
		if !l.answered || l.pending != nil {
			l.Blocked = "incomplete"
		} else if s.Code == 0 {
			if l.bye != nil {
				l.Blocked = "ambiguous"
				return
			}
			a.unbind(l)
			l.bye = &tx
			l.step(Step{AtMS: s.AtMS, Kind: Release, Caller: tx.caller})
		} else if l.bye == nil || *l.bye != tx {
			l.Blocked = "ambiguous"
		} else if s.Code == 200 {
			l.byeOK = true
		} else if s.Code >= 200 {
			l.Blocked = "unsupported"
		}
	case "REFER":
		l.Blocked = "unsupported"
	default:
		l.warn("ignored")
	}
}

func tagsConflict(a, b string) bool {
	return a != "" && b != "" && a != b
}

func (l *leg) renegotiate(a *Analyzer, req *offer, code int, answer audioStream) {
	if code != 200 {
		l.Blocked = "unsupported"
		return
	}
	if req.audio.hold {
		if l.held {
			l.Blocked = "unsupported"
			return
		}
		l.held, l.heldByCaller = true, req.caller
		l.step(Step{AtMS: req.at, Kind: Hold, Caller: req.caller})
	} else if l.held && req.audio.duplex {
		if l.heldByCaller != req.caller {
			l.Blocked = "unsupported"
			return
		}
		l.held = false
		l.step(Step{AtMS: req.at, Kind: Retrieve, Caller: req.caller})
	} else {
		l.warn("ignored")
	}
	if req.caller {
		a.bind(l, req.audio, answer)
	} else {
		a.bind(l, answer, req.audio)
	}
}

func (l *leg) finish() {
	if l.Blocked != "" {
		return
	}
	if l.challenge != nil {
		l.FinalCode = l.challenge.Code
		l.step(Step{AtMS: l.challenge.AtMS, Kind: Reject, Code: l.FinalCode})
		l.challenge = nil
	}
	if l.cancel != nil {
		if l.FinalCode != sip.StatusRequestTerminated {
			l.Blocked = "cancelled"
			return
		}
		if !l.cancelOK {
			l.warn("missing-cancel-ok")
		}
	} else if l.held {
		l.Blocked = "unsupported"
	} else if l.FinalCode == 0 || l.pending != nil || l.answered && l.bye == nil || len(l.info) != 0 {
		l.Blocked = "incomplete"
	}
	if l.FinalCode != 0 && !l.ack {
		l.warn("missing-ack")
	}
	if l.bye != nil && !l.byeOK {
		l.warn("missing-bye-ok")
	}
}

func isDTMF(kind string, body []byte) bool {
	valid := func(s string) bool { return len(s) == 1 && strings.ContainsAny(s, "0123456789*#ABCDabcd") }
	switch kind {
	case "application/dtmf":
		return valid(strings.TrimSpace(string(body)))
	case "application/dtmf-relay":
		for line := range strings.SplitSeq(string(body), "\n") {
			field, value, ok := strings.Cut(line, "=")
			if ok && strings.EqualFold(strings.TrimSpace(field), "signal") {
				return valid(strings.TrimSpace(value))
			}
		}
	}
	return false
}
