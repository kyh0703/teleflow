package execution

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"

	"teleflow/internal/app/runlog"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/config"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/scenario/domain"
)

type runScenarioKey struct{}

type runScenarios struct{ ports.ScenarioRepository }

func WithRunScenarios(repo ports.ScenarioRepository) ports.ScenarioRepository {
	return runScenarios{repo}
}

func (repo runScenarios) LoadScenario(ctx context.Context, id string) (*domain.Scenario, error) {
	if scenario, ok := ctx.Value(runScenarioKey{}).(*domain.Scenario); ok && scenario.ID == id {
		return scenario, nil
	}
	return repo.ScenarioRepository.LoadScenario(ctx, id)
}

type SoakAlert struct {
	At   int64  `json:"at"`
	Kind string `json:"kind"`
	Code int    `json:"code"`
}

type SoakStatus struct {
	RunID            string      `json:"runId"`
	LogRunID         string      `json:"logRunId"`
	Mode             string      `json:"mode"`
	State            string      `json:"state"`
	StartedAt        int64       `json:"startedAt"`
	HoldingAt        int64       `json:"holdingAt"`
	FinishedAt       int64       `json:"finishedAt"`
	DurationSeconds  int         `json:"durationSeconds"`
	ElapsedSeconds   int         `json:"elapsedSeconds"`
	Host             string      `json:"host"`
	Extension        string      `json:"extension"`
	Target           string      `json:"target"`
	CallID           string      `json:"callId"`
	RegisterOK       int         `json:"registerOk"`
	LastRegisterAt   int64       `json:"lastRegisterAt"`
	SessionExpires   uint32      `json:"sessionExpires"`
	SessionRefreshes int         `json:"sessionRefreshes"`
	LastRefreshAt    int64       `json:"lastRefreshAt"`
	SIPFailures      int         `json:"sipFailures"`
	Sent             uint64      `json:"sent"`
	Received         uint64      `json:"received"`
	Lost             int         `json:"lost"`
	JitterMS         *float64    `json:"jitterMs"`
	DelayMS          int         `json:"delayMs"`
	AddedJitterMS    int         `json:"addedJitterMs"`
	LossPercent      int         `json:"lossPercent"`
	Dropped          uint64      `json:"dropped"`
	AlertCount       int         `json:"alertCount"`
	Alerts           []SoakAlert `json:"alerts"`
	Error            string      `json:"error"`
}

type soakRun struct {
	status      SoakStatus
	scenario    domain.Scenario
	media       ports.SoakOptions
	cancel      context.CancelFunc
	held        time.Time
	released    time.Time
	responses   map[soakDialog]uint32
	lastTrend   int64
	lastRX      int64
	rxOutage    bool
	priorLost   int
	primaryDown bool
}

func (s *Service) StartSoak(request templates.SoakRequest) (SoakStatus, error) {
	if config.ProductionWorkspace() {
		return SoakStatus{}, errors.New("soak and fault tests are disabled in production workspaces")
	}
	graph, err := templates.BuildSoak(request)
	if err != nil {
		return SoakStatus{}, err
	}
	id := uuid.NewString()
	run := &soakRun{
		status: SoakStatus{
			RunID: id, Mode: request.Mode, State: "starting", StartedAt: time.Now().UnixMilli(), DurationSeconds: request.DurationSeconds,
			DelayMS: request.DelayMS, AddedJitterMS: request.JitterMS, LossPercent: request.LossPercent,
		},
		scenario:  domain.Scenario{ID: "soak-" + id, Name: graph.Name, FlowData: graph.FlowData},
		media:     ports.SoakOptions{DelayMS: request.DelayMS, JitterMS: request.JitterMS, LossPercent: request.LossPercent},
		responses: make(map[soakDialog]uint32),
	}
	if phone := request.Phone; phone != nil {
		run.status.Host, run.status.Extension, run.status.Target = phone.PBXHost, phone.Extension, phone.TargetNumber
	}
	err = s.startRun(run.scenario.ID, nil, nil, nil, nil, run, nil)
	s.mu.Lock()
	defer s.mu.Unlock()
	run.scenario.FlowData = ""
	return run.snapshot(), err
}

func (r *soakRun) context(ctx context.Context) context.Context {
	ctx, r.cancel = context.WithCancel(ctx)
	ctx = context.WithValue(ctx, runScenarioKey{}, &r.scenario)
	if r.status.Mode != templates.SoakRegistration {
		ctx = ports.WithSessionTimerChecks(ctx)
	}
	return ports.WithSoak(ctx, &r.media)
}

func (s *Service) GetSoakStatus() SoakStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.soak == nil {
		return SoakStatus{State: "idle"}
	}
	return s.soak.snapshot()
}

func (r *soakRun) snapshot() SoakStatus {
	out := r.status
	out.Alerts = slices.Clone(out.Alerts)
	out.Dropped = r.media.Dropped.Load()
	if !r.held.IsZero() {
		end := r.released
		if end.IsZero() {
			end = time.Now()
		}
		out.ElapsedSeconds = min(out.DurationSeconds, int(end.Sub(r.held)/time.Second))
	}
	return out
}

func (r *soakRun) active() bool {
	return r != nil && r.status.FinishedAt == 0
}

func (s *Service) StopSoak(runID string) error {
	s.mu.Lock()
	run := s.soak
	if !run.active() || run.status.RunID != runID {
		s.mu.Unlock()
		return errors.New("no active soak with that run ID")
	}
	run.status.State = "stopping"
	if s.starting != nil {
		run.cancel()
	}
	stop := s.stopRunnerLocked()
	s.mu.Unlock()
	<-stop.done
	s.mu.Lock()
	defer s.mu.Unlock()
	if run.status.State == "stopped" {
		return nil
	}
	return stop.err
}

func (s *Service) finishSoakLocked(state, reason string) {
	r := s.soak
	r.cancel()
	at := time.Now()
	if r.released.IsZero() {
		r.released = at
	}
	r.status.State, r.status.Error, r.status.FinishedAt = state, reason, at.UnixMilli()
	level := "info"
	if state == "failed" {
		level = "error"
		r.alert("failed", 0, r.status.FinishedAt)
	}
	if s.logRun == nil {
		return
	}
	status := r.snapshot()
	summary := fmt.Sprintf("Soak %s · %d/%d s · REGISTER 2xx %d · session refreshes %d · SIP failures %d · RTP TX %d / RX %d / lost %d · injected drops %d · alerts %d",
		state, status.ElapsedSeconds, status.DurationSeconds, status.RegisterOK, status.SessionRefreshes, status.SIPFailures, status.Sent, status.Received, status.Lost, status.Dropped, status.AlertCount)
	s.logSink.Append(runlog.Entry{RunID: status.LogRunID,
		Event: runlog.Event{Kind: "action", Sequence: s.logSequence.Add(1), Timestamp: status.FinishedAt, Level: level, Source: "engine", Message: summary},
		Data:  map[string]any{"soak": status},
	})
	s.logRun.EventCount++
}
