package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"text/tabwriter"
	"time"

	"github.com/google/uuid"
	"teleflow/internal/adapters/sip/diago"
	logsqlite "teleflow/internal/adapters/sqlite/runlog"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	"teleflow/internal/app/runlog"
	"teleflow/internal/config"
	executionports "teleflow/internal/core/execution/ports"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

const (
	exitSuccess     = 0
	exitFailure     = 1
	exitUsage       = 2
	exitTimeout     = 124
	exitInterrupted = 130
)

type commandConfig struct {
	name       string
	jsonOutput bool
	dbPath     string
	scenarioID string
	port       int
	timeout    time.Duration
	timeoutSet bool
	test       testOptions
	help       bool
	logDBPath  string
	noLogDB    bool
	logs       logsOptions
}

type scenarioRepository interface {
	ListScenarios(ctx context.Context, projectID string) ([]scenariodomain.ScenarioListItem, error)
	Close() error
}

type scenarioRunner interface {
	SetEventEmitter(appexecution.EventEmitter)
	StartScenario(scenarioID string) error
	StopScenario() error
}

type cli struct {
	out           io.Writer
	errOut        io.Writer
	defaultDBPath func() (string, error)
	openRepo      func(dbPath string) (scenarioRepository, error)
	newRunner     func(repo executionports.ScenarioRepository) scenarioRunner
}

func newCLI(out, errOut io.Writer) *cli {
	return &cli{
		out:           out,
		errOut:        errOut,
		defaultDBPath: config.ScenarioDBPath,
		openRepo: func(dbPath string) (scenarioRepository, error) {
			return scenariosqlite.NewRepository(dbPath)
		},
		newRunner: func(repo executionports.ScenarioRepository) scenarioRunner {
			service := appexecution.NewService(diago.NewEngine(repo))
			service.SetLoggerFactory(runlog.NewLogger)
			return service
		},
	}
}

func (c *cli) execute(args []string) int {
	cfg, err := parseCommand(args)
	if err != nil {
		fmt.Fprintln(c.errOut, err)
		printUsage(c.errOut)
		return exitUsage
	}
	if cfg.help {
		printUsage(c.out)
		return exitSuccess
	}
	if cfg.name == "logs" {
		return c.executeLogs(cfg)
	}

	dbPath := cfg.dbPath
	if dbPath == "" {
		var err error
		dbPath, err = c.defaultDBPath()
		if err != nil {
			fmt.Fprintln(c.errOut, err)
			return exitFailure
		}
	}

	switch cfg.name {
	case "list":
		return c.executeList(dbPath, cfg.jsonOutput)
	case "run":
		return c.executeRun(dbPath, cfg)
	case "serve":
		return c.executeServe(dbPath, cfg.port)
	default:
		fmt.Fprintf(c.errOut, "unknown command %q\n", cfg.name)
		printUsage(c.errOut)
		return exitUsage
	}
}

func (c *cli) executeList(dbPath string, jsonOutput bool) int {
	repo, err := c.openRepo(dbPath)
	if err != nil {
		fmt.Fprintf(c.errOut, "failed to open database: %v\n", err)
		return exitFailure
	}
	defer repo.Close()

	scenarios, err := repo.ListScenarios(context.Background(), "default")
	if err != nil {
		fmt.Fprintf(c.errOut, "failed to list scenarios: %v\n", err)
		return exitFailure
	}

	if jsonOutput {
		enc := json.NewEncoder(c.out)
		if err := enc.Encode(scenarios); err != nil {
			fmt.Fprintf(c.errOut, "failed to encode scenarios: %v\n", err)
			return exitFailure
		}
		return exitSuccess
	}

	if len(scenarios) == 0 {
		fmt.Fprintln(c.out, "No scenarios found.")
		return exitSuccess
	}

	tw := tabwriter.NewWriter(c.out, 0, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "ID\tNAME\tUPDATED")
	for _, item := range scenarios {
		fmt.Fprintf(tw, "%s\t%s\t%s\n", item.ID, item.Name, item.UpdatedAt.Format(time.RFC3339))
	}
	if err := tw.Flush(); err != nil {
		fmt.Fprintf(c.errOut, "failed to write scenarios: %v\n", err)
		return exitFailure
	}
	return exitSuccess
}

