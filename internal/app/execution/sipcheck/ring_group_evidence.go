package sipcheck

type RingGroupEvidence struct {
	OutboundCallID  string            `json:"outboundCallId"`
	Caller          string            `json:"caller"`
	CallerConfirmed bool              `json:"callerConfirmed"`
	RingSkewMS      *int64            `json:"ringSkewMs,omitempty"`
	LimitMS         *int64            `json:"limitMs,omitempty"`
	Passed          bool              `json:"passed"`
	Branches        []RingGroupBranch `json:"branches"`
}

type RingGroupBranch struct {
	Instance       string `json:"instance"`
	Number         string `json:"number"`
	ObservedNumber string `json:"observedNumber,omitempty"`
	CallID         string `json:"callId,omitempty"`
	Winner         bool   `json:"winner"`
	Ringing        bool   `json:"ringing"`
	FinalCode      int    `json:"finalCode,omitempty"`
	InviteAck      bool   `json:"inviteAck"`
	CancelCode     int    `json:"cancelCode,omitempty"`
	ByeCode        int    `json:"byeCode,omitempty"`
	Status         string `json:"status"`
}
