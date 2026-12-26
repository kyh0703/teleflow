package ports

const (
	EventActionLog      = "scenario:action-log"
	EventRTPQuality     = "scenario:rtp-quality"
	EventRTPTrend       = "scenario:rtp-trend"
	EventRTPTraffic     = "scenario:rtp-traffic"
	EventPoolLoad       = "scenario:pool-load"
	EventDialogSelected = "scenario:dialog-selected"
	EventRegistration   = "scenario:registration"
)

type PoolLoadSetter func(cps, concurrency int) error

type PoolController func(action string, value int) error

type PoolControlProvider interface {
	PoolController(poolID string) PoolController
}

type PoolLoadProvider interface {
	PoolLoadSetter(poolID string) PoolLoadSetter
}

type PoolLoadSample struct {
	PoolID              string      `json:"poolId"`
	ElapsedMS           int64       `json:"elapsedMs"`
	TargetCPS           int         `json:"targetCps"`
	TargetConcurrency   int         `json:"targetConcurrency"`
	MaxCPS              int         `json:"maxCps"`
	MaxConcurrency      int         `json:"maxConcurrency"`
	CPS                 float64     `json:"cps"`
	Started             int         `json:"started"`
	Active              int         `json:"active"`
	PeakActive          int         `json:"peakActive"`
	Failed              int         `json:"failed"`
	Planned             int         `json:"planned,omitempty"`
	Succeeded           int         `json:"succeeded"`
	TimedOut            int         `json:"timedOut"`
	Canceled            int         `json:"canceled"`
	NotStarted          int         `json:"notStarted"`
	LoadMeasured        bool        `json:"loadMeasured"`
	Invites             int         `json:"invites"`
	Resolved            int         `json:"resolved"`
	Answered            int         `json:"answered"`
	Connected           int         `json:"connected"`
	InviteCPS           float64     `json:"inviteCps"`
	AnswerCPS           float64     `json:"answerCps"`
	PDDMS               float64     `json:"pddMs"`
	PDDSamples          int         `json:"pddSamples"`
	NER                 int         `json:"ner"`
	MeanTalkMS          float64     `json:"meanTalkMs"`
	Ended               int         `json:"ended"`
	Codes               map[int]int `json:"codes,omitempty"`
	LossPercent         float64     `json:"lossPercent"`
	JitterMS            float64     `json:"jitterMs"`
	RTPSamples          int         `json:"rtpSamples"`
	OneWay              int         `json:"oneWay"`
	ConsecutiveFailures int         `json:"consecutiveFailures"`
	LastFailedCallID    string      `json:"lastFailedCallId,omitempty"`
	MaxTotal            int         `json:"maxTotal"`
	Paused              bool        `json:"paused"`
	Draining            bool        `json:"draining"`
	Stage               int         `json:"stage"`
	StopReason          string      `json:"stopReason,omitempty"`
	CPUPercent          float64     `json:"cpuPercent"`
	RSSBytes            int64       `json:"rssBytes"`
	ResidentBytes       int64       `json:"residentBytes,omitempty"`
	NetworkMeasured     bool        `json:"networkMeasured,omitempty"`
	TxBps               float64     `json:"txBps,omitempty"`
	RxBps               float64     `json:"rxBps,omitempty"`
	TxBytes             uint64      `json:"txBytes,omitempty"`
	RxBytes             uint64      `json:"rxBytes,omitempty"`
	Final               bool        `json:"final"`
}

type EventEmitter interface {
	Emit(eventName string, data map[string]interface{})
}
