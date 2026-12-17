package runlog

import (
	"context"
	"io"

	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type Run struct {
	ID               string `json:"id"`
	Kind             string `json:"kind"`
	ScenarioID       string `json:"scenarioId"`
	ScenarioName     string `json:"scenarioName"`
	TestRunID        int64  `json:"testRunId,omitempty"`
	SuiteID          string `json:"suiteId,omitempty"`
	StartedAt        int64  `json:"startedAt"`
	FinishedAt       int64  `json:"finishedAt,omitempty"`
	Outcome          string `json:"outcome"`
	Error            string `json:"error,omitempty"`
	EventCount       int64  `json:"eventCount"`
	Dropped          int64  `json:"dropped"`
	DroppedProtected int64  `json:"droppedProtected,omitempty"`
	Pinned           bool   `json:"pinned"`
}
type Recording struct {
	ID            string `json:"id"`
	SIPCallID     string `json:"sipCallId"`
	InstanceID    string `json:"instanceId"`
	InstanceLabel string `json:"instanceLabel,omitempty"`
	StartedAt     int64  `json:"startedAt"`
	Path          string `json:"-"`
	URL           string `json:"url,omitempty"`
}

type RunDetail struct {
	Run
	Failure    *testhistory.Verdict `json:"failure,omitempty"`
	Recordings []Recording          `json:"recordings,omitempty"`
}
type RunFilter struct {
	PinnedOnly bool   `json:"pinnedOnly,omitempty"`
	ScenarioID string `json:"scenarioId,omitempty"`
	Outcome    string `json:"outcome,omitempty"`
	TestRunID  int64  `json:"testRunId,omitempty"`
	Before     int64  `json:"before,omitempty"`
	Limit      int    `json:"limit,omitempty"`
}
type RunPage struct {
	Runs []Run `json:"runs"`
	Next int64 `json:"next,omitempty"`
}
type NegotiatedAudio struct {
	CallID    string `json:"callId"`
	Codec     string `json:"codec"`
	ClockRate int    `json:"clockRate"`
	TxPayload int    `json:"txPayload"`
	RxPayload int    `json:"rxPayload"`
	CSeq      uint32 `json:"cseq,omitempty"`
	Branch    string `json:"branch,omitempty"`
	ToTag     string `json:"toTag,omitempty"`
}

type RTPDiagnostics struct {
	SIPCallID string         `json:"sipCallId"`
	Sent      uint64         `json:"sent"`
	Received  uint64         `json:"received"`
	Media     map[string]any `json:"media"`
}

type Event struct {
	Sequence        int64            `json:"sequence"`
	Timestamp       int64            `json:"timestamp"`
	Kind            string           `json:"kind"`
	Level           string           `json:"level"`
	Source          string           `json:"source"`
	NodeID          string           `json:"nodeId"`
	InstanceID      string           `json:"instanceId"`
	InstanceLabel   string           `json:"instanceLabel,omitempty"`
	CallID          string           `json:"callId,omitempty"`
	Message         string           `json:"message"`
	SIPMessage      map[string]any   `json:"sipMessage,omitempty"`
	NegotiatedAudio *NegotiatedAudio `json:"negotiatedAudio,omitempty"`
	RTPDiagnostics  *RTPDiagnostics  `json:"rtpDiagnostics,omitempty"`
}
type EventFilter struct {
	SIPOnly           bool     `json:"sipOnly,omitempty"`
	IncludeAudio      bool     `json:"includeAudio,omitempty"`
	SIPMethods        []string `json:"sipMethods,omitempty"`
	ExcludeSIPMethods []string `json:"excludeSipMethods,omitempty"`
	Levels            []string `json:"levels,omitempty"`
	Sources           []string `json:"sources,omitempty"`
	InstanceIDs       []string `json:"instanceIds,omitempty"`
	SIPCallID         string   `json:"sipCallId,omitempty"`
	Text              string   `json:"text,omitempty"`
	After             int64    `json:"after,omitempty"`
	Limit             int      `json:"limit,omitempty"`
}
type EventPage struct {
	Events []Event `json:"events"`
	Next   int64   `json:"next,omitempty"`
}
type Entry struct {
	Event
	Recording    *Recording
	RunID        string
	SIPCallID    string
	Data         map[string]any
	Raw          string
	Pool         *PoolPoint
	RTP          *rtpquality.Sample
	RTPStartedAt int64
}
type Call struct {
	SIPCallID     string `json:"sipCallId"`
	InstanceID    string `json:"instanceId,omitempty"`
	InstanceLabel string `json:"instanceLabel,omitempty"`
	FromUser      string `json:"fromUser,omitempty"`
	ToUser        string `json:"toUser,omitempty"`
	FirstAt       int64  `json:"firstAt"`
	LastAt        int64  `json:"lastAt"`
	FinalCode     int    `json:"finalCode,omitempty"`
	Result        string `json:"result"`
	Reason        string `json:"reason,omitempty"`
	Messages      int    `json:"messages"`
	Problems      int    `json:"problems"`
}
type CallFilter struct {
	Result string `json:"result,omitempty"`
	Query  string `json:"query,omitempty"`
	After  string `json:"after,omitempty"`
	Limit  int    `json:"limit,omitempty"`
}
type CallPage struct {
	Calls   []Call `json:"calls"`
	Next    string `json:"next,omitempty"`
	Pending bool   `json:"pending,omitempty"`
}
type Retention struct {
	RecordingDays int   `json:"recordingDays,omitempty"`
	Days          int   `json:"days"`
	MaxBytes      int64 `json:"maxBytes"`
	StoreRaw      bool  `json:"storeRaw"`
}
type Storage struct {
	Path      string    `json:"path"`
	Bytes     int64     `json:"bytes"`
	Runs      int64     `json:"runs"`
	Pinned    int64     `json:"pinned"`
	Retention Retention `json:"retention"`
}
type PoolPoint struct {
	Telemetry         *ports.PoolLoadSample `json:"telemetry,omitempty"`
	PoolID            string                `json:"poolId"`
	ElapsedMS         int64                 `json:"elapsedMs"`
	TargetCPS         int                   `json:"targetCps"`
	TargetConcurrency int                   `json:"targetConcurrency,omitempty"`
	MaxCPS            int                   `json:"maxCps,omitempty"`
	MaxConcurrency    int                   `json:"maxConcurrency,omitempty"`
	CPS               float64               `json:"cps"`
	Started           int                   `json:"started"`
	Active            int                   `json:"active"`
	PeakActive        int                   `json:"peakActive"`
	Failed            int                   `json:"failed"`
	Planned           *int                  `json:"planned,omitempty"`
	Succeeded         *int                  `json:"succeeded,omitempty"`
	TimedOut          *int                  `json:"timedOut,omitempty"`
	Canceled          *int                  `json:"canceled,omitempty"`
	NotStarted        *int                  `json:"notStarted,omitempty"`
	Final             bool                  `json:"final"`
}
type RTPPoint struct {
	At          int64    `json:"at"`
	Windows     int      `json:"windows"`
	Received    int      `json:"received"`
	Lost        int      `json:"lost"`
	LossPercent *float64 `json:"lossPercent"`
	JitterMS    *float64 `json:"jitterMs"`
	MOS         *float64 `json:"mos"`
	MinMOS      *float64 `json:"minMos"`
}
type CallRTPPoint struct {
	At          int64    `json:"at"`
	StartedAt   int64    `json:"startedAt"`
	InstanceID  string   `json:"instanceId"`
	Received    int      `json:"received"`
	Lost        int      `json:"lost"`
	LossPercent *float64 `json:"lossPercent"`
	JitterMS    *float64 `json:"jitterMs"`
	MOS         *float64 `json:"mos"`
	Final       bool     `json:"final"`
}
type Series struct {
	Pool []PoolPoint `json:"pool"`
	RTP  []RTPPoint  `json:"rtp"`
}
type CallSearch struct {
	Query      string `json:"query"`
	ScenarioID string `json:"scenarioId,omitempty"`
	Result     string `json:"result,omitempty"`
	Before     string `json:"before,omitempty"`
	Limit      int    `json:"limit,omitempty"`
}
type CallHit struct {
	Run             Run    `json:"run"`
	Call            Call   `json:"call"`
	Method          string `json:"method,omitempty"`
	MatchedEndpoint string `json:"matchedEndpoint,omitempty"`
}
type CallHitPage struct {
	Hits []CallHit `json:"hits"`
	Next string    `json:"next,omitempty"`
}
type CompareFilter struct {
	ChangedOnly bool `json:"changedOnly,omitempty"`
	Limit       int  `json:"limit,omitempty"`
}
type CallPair struct {
	Key             string   `json:"key"`
	Base            *Call    `json:"base,omitempty"`
	Other           *Call    `json:"other,omitempty"`
	BaseSteps       []string `json:"baseSteps"`
	OtherSteps      []string `json:"otherSteps"`
	Changed         bool     `json:"changed"`
	FirstDifference int      `json:"firstDifference"`
	StepsTruncated  bool     `json:"stepsTruncated,omitempty"`
}
type CallComparison struct {
	BaseRunID  string     `json:"baseRunId"`
	OtherRunID string     `json:"otherRunId"`
	Total      int        `json:"total"`
	Changed    int        `json:"changed"`
	Pairs      []CallPair `json:"pairs"`
	Truncated  bool       `json:"truncated,omitempty"`
}
type Sink interface {
	Start(Run)
	Append(Entry)
	Finish(Run, any)
}
type Store interface {
	ListRuns(context.Context, RunFilter) (RunPage, error)
	GetRun(context.Context, string) (Run, error)
	GetRunDetail(context.Context, string) (RunDetail, error)
	QueryEvents(context.Context, string, EventFilter) (EventPage, error)
	RawMessage(context.Context, string, int64) (string, error)
	WalkIncidentEvents(ctx context.Context, runID string, visit func(Event, string) error) error
	WalkIncidentRTP(ctx context.Context, runID string, visit func(string, CallRTPPoint) error) error
	Export(context.Context, string, io.Writer) error
	SetPinned(context.Context, string, bool) error
	Delete(context.Context, string) error
	DeleteRecording(context.Context, string, string) error
	ListCalls(ctx context.Context, runID string, f CallFilter) (CallPage, error)
	Storage(ctx context.Context) (Storage, error)
	SetRetention(ctx context.Context, r Retention) (Storage, error)
	Clear(ctx context.Context) error
	Series(ctx context.Context, runID string) (Series, error)
	CallRTP(ctx context.Context, runID, sipCallID string) ([]CallRTPPoint, error)
	SearchCalls(ctx context.Context, s CallSearch) (CallHitPage, error)
	CompareCalls(ctx context.Context, baseRunID, otherRunID string, f CompareFilter) (CallComparison, error)
}
type Service struct{ Store }

func NewService(store Store) *Service { return &Service{Store: store} }
