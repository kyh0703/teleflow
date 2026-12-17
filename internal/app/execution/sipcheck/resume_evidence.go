package sipcheck

type ResumeAudioEvidence struct {
	Status       string `json:"status"`
	HoldOffer    string `json:"holdOffer,omitempty"`
	HoldAnswer   string `json:"holdAnswer,omitempty"`
	ResumeOffer  string `json:"resumeOffer,omitempty"`
	ResumeAnswer string `json:"resumeAnswer,omitempty"`
	ElapsedMS    *int64 `json:"elapsedMs,omitempty"`
	LimitMS      *int64 `json:"limitMs,omitempty"`
}
