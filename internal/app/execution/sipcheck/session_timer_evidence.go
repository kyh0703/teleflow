package sipcheck

type SessionTimerEvidence struct {
	Instance         string                   `json:"instance"`
	CallID           string                   `json:"callId"`
	ToTag            string                   `json:"toTag,omitempty"`
	Direction        string                   `json:"direction"`
	SessionExpires   uint32                   `json:"sessionExpires,omitempty"`
	InitialRefresher string                   `json:"initialRefresher,omitempty"`
	Rejects422       int                      `json:"rejects422"`
	MinSE            uint32                   `json:"minSE,omitempty"`
	Cycles           int                      `json:"cycles"`
	Refreshes        []SessionRefreshEvidence `json:"refreshes,omitempty"`
	ByeCode          int                      `json:"byeCode,omitempty"`
	ByeElapsedMS     *int64                   `json:"byeElapsedMs,omitempty"`
	Expired          bool                     `json:"expired"`
	Status           string                   `json:"status"`
}

type SessionRefreshEvidence struct {
	Method         string `json:"method"`
	Direction      string `json:"direction"`
	CSeq           uint32 `json:"cseq"`
	ResponseCode   int    `json:"responseCode,omitempty"`
	ElapsedMS      *int64 `json:"elapsedMs,omitempty"`
	DeadlineMS     *int64 `json:"deadlineMs,omitempty"`
	SessionExpires uint32 `json:"sessionExpires,omitempty"`
	Refresher      string `json:"refresher,omitempty"`
	Status         string `json:"status"`
}
