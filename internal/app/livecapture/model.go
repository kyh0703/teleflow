package livecapture

import "context"

type Config struct {
	Host      string `json:"host"`
	Port      int    `json:"port"`
	User      string `json:"user"`
	Interface string `json:"interface"`
	Address   string `json:"address"`
	SIPPort   int    `json:"sipPort"`
	RTPStart  int    `json:"rtpStart"`
	RTPEnd    int    `json:"rtpEnd"`
	Duration  int    `json:"duration"`
}

type Source interface {
	Validate(Config) error
	Run(ctx context.Context, cfg Config, ready func(), record func(string)) error
}

type Message struct {
	Sequence    int    `json:"sequence"`
	Timestamp   int64  `json:"timestamp"`
	Source      string `json:"source"`
	Destination string `json:"destination"`
	Transport   string `json:"transport"`
	Method      string `json:"method"`
	Code        int    `json:"code"`
	CallID      string `json:"callId"`
	CSeq        uint32 `json:"cseq"`
}

type Stream struct {
	StreamID     int      `json:"streamId"`
	CallID       string   `json:"callId,omitempty"`
	Ambiguous    bool     `json:"ambiguous,omitempty"`
	LossPercent  *float64 `json:"lossPercent,omitempty"`
	JitterMS     *float64 `json:"jitterMs,omitempty"`
	Source       string   `json:"source"`
	Destination  string   `json:"destination"`
	SSRC         string   `json:"ssrc"`
	PayloadType  int      `json:"payloadType"`
	Packets      int      `json:"packets"`
	Bytes        int64    `json:"bytes"`
	LastAt       int64    `json:"lastAt"`
	LastSequence uint16   `json:"lastSequence"`
}

type Diagnostic struct {
	Kind        string  `json:"kind"`
	CallID      string  `json:"callId"`
	Source      string  `json:"source"`
	Destination string  `json:"destination"`
	CSeq        uint32  `json:"cseq"`
	Code        int     `json:"code"`
	ElapsedMS   int64   `json:"elapsedMs"`
	Packets     int     `json:"packets"`
	SSRC        string  `json:"ssrc"`
	Lost        int     `json:"lost"`
	Expected    int     `json:"expected"`
	LossPercent float64 `json:"lossPercent"`
}

type Snapshot struct {
	ID          string       `json:"id"`
	State       string       `json:"state"`
	Error       string       `json:"error"`
	SIP         []Message    `json:"sip"`
	RTP         []Stream     `json:"rtp"`
	Packets     int          `json:"packets"`
	Dropped     int          `json:"dropped"`
	Diagnostics []Diagnostic `json:"diagnostics,omitempty"`
}
