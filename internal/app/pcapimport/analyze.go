package pcapimport

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"errors"
	"net/netip"
	"slices"
	"strings"

	"github.com/emiago/sipgo/sip"
)

const (
	maxLegs     = 1000
	maxSignals  = 20000
	maxPerLeg   = 512
	MaxSteps    = 128
	maxOffsetMS = 7 * 24 * 60 * 60 * 1000
)

var (
	ErrLimit = errors.New("pcap: limit")
	ErrNoSIP = errors.New("pcap: no-sip")
)

type Analyzer struct {
	legs      map[legID]*leg
	ordered   []*leg
	media     map[mediaKey]map[*leg]struct{}
	count     int
	skipped   int
	flow      []Message
	flowBytes int
	untimed   bool
	playback  int
}

type legID struct {
	callID, transport string
	pair              mediaKey
}

type transaction struct {
	caller bool
	seq    uint32
}

type observation struct {
	transaction
	method, from, to string
	branch           string
	code             int
}

type leg struct {
	Call
	origin        netip.AddrPort
	start         int64
	seen          map[observation][sha256.Size]byte
	retainAudio   bool
	recording     capturedAudio
	callerTag     string
	receiverTag   string
	initial       uint32
	inviteKey     cancelKey
	cancel        *Signal
	cancelOK      bool
	invited       bool
	challenge     *Signal
	answered      bool
	ack           bool
	bye           *transaction
	byeOK         bool
	pending       *offer
	info          map[transaction]struct{}
	held          bool
	heldByCaller  bool
	local, remote audioStream
	lastDigit     [2]digitID
}

func endpoints(x, y netip.AddrPort) mediaKey {
	if x.Compare(y) > 0 {
		x, y = y, x
	}
	return mediaKey{x, y}
}

