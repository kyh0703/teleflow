package ports

const (
	EventRTPQuality = "scenario:rtp-quality"
	EventPoolLoad   = "scenario:pool-load"
)

type PoolLoadSample struct {
	PoolID     string  `json:"poolId"`
	ElapsedMS  int64   `json:"elapsedMs"`
	TargetCPS  int     `json:"targetCps"`
	CPS        float64 `json:"cps"`
	Started    int     `json:"started"`
	Active     int     `json:"active"`
	PeakActive int     `json:"peakActive"`
	Failed     int     `json:"failed"`
	Final      bool    `json:"final"`
}

type EventEmitter interface {
	Emit(eventName string, data map[string]interface{})
}