func (c *cli) executeRun(dbPath string, cfg commandConfig) int {
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		fmt.Fprintf(c.errOut, "failed to open database: %v\n", err)
		return exitFailure
	}
	defer repo.Close()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(sigCh)

	logPath := cfg.logDBPath
	if cfg.noLogDB {
		logPath = ""
	} else if logPath == "" {
		logPath = filepath.Join(filepath.Dir(dbPath), "logs.db")
	}
	scenarioName := cfg.scenarioID
	if scenario, loadErr := repo.LoadScenario(context.Background(), cfg.scenarioID); loadErr == nil {
		scenarioName = scenario.Name
	}
	return runScenarioWithRunner(c.newRunner(repo), runOptions{
		scenarioID:     cfg.scenarioID,
		scenarioName:   scenarioName,
		logDBPath:      logPath,
		baselineDBPath: c.baselineDBPath(cfg),
		jsonOutput:     cfg.jsonOutput,
		timeout:        cfg.timeout,
		timeoutSet:     cfg.timeoutSet,
		test:           cfg.test,
		out:            c.out,
		errOut:         c.errOut,
		signals:        sigCh,
	})
}

func parseCommand(args []string) (commandConfig, error) {
	if len(args) == 0 {
		return commandConfig{}, errors.New("missing command")
	}

	if args[0] == "help" || args[0] == "--help" || args[0] == "-h" {
		return commandConfig{help: true}, nil
	}

	cfg := commandConfig{name: args[0]}
	rest := args[1:]

	switch cfg.name {
	case "list":
		positionals, err := parseFlags(rest, &cfg, false)
		if err != nil {
			return commandConfig{}, err
		}
		if len(positionals) != 0 {
			return commandConfig{}, fmt.Errorf("list does not accept positional arguments: %s", strings.Join(positionals, " "))
		}
	case "run":
		positionals, err := parseFlags(rest, &cfg, true)
		if err != nil {
			return commandConfig{}, err
		}
		if len(positionals) != 1 {
			return commandConfig{}, errors.New("run requires exactly one scenario id")
		}
		cfg.scenarioID = positionals[0]
	case "serve":
		cfg.port = 9031
		positionals, err := parseFlags(rest, &cfg, false)
		if err != nil {
			return commandConfig{}, err
		}
		if len(positionals) != 0 || cfg.jsonOutput {
			return commandConfig{}, errors.New("serve accepts only --db and --port")
		}
	case "logs":
		if err := parseLogsCommand(rest, &cfg); err != nil {
			return commandConfig{}, err
		}
	default:
		return commandConfig{}, fmt.Errorf("unknown command %q", cfg.name)
	}

	return cfg, nil
}

func parseFlags(args []string, cfg *commandConfig, allowTimeout bool) ([]string, error) {
	positionals := make([]string, 0, 1)
	for i := 0; i < len(args); i++ {
		arg := args[i]
		flag, value, hasValue := strings.Cut(arg, "=")
		switch {
		case arg == "--json":
			cfg.jsonOutput = true
		case arg == "--no-log-db":
			if !allowTimeout {
				return nil, errors.New("--no-log-db is only valid for run")
			}
			cfg.noLogDB = true
		case flag == "--log-db":
			if !allowTimeout {
				return nil, errors.New("--log-db is only valid for run")
			}
			if !hasValue && i+1 < len(args) {
				i++
				value = args[i]
			}
			if value == "" {
				return nil, errors.New("--log-db requires a path")
			}
			cfg.logDBPath = value
		case arg == "--db":
			i++
			if i >= len(args) || args[i] == "" {
				return nil, errors.New("--db requires a path")
			}
			cfg.dbPath = args[i]
		case strings.HasPrefix(arg, "--db="):
			cfg.dbPath = strings.TrimPrefix(arg, "--db=")
			if cfg.dbPath == "" {
				return nil, errors.New("--db requires a path")
			}
		case arg == "--timeout":
			if !allowTimeout {
				return nil, errors.New("--timeout is only valid for run")
			}
			i++
			if i >= len(args) || args[i] == "" {
				return nil, errors.New("--timeout requires a duration")
			}
			timeout, err := parsePositiveDuration(args[i], "--timeout")
			if err != nil {
				return nil, err
			}
			cfg.timeout = timeout
			cfg.timeoutSet = true
		case strings.HasPrefix(arg, "--timeout="):
			if !allowTimeout {
				return nil, errors.New("--timeout is only valid for run")
			}
			timeout, err := parsePositiveDuration(strings.TrimPrefix(arg, "--timeout="), "--timeout")
			if err != nil {
				return nil, err
			}
			cfg.timeout = timeout
			cfg.timeoutSet = true
		case flag == "--port":
			if cfg.name != "serve" {
				return nil, errors.New("--port is only valid for serve")
			}
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
				i++
				value = args[i]
			}
			port, err := strconv.Atoi(value)
			if err != nil || port < 1 || port > 65535 {
				return nil, errors.New("--port requires a port from 1 to 65535")
			}
			cfg.port = port
		case flag == "--expect-response" || flag == "--expect-call" || flag == "--expect-link" || flag == "--expect-transfer" || flag == "--expect-ringgroup" || flag == "--expect-prack" || flag == "--expect-session" || flag == "--gate" || flag == "--report-json" || flag == "--junit" || flag == "--report-html":
			if cfg.name != "run" {
				return nil, fmt.Errorf("%s is only valid for run", flag)
			}
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "--") {
				i++
				value = args[i]
			}
			if err := cfg.test.setFlag(flag, value); err != nil {
				return nil, err
			}
		case strings.HasPrefix(arg, "-"):
			return nil, fmt.Errorf("unknown flag %s", arg)
		default:
			positionals = append(positionals, arg)
		}
	}
	return positionals, nil
}

