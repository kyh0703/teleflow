package pcapimport

import "net/netip"

type Packet struct {
	Source          netip.AddrPort
	Destination     netip.AddrPort
	Transport       string
	TimestampMS     int64
	TimestampMicros int64
	Untimed         bool
	Payload         []byte
}

func (p Packet) micros() int64 {
	if p.TimestampMicros != 0 {
		return p.TimestampMicros
	}
	return p.TimestampMS * 1000
}

type Stats struct {
	Format  string
	Packets int
	Skipped int
}

type Preview struct {
	Token    string    `json:"token"`
	Name     string    `json:"name"`
	Format   string    `json:"format"`
	Packets  int       `json:"packets"`
	Skipped  int       `json:"skipped"`
	Messages int       `json:"messages"`
	Calls    []Call    `json:"calls"`
	Flow     []Message `json:"flow"`
}

type Message struct {
	TimestampMicros int64  `json:"timestampMicros"`
	Untimed         bool   `json:"untimed,omitempty"`
	SourceAddr      string `json:"sourceAddr"`
	DestinationAddr string `json:"destinationAddr"`
	Transport       string `json:"transport"`
	CallID          string `json:"callId"`
	Method          string `json:"method"`
	CSeq            uint32 `json:"cseq"`
	Code            int    `json:"code"`
	Reason          string `json:"reason,omitempty"`
	Branch          string `json:"branch,omitempty"`
	FromTag         string `json:"fromTag,omitempty"`
	ToTag           string `json:"toTag,omitempty"`
	InDialog        bool   `json:"inDialog,omitempty"`
	Raw             string `json:"raw"`
}

type Playback struct {
	URL       string `json:"url"`
	StartedAt int64  `json:"startedAt"`
	RX        string `json:"rx"`
	TX        string `json:"tx"`
	Gaps      []Gap  `json:"gaps"`
}

type Gap struct {
	At         int64  `json:"at"`
	Side       string `json:"side"`
	Seq        uint16 `json:"seq"`
	Count      uint16 `json:"count"`
	DurationMS int    `json:"durationMs"`
}

type Call struct {
	CallID     string   `json:"callId"`
	Caller     string   `json:"caller"`
	Receiver   string   `json:"receiver"`
	Transport  string   `json:"transport"`
	DurationMS int      `json:"durationMs"`
	FinalCode  int      `json:"finalCode"`
	Duplicates int      `json:"duplicates"`
	RTPPackets int      `json:"rtpPackets"`
	Audio      string   `json:"audio,omitempty"`
	Blocked    string   `json:"blocked"`
	Warnings   []string `json:"warnings"`
	Signals    []Signal `json:"signals"`
	Steps      []Step   `json:"steps"`
}

type Signal struct {
	AtMS   int    `json:"atMs"`
	Caller bool   `json:"caller"`
	Method string `json:"method"`
	Code   int    `json:"code"`
	CSeq   uint32 `json:"cseq"`
}

type Step struct {
	AtMS   int    `json:"atMs"`
	Kind   string `json:"kind"`
	Caller bool   `json:"caller"`
	Code   int    `json:"code"`
}

const (
	Ring     = "ring"
	Answer   = "answer"
	Reject   = "reject"
	Cancel   = "cancel"
	Info     = "info"
	RTPDigit = "rtp-digit"
	Hold     = "hold"
	Retrieve = "retrieve"
	Release  = "release"
)
