package testhistory

import (
	"context"

	"teleflow/internal/app/execution/sipcheck"
)

type Verdict struct {
	Passed         bool                 `json:"passed"`
	Execution      string               `json:"execution"`
	Error          string               `json:"error,omitempty"`
	Metrics        sipcheck.Metrics     `json:"metrics"`
	Checks         []sipcheck.Check     `json:"checks"`
	Gates          []sipcheck.GateCheck `json:"gates"`
	CallChecks     []sipcheck.CallCheck `json:"callChecks,omitempty"`
	ProtocolChecks []ProtocolProblem    `json:"protocolChecks,omitempty"`
}

type ProtocolProblem struct {
	Direction string `json:"direction"`
	Message   string `json:"message"`
	Problem   string `json:"problem"`
	Count     int    `json:"count"`
	CallID    string `json:"callId,omitempty"`
	Instance  string `json:"instance,omitempty"`
	Example   string `json:"example,omitempty"`
}

func FromResult(result sipcheck.Result) Verdict {
	verdict := Verdict{
		Passed: result.Passed, Execution: result.Execution, Error: result.Error, Metrics: result.Metrics,
		Checks: result.Checks, Gates: result.Gates, CallChecks: result.CallChecks,
	}
	problems := result.ProtocolChecks[:min(len(result.ProtocolChecks), 100)]
	if len(problems) != 0 {
		verdict.ProtocolChecks = make([]ProtocolProblem, len(problems))
		for i, problem := range problems {
			verdict.ProtocolChecks[i] = ProtocolProblem{
				Direction: problem.Direction, Message: problem.Message, Problem: problem.Problem, Count: problem.Count,
				CallID: problem.CallID, Instance: problem.Instance, Example: problem.Example,
			}
		}
	}
	return verdict
}

type Run struct {
	ID         int64   `json:"id"`
	ScenarioID string  `json:"scenarioId"`
	StartedAt  int64   `json:"startedAt"`
	FinishedAt int64   `json:"finishedAt"`
	Revision   string  `json:"revision"`
	Verdict    Verdict `json:"verdict"`
}

type Page struct {
	Runs           []Run `json:"runs"`
	NextBefore     int64 `json:"nextBefore"`
	PinnedBaseline *Run  `json:"pinnedBaseline"`
}

type RecentRun struct {
	ID           int64    `json:"id"`
	ScenarioID   string   `json:"scenarioId"`
	ScenarioName string   `json:"scenarioName"`
	FinishedAt   int64    `json:"finishedAt"`
	Passed       bool     `json:"passed"`
	Execution    string   `json:"execution"`
	ASR          *float64 `json:"asr"`
	P95          *float64 `json:"p95"`
	MOS          *float64 `json:"mos"`
}

type Outcome struct {
	Result       sipcheck.Result `json:"result"`
	TestRunID    int64           `json:"testRunId,omitempty"`
	LogRunID     string          `json:"logRunId,omitempty"`
	HistoryError string          `json:"historyError"`
}

type Repository interface {
	SaveTestRun(ctx context.Context, run Run) error
	ListTestRuns(ctx context.Context, scenarioID string, before int64) (Page, error)
}