func parsePositiveDuration(raw, flagName string) (time.Duration, error) {
	timeout, err := time.ParseDuration(raw)
	if err != nil {
		return 0, fmt.Errorf("invalid %s duration: %w", flagName, err)
	}
	if timeout <= 0 {
		return 0, fmt.Errorf("%s must be greater than 0", flagName)
	}
	return timeout, nil
}

func printUsage(w io.Writer) {
	fmt.Fprintln(w, "Usage:")
	fmt.Fprintln(w, "  teleflow list [--json] [--db path]")
	fmt.Fprintln(w, "  teleflow run <scenario-id> [--json] [--db path] [--timeout 30s] [--log-db path | --no-log-db]")
	fmt.Fprintln(w, "               [--expect-response METHOD=CODE]... [--expect-call 'TX INVITE -> RX INVITE=200 <= 1500ms']...")
	fmt.Fprintln(w, `               [--expect-link '"Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms']...`)
	fmt.Fprintln(w, `               [--expect-transfer '"Transferor" VIA "Peer" TO "Target" NUMBER 300']...`)
	fmt.Fprintln(w, `               [--expect-ringgroup 'caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 <= 500ms']...`)
	fmt.Fprintln(w, `               [--expect-prack 'RX INVITE=183 ON "Caller" <= 1000ms']...`)
	fmt.Fprintln(w, `               [--expect-session 'TX INVITE ON caller REFRESH UPDATE CYCLES 2']...`)
	fmt.Fprintln(w, "               [--gate asr>=99,p95<=300] [--report-json path] [--junit path] [--report-html path]")
	fmt.Fprintln(w, "  teleflow logs list [--log-db path | --db path] [--scenario id] [--outcome o] [--limit n] [--json]")
	fmt.Fprintln(w, "  teleflow logs show <run-id> [--log-db path | --db path] [--call sip-call-id] [--level level[,level]] [--json]")
	fmt.Fprintln(w, "  teleflow logs calls <run-id> [--log-db path | --db path] [--result passed|failed|incomplete] [--json]")
	fmt.Fprintln(w, "  teleflow logs search <query> [--log-db path | --db path] [--scenario id] [--result passed|failed|incomplete] [--limit n] [--json]")
	fmt.Fprintln(w, "  teleflow logs compare <base-run-id> <other-run-id> [--log-db path | --db path] [--changed] [--json]")
	fmt.Fprintln(w, "  teleflow logs export <run-id> -o file.zip [--log-db path | --db path]")
	fmt.Fprintln(w, "  TELEFLOW_API_TOKEN=<token> teleflow serve [--db path] [--port 9031]")
}

type runOptions struct {
	scenarioID     string
	scenarioName   string
	logDBPath      string
	baselineDBPath string
	jsonOutput     bool
	timeout        time.Duration
	timeoutSet     bool
	test           testOptions
	out            io.Writer
	errOut         io.Writer
	signals        <-chan os.Signal
}

type terminalEvent struct {
	name   string
	reason string
}

type runEmitter struct {
	mu         sync.Mutex
	out        io.Writer
	jsonOutput bool
	terminal   chan terminalEvent
	closed     bool
	tracker    *sipcheck.Tracker
	logSink    runlog.Sink
	logRunID   string
	sequence   int64
}

