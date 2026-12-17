package sipcheck

type PRACKEvidence struct {
	Instance        string  `json:"instance"`
	CallID          string  `json:"callId"`
	ToTag           string  `json:"toTag,omitempty"`
	Direction       string  `json:"direction"`
	ProvisionalCode int     `json:"provisionalCode"`
	RSeq            uint32  `json:"rseq,omitempty"`
	InviteCSeq      uint32  `json:"inviteCSeq"`
	RackRSeq        uint32  `json:"rackRSeq,omitempty"`
	RackCSeq        *uint32 `json:"rackCSeq,omitempty"`
	RackMethod      string  `json:"rackMethod,omitempty"`
	PRACKCode       int     `json:"prackCode,omitempty"`
	Retransmissions int     `json:"retransmissions"`
	ElapsedMS       *int64  `json:"elapsedMs,omitempty"`
	LimitMS         *int64  `json:"limitMs,omitempty"`
	Status          string  `json:"status"`
}
