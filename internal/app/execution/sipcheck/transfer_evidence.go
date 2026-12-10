package sipcheck

type TransferEvidence struct {
	Transferor     string                  `json:"transferor"`
	Peer           string                  `json:"peer"`
	Target         string                  `json:"target"`
	Number         string                  `json:"number"`
	OriginalCallID string                  `json:"originalCallId"`
	ConsultCallID  string                  `json:"consultCallId,omitempty"`
	ReferCode      int                     `json:"referCode"`
	NotifyCode     int                     `json:"notifyCode"`
	PeerCallID     string                  `json:"peerCallId,omitempty"`
	TargetCallID   string                  `json:"targetCallId,omitempty"`
	Connected      bool                    `json:"connected"`
	OriginalClosed bool                    `json:"originalClosed"`
	ConsultClosed  *bool                   `json:"consultClosed,omitempty"`
	PeerAudio      *ConnectedAudioEvidence `json:"peerAudio,omitempty"`
	TargetAudio    *ConnectedAudioEvidence `json:"targetAudio,omitempty"`
	Passed         bool                    `json:"passed"`
}