func (e *runEmitter) Emit(eventName string, data map[string]interface{}) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if e.closed {
		return
	}
	if sequence, ok := data["sequence"].(int64); ok && sequence > e.sequence {
		e.sequence = sequence
	} else if !ok {
		e.sequence++
		if data == nil {
			data = make(map[string]any)
		}
		data["sequence"] = e.sequence
	}
	if e.logSink != nil {
		if entry, ok := runlog.FromPayload(e.logRunID, eventName, data); ok {
			e.logSink.Append(entry)
		}
	}
	if (eventName == appexecution.EventActionLog || eventName == appexecution.EventRTPQuality || eventName == executionports.EventEarlyMedia) && e.tracker != nil {
		e.tracker.Observe(data)
	}

	if e.jsonOutput {
		_ = json.NewEncoder(e.out).Encode(map[string]interface{}{
			"event": eventName,
			"data":  data,
		})
	} else {
		e.writeTextEvent(eventName, data)
	}

	switch eventName {
	case appexecution.EventCompleted, appexecution.EventFailed, appexecution.EventStopped:
		e.closed = true
		reason, _ := data["error"].(string)
		e.terminal <- terminalEvent{name: eventName, reason: reason}
	}
}

func (e *runEmitter) writeTextEvent(eventName string, data map[string]interface{}) {
	switch eventName {
	case appexecution.EventActionLog:
		level, _ := data["level"].(string)
		message, _ := data["message"].(string)
		if level == "" {
			level = "info"
		}
		if message != "" {
			fmt.Fprintf(e.out, "[%s] %s\n", level, message)
		}
	case appexecution.EventStarted:
		scenarioID, _ := data["scenarioId"].(string)
		if scenarioID == "" {
			fmt.Fprintln(e.out, "started")
		} else {
			fmt.Fprintf(e.out, "started %s\n", scenarioID)
		}
	case appexecution.EventCompleted:
		scenarioID, _ := data["scenarioId"].(string)
		if scenarioID == "" {
			fmt.Fprintln(e.out, "completed")
		} else {
			fmt.Fprintf(e.out, "completed %s\n", scenarioID)
		}
	case appexecution.EventFailed:
		errMsg, _ := data["error"].(string)
		if errMsg == "" {
			errMsg = "scenario failed"
		}
		fmt.Fprintf(e.out, "failed: %s\n", errMsg)
	case appexecution.EventStopped:
		fmt.Fprintln(e.out, "stopped")
	}
}

func runScenarioWithRunner(runner scenarioRunner, opts runOptions) int {
	emitter := &runEmitter{out: opts.out, jsonOutput: opts.jsonOutput, terminal: make(chan terminalEvent, 1)}
	var logStore *logsqlite.Store
	var logRun runlog.Run
	if opts.logDBPath != "" {
		var err error
		logStore, err = openLogStore(opts.logDBPath, opts.baselineDBPath)
		if err != nil {
			fmt.Fprintf(opts.errOut, "run log storage unavailable: %v\n", err)
		} else {
			defer logStore.Close()
			logRun = runlog.Run{ID: uuid.NewString(), Kind: "cli", ScenarioID: opts.scenarioID, ScenarioName: opts.scenarioName, StartedAt: time.Now().UnixMilli(), Outcome: "running"}
			logStore.Start(logRun)
			emitter.logSink, emitter.logRunID = logStore, logRun.ID
		}
	}
	if opts.test.enabled() {
		emitter.tracker = sipcheck.NewTracker(opts.test.expectations, opts.test.htmlPath != "")
	}
	code, execution, reason := executeScenario(runner, opts, emitter)

	emitter.mu.Lock()
	emitter.closed = true
	emitter.mu.Unlock()
	if logStore != nil {
		logRun.Outcome = execution
		if execution == "start_failed" || execution == "timed_out" || execution == "interrupted" {
			logRun.Outcome = "failed"
		}
		logRun.Error, logRun.FinishedAt = reason, time.Now().UnixMilli()
	}
	if !opts.test.enabled() {
		if logStore != nil {
			logStore.Finish(logRun, nil)
		}
		return code
	}

	result := emitter.tracker.Finish(execution, reason, opts.test.gates)
	if logStore != nil {
		if execution == "completed" && !result.Passed {
			logRun.Outcome = "failed"
		}
		logStore.Finish(logRun, testhistory.FromResult(result))
	}
	report := runReport{
		ScenarioID: opts.scenarioID, LogRunID: emitter.logRunID, Result: "PASS", Execution: execution, Error: reason,
		Checks: result.Checks, CallChecks: result.CallChecks, Metrics: result.Metrics, Gates: result.Gates,
		ProtocolChecks: exportedProtocolChecks(result.ProtocolChecks),
	}
	if !result.Passed && code == exitSuccess {
		code = exitFailure
	}
	if code != exitSuccess {
		report.Result = "FAIL"
	}
	if err := errors.Join(
		writeReportFile(opts.test.jsonPath, report.writeJSON),
		writeReportFile(opts.test.junitPath, report.writeJUnit),
		writeReportFile(opts.test.htmlPath, func(w io.Writer) error {
			return report.writeHTML(w, result.Evidence)
		}),
		report.writeOutput(opts.out, opts.jsonOutput),
	); err != nil {
		fmt.Fprintf(opts.errOut, "failed to write test results: %v\n", err)
		if code == exitSuccess {
			return exitFailure
		}
	}
	return code
}