func (a *Analyzer) Observe(packet Packet) error {
	payload := packet.Payload
	if len(payload) < 8 {
		return nil
	}
	if payload[0]>>6 == 2 && packet.Transport == "UDP" {
		a.observeMedia(packet)
		return nil
	}
	line, _, ok := bytes.Cut(payload, []byte("\r\n"))
	if !ok || !(bytes.HasPrefix(line, []byte("SIP/2.0 ")) || bytes.HasSuffix(line, []byte(" SIP/2.0"))) {
		return nil
	}
	msg, err := sip.ParseMessage(payload)
	if err != nil || msg.CallID() == nil || msg.CSeq() == nil || msg.From() == nil || msg.To() == nil {
		a.skipped++
		return nil
	}
	id := string(*msg.CallID())
	seq := msg.CSeq()
	method := string(seq.MethodName)
	from, _ := msg.From().Params.Get("tag")
	to, _ := msg.To().Params.Get("tag")
	if len(id) == 0 || len(id) > 512 || len(from) > 256 || len(to) > 256 || len(method) > 32 || strings.IndexFunc(id, func(r rune) bool { return r <= ' ' || r > '~' }) >= 0 {
		a.skipped++
		return nil
	}
	code := 0
	var contentType *sip.ContentTypeHeader
	switch m := msg.(type) {
	case *sip.Request:
		if m.Method != seq.MethodName {
			a.skipped++
			return nil
		}
		contentType = m.ContentType()
	case *sip.Response:
		if m.StatusCode < 100 || m.StatusCode > 699 {
			a.skipped++
			return nil
		}
		code, contentType = m.StatusCode, m.ContentType()
	}
	kind := ""
	if contentType != nil {
		kind, _, _ = strings.Cut(contentType.Value(), ";")
		kind = strings.ToLower(strings.TrimSpace(kind))
	}
	observed := observation{transaction: transaction{seq: seq.SeqNo}, method: method, from: from, to: to, code: code}
	if via := msg.Via(); via != nil {
		observed.branch, _ = via.Params.Get("branch")
		if len(observed.branch) > 512 {
			a.skipped++
			return nil
		}
	}
	if err := a.trace(packet, id, observed, kind, msg.Body()); err != nil {
		return err
	}
	if method == "REGISTER" {
		return nil
	}
	key := legID{id, packet.Transport, endpoints(packet.Source, packet.Destination)}
	l := a.legs[key]
	if l == nil {
		switch method {
		case "INVITE", "ACK", "CANCEL", "BYE":
		default:
			return nil
		}
		if len(a.ordered) >= maxLegs {
			return ErrLimit
		}
		if a.legs == nil {
			a.legs = make(map[legID]*leg)
		}
		caller, receiver := packet.Source, packet.Destination
		if code != 0 {
			caller, receiver = receiver, caller
		}
		key.callID = strings.Clone(id)
		l = &leg{Call: Call{CallID: key.callID, Caller: caller.String(), Receiver: receiver.String(), Transport: packet.Transport, Warnings: []string{}, Steps: []Step{}},
			origin: caller, start: packet.TimestampMS, seen: make(map[observation][sha256.Size]byte), retainAudio: a.playback == len(a.ordered)+1}
		if packet.Transport != "UDP" {
			l.warn("transport")
		}
		if method != "INVITE" || code != 0 || to != "" {
			l.Blocked = "no-invite"
		}
		a.legs[key] = l
		a.ordered = append(a.ordered, l)
	}
	observed.caller = packet.Source == l.origin
	var sdpHash [sha256.Size]byte
	if kind == "application/sdp" && len(msg.Body()) > 0 {
		sdpHash = sha256.Sum256(msg.Body())
	}
	if prior, seen := l.seen[observed]; seen {
		if prior != sdpHash {
			l.Audio = "ambiguous"
		}
		l.Duplicates++
		return nil
	}
	if len(l.Signals) >= maxPerLeg {
		l.Blocked = "too-complex"
		a.unbind(l)
		return nil
	}
	observed.from, observed.to, observed.method = strings.Clone(from), strings.Clone(to), strings.Clone(method)
	observed.branch = strings.Clone(observed.branch)
	l.seen[observed] = sdpHash
	s := Signal{AtMS: l.offset(packet.TimestampMS), Caller: observed.caller, Method: observed.method, Code: code, CSeq: seq.SeqNo}
	l.Signals = append(l.Signals, s)
	l.DurationMS = s.AtMS
	if l.Blocked != "" {
		if method == "BYE" || method == "INVITE" || kind == "application/sdp" && len(msg.Body()) > 0 {
			a.unbind(l)
		}
		return nil
	}
	l.advance(a, s, observed, kind, msg)
	if l.Blocked == "ambiguous" || l.Blocked == "invalid" {
		l.Audio = "ambiguous"
	}
	return nil
}

func (l *leg) offset(ms int64) int {
	if ms < l.start || uint64(ms)-uint64(l.start) < uint64(l.DurationMS) {
		l.warn("reordered")
		return l.DurationMS
	}
	if uint64(ms)-uint64(l.start) > maxOffsetMS {
		l.Blocked = "invalid"
		return l.DurationMS
	}
	return int(ms - l.start)
}

func (l *leg) warn(reason string) {
	if !slices.Contains(l.Warnings, reason) {
		l.Warnings = append(l.Warnings, reason)
	}
}

func (l *leg) step(s Step) {
	if len(l.Steps) >= MaxSteps {
		l.Blocked = "too-complex"
		return
	}
	last := 0
	if n := len(l.Steps); n != 0 {
		last = l.Steps[n-1].AtMS
	}
	if s.AtMS-last > 30000 || s.AtMS > 120000 {
		l.warn("timing")
	}
	l.Steps = append(l.Steps, s)
}

func (a *Analyzer) Preview(stats Stats) (Preview, error) {
	if a.count == 0 {
		return Preview{}, ErrNoSIP
	}
	if !a.untimed {
		slices.SortStableFunc(a.flow, func(x, y Message) int {
			return cmp.Compare(x.TimestampMicros, y.TimestampMicros)
		})
	}
	p := Preview{Format: stats.Format, Packets: stats.Packets, Skipped: stats.Skipped + a.skipped, Messages: a.count, Flow: a.flow, Calls: make([]Call, 0, len(a.ordered))}
	for _, l := range a.ordered {
		l.finish()
		p.Calls = append(p.Calls, l.Call)
	}
	return p, nil
}