func executeScenario(runner scenarioRunner, opts runOptions, emitter *runEmitter) (code int, execution, reason string) {
	runner.SetEventEmitter(emitter)
	early := sipcheck.RequiresEarlyMedia(opts.test.expectations)
	markers := sipcheck.RequiresLinkMarkers(opts.test.expectations)
	audio := sipcheck.RequiresConnectedAudio(opts.test.expectations)
	transfers := sipcheck.RequiresTransferChecks(opts.test.expectations)
	resume := sipcheck.RequiresResumeAudio(opts.test.expectations)
	ringGroups := sipcheck.RequiresRingGroupChecks(opts.test.expectations)
	prack := sipcheck.RequiresPRACKChecks(opts.test.expectations)
	sessionTimer := sipcheck.RequiresSessionTimerChecks(opts.test.expectations)
	routing := sipcheck.RequiresRoutingHeaderChecks(opts.test.expectations)
	nat := sipcheck.RequiresNATChecks(opts.test.expectations)
	if early || markers || audio || transfers || resume || ringGroups || prack || sessionTimer || routing || nat {
		contextual, ok := runner.(interface{ SetContext(context.Context) })
		if !ok {
			reason := "runner does not support the requested SIP observation options"
			fmt.Fprintln(opts.errOut, reason)
			return exitFailure, "start_failed", reason
		}
		ctx := context.Background()
		if early {
			ctx = executionports.WithEarlyMediaChecks(ctx)
		}
		if markers {
			ctx = executionports.WithLinkMarkers(ctx)
		}
		if audio {
			ctx = executionports.WithConnectedAudioChecks(ctx)
		}
		if resume {
			ctx = executionports.WithResumeAudioChecks(ctx)
		}
		if transfers {
			ctx = executionports.WithTransferChecks(ctx)
		}
		if ringGroups {
			ctx = executionports.WithRingGroupChecks(ctx)
		}
		if prack {
			ctx = executionports.WithPRACKChecks(ctx)
		}
		if sessionTimer {
			ctx = executionports.WithSessionTimerChecks(ctx)
		}
		if routing {
			ctx = executionports.WithRoutingHeaderChecks(ctx)
		}
		if nat {
			ctx = executionports.WithNATChecks(ctx)
		}
		contextual.SetContext(ctx)
	}

	if err := runner.StartScenario(opts.scenarioID); err != nil {
		fmt.Fprintf(opts.errOut, "failed to start scenario: %v\n", err)
		return exitFailure, "start_failed", err.Error()
	}

	var timeoutCh <-chan time.Time
	var timer *time.Timer
	if opts.timeoutSet {
		timer = time.NewTimer(opts.timeout)
		timeoutCh = timer.C
		defer timer.Stop()
	}

	select {
	case terminal := <-emitter.terminal:
		switch terminal.name {
		case appexecution.EventCompleted:
			return exitSuccess, "completed", ""
		case appexecution.EventFailed:
			reason := terminal.reason
			if reason == "" {
				reason = "scenario failed"
			}
			return exitFailure, "failed", reason
		default:
			return exitFailure, "stopped", "scenario stopped before completion"
		}
	case <-timeoutCh:
		_ = runner.StopScenario()
		return exitTimeout, "timed_out", fmt.Sprintf("scenario timed out after %s", opts.timeout)
	case <-opts.signals:
		_ = runner.StopScenario()
		return exitInterrupted, "interrupted", "scenario interrupted"
	}
}
