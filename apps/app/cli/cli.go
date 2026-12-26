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
	"teleflow/internal/app/entitlement"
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
	name         string
	jsonOutput   bool
	dbPath       string
	bundlePath   string
	suitePath    string
	gatewayPath  string
	scenarioID   string
	scenarioName string
	load         loadOptions
	progress     string
	outputDir    string
	port         int
	timeout      time.Duration
	timeoutSet   bool
	test         testOptions
	help         bool
	logDBPath    string
	noLogDB      bool
	logs         logsOptions
}

type scenarioRepository interface {
	ListScenarios(ctx context.Context, projectID string) ([]scenariodomain.ScenarioListItem, error)
	Close() error
}

type scenarioRunner interface {
	SetContext(context.Context)
	SetEventEmitter(appexecution.EventEmitter)
	StartScenario(scenarioID string, approval *executionports.RegisterApproval) error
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
			engine := diago.NewEngine(repo)
			service := appexecution.NewService(engine)
			service.SetLoggerFactory(runlog.NewLogger)
			return &cliRunner{service, engine, engine}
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
	switch cfg.name {
	case "logs":
		return c.executeLogs(cfg)
	case "check", "check-webrtc":
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		if cfg.name == "check-webrtc" {
			if cfg.gatewayPath != "" {
				ctx, err = entitlement.AuthorizeProRun(ctx)
				if err != nil {
					fmt.Fprintln(c.errOut, err)
					return exitFailure
				}
			}
			return c.executeWebRTCCheck(ctx, cfg)
		}
		return c.executeCheck(ctx, cfg)
	}

	ctx := context.Background()
	if cfg.name == "run" {
		ctx, err = entitlement.AuthorizeProRun(ctx)
		if err != nil {
			fmt.Fprintln(c.errOut, err)
			return exitFailure
		}
		if cfg.bundlePath != "" {
			return c.executeBundle(ctx, cfg)
		}
		if cfg.suitePath != "" {
			return c.executeBundleSuite(ctx, cfg)
		}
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
		return c.executeRun(ctx, dbPath, cfg)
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

func (c *cli) executeRun(parent context.Context, dbPath string, cfg commandConfig) int {
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		fmt.Fprintf(c.errOut, "failed to open database: %v\n", err)
		return exitFailure
	}
	defer repo.Close()

	ctx, stop := signal.NotifyContext(parent, os.Interrupt, syscall.SIGTERM)
	defer stop()

	if cfg.scenarioName != "" {
		cfg.scenarioID, err = scenarioByName(ctx, repo, cfg.scenarioName)
		if err != nil {
			fmt.Fprintln(c.errOut, err)
			return exitFailure
		}
	}
	if stored, loadErr := repo.LoadScenario(ctx, cfg.scenarioID); loadErr == nil {
		cleanFlow, _, err := scenariodomain.SplitRegisterAuth(stored.FlowData)
		if err != nil {
			fmt.Fprintln(c.errOut, err)
			return exitFailure
		}
		if cleanFlow != stored.FlowData {
			fmt.Fprintln(c.errOut, "register_profile_migration_required")
			return exitFailure
		}
	}
	production, err := config.ProductionDatabase(dbPath)
	if err != nil {
		fmt.Fprintln(c.errOut, "cannot check workspace protection:", err)
		return exitFailure
	}
	var source executionports.ScenarioRepository = repo
	if production || cfg.load != (loadOptions{}) || cfg.progress != "" {
		scenario, err := repo.LoadScenario(ctx, cfg.scenarioID)
		if err != nil {
			fmt.Fprintln(c.errOut, "load scenario:", err)
			return exitFailure
		}
		if production {
			if err := guardProduction(scenario.FlowData, cfg.load); err != nil {
				fmt.Fprintln(c.errOut, err)
				return exitFailure
			}
		}
		if cfg.load != (loadOptions{}) || cfg.progress != "" {
			cfg.load.poolID, err = prepareLoad(scenario, cfg.load)
			if err != nil {
				fmt.Fprintln(c.errOut, err)
				return exitUsage
			}
		}
		source = memoryScenarioRepository{*scenario}
	}

	logPath := cfg.logDBPath
	if cfg.noLogDB {
		logPath = ""
	} else if logPath == "" {
		logPath = filepath.Join(filepath.Dir(dbPath), "logs.db")
	}
	return runScenarioWithRunner(c.newRunner(source), runOptions{
		scenarioID: cfg.scenarioID,
		load:       cfg.load,
		progress:   cfg.progress,
		parent:     ctx,
		scenarioName: func(ctx context.Context) string {
			scenario, err := source.LoadScenario(ctx, cfg.scenarioID)
			if err != nil {
				return cfg.scenarioID
			}
			return scenario.Name
		},
		logDBPath:      logPath,
		baselineDBPath: c.baselineDBPath(cfg),
		jsonOutput:     cfg.jsonOutput,
		timeout:        cfg.timeout,
		timeoutSet:     cfg.timeoutSet,
		test:           cfg.test,
		out:            c.out,
		errOut:         c.errOut,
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
		positionals, err := parseFlags(rest, &cfg)
		if err != nil {
			return commandConfig{}, err
		}
		if len(positionals) != 0 {
			return commandConfig{}, fmt.Errorf("list does not accept positional arguments: %s", strings.Join(positionals, " "))
		}
	case "run":
		positionals, err := parseFlags(rest, &cfg)
		if err != nil {
			return commandConfig{}, err
		}
		if cfg.load.live && cfg.jsonOutput {
			return commandConfig{}, errors.New("--live cannot be combined with --json; use --report-json instead")
		}
		if cfg.scenarioName != "" && (len(positionals) > 0 || cfg.portableRunFlag() != "") {
			return commandConfig{}, errors.New("--scenario cannot be combined with an ID, bundle or suite")
		}
		if cfg.suitePath != "" && (cfg.load != (loadOptions{}) || cfg.progress != "") {
			return commandConfig{}, errors.New("--suite does not accept single-run load controls")
		}
		if cfg.bundlePath != "" && cfg.suitePath != "" {
			return commandConfig{}, errors.New("--suite cannot be combined with --bundle")
		}
		if source := cfg.portableRunFlag(); source != "" {
			if len(positionals) != 0 {
				return commandConfig{}, fmt.Errorf("%s cannot be combined with a scenario id", source)
			}
			if cfg.outputDir == "" {
				return commandConfig{}, fmt.Errorf("%s requires --output-dir", source)
			}
			if cfg.dbPath != "" || cfg.logDBPath != "" || cfg.noLogDB {
				return commandConfig{}, fmt.Errorf("%s does not accept database flags", source)
			}
			if cfg.test.enabled() {
				return commandConfig{}, fmt.Errorf("%s does not accept expectation, gate, or report path overrides", source)
			}
			if cfg.suitePath != "" && cfg.jsonOutput {
				return commandConfig{}, errors.New("--json is not valid for --suite; it always writes JSON reports")
			}
			if !cfg.timeoutSet {
				cfg.timeout = cfg.load.duration + cfg.load.holdTime + defaultBundleTimeout
			}
			break
		}
		if cfg.outputDir != "" {
			return commandConfig{}, errors.New("run --output-dir requires --bundle or --suite")
		}
		if cfg.scenarioName == "" {
			if len(positionals) != 1 {
				return commandConfig{}, errors.New("run requires exactly one scenario id or --scenario name")
			}
			cfg.scenarioID = positionals[0]
		}
	case "check", "check-webrtc":
		if cfg.name == "check-webrtc" && len(rest) == 1 && (rest[0] == "--help" || rest[0] == "-h") {
			cfg.help = true
			return cfg, nil
		}
		cfg.timeout = defaultCheckTimeout
		positionals, err := parseFlags(rest, &cfg)
		if err != nil {
			return commandConfig{}, err
		}
		if len(positionals) != 0 {
			return commandConfig{}, fmt.Errorf("%s does not accept positional arguments", cfg.name)
		}
		if cfg.outputDir == "" {
			return commandConfig{}, fmt.Errorf("%s requires --output-dir", cfg.name)
		}
	case "serve":
		cfg.port = 9031
		positionals, err := parseFlags(rest, &cfg)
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

func (cfg commandConfig) portableRunFlag() string {
	if cfg.suitePath != "" {
		return "--suite"
	}
	if cfg.bundlePath != "" {
		return "--bundle"
	}
	return ""
}

func parseFlags(args []string, cfg *commandConfig) ([]string, error) {
	positionals := make([]string, 0, 1)
	for i := 0; i < len(args); i++ {
		arg := args[i]
		flag, value, hasValue := strings.Cut(arg, "=")
		switch {
		case arg == "--json":
			if cfg.name == "check" || cfg.name == "check-webrtc" {
				return nil, fmt.Errorf("--json is not valid for %s; it always writes JSON reports", cfg.name)
			}
			cfg.jsonOutput = true
		case arg == "--live":
			if cfg.name != "run" || cfg.load.live {
				return nil, errors.New("--live can only be used once with run")
			}
			cfg.load.live = true
		case flag == "--scenario" || flag == "--pool" || flag == "--cps" || flag == "--max-call" || flag == "--concurrency" || flag == "--duration" || flag == "--hold-time" || flag == "--progress":
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "--") {
				i++
				value = args[i]
			}
			if err := cfg.setPerformanceFlag(flag, value); err != nil {
				return nil, err
			}
		case arg == "--no-log-db":
			if cfg.name != "run" {
				return nil, errors.New("--no-log-db is only valid for run")
			}
			cfg.noLogDB = true
		case flag == "--log-db":
			if cfg.name != "run" {
				return nil, errors.New("--log-db is only valid for run")
			}
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "--") {
				i++
				value = args[i]
			}
			if value == "" {
				return nil, errors.New("--log-db requires a path")
			}
			cfg.logDBPath = value
		case flag == "--db":
			if cfg.name == "check" {
				return nil, errors.New("--db is not valid for check; check uses built-in scenarios")
			}
			if cfg.name == "check-webrtc" {
				return nil, errors.New("--db is not valid for check-webrtc; it runs without a scenario database")
			}
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "--") {
				i++
				value = args[i]
			}
			if value == "" {
				return nil, errors.New("--db requires a path")
			}
			cfg.dbPath = value
		case flag == "--bundle" || flag == "--suite" || flag == "--gateway":
			command := "run"
			if flag == "--gateway" {
				command = "check-webrtc"
			}
			if cfg.name != command {
				return nil, fmt.Errorf("%s is only valid for %s", flag, command)
			}
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
				i++
				value = args[i]
			}
			if value == "" {
				return nil, fmt.Errorf("%s requires a file path", flag)
			}
			path := &cfg.bundlePath
			switch flag {
			case "--suite":
				path = &cfg.suitePath
			case "--gateway":
				path = &cfg.gatewayPath
			}
			if *path != "" {
				return nil, fmt.Errorf("%s accepts only one %s", command, flag)
			}
			*path = value
		case flag == "--output-dir":
			if cfg.name != "run" && cfg.name != "check" && cfg.name != "check-webrtc" {
				return nil, errors.New("--output-dir is only valid for bundle and suite runs, check and check-webrtc")
			}
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
				i++
				value = args[i]
			}
			if value == "" {
				return nil, errors.New("--output-dir requires a new directory path")
			}
			cfg.outputDir = value
		case flag == "--timeout":
			if cfg.name != "run" && cfg.name != "check" && cfg.name != "check-webrtc" {
				return nil, errors.New("--timeout is only valid for run, check and check-webrtc")
			}
			if !hasValue && i+1 < len(args) {
				i++
				value = args[i]
			}
			if value == "" {
				return nil, errors.New("--timeout requires a duration")
			}
			timeout, err := parsePositiveDuration(value, "--timeout")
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
		case flag == "--expect-response" || flag == "--expect-call" || flag == "--expect-link" || flag == "--expect-transfer" || flag == "--expect-ringgroup" || flag == "--expect-prack" || flag == "--expect-session" || flag == "--gate" || flag == "--report-json" || flag == "--junit" || flag == "--report-html" || flag == "--report-calls":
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
	fmt.Fprintln(w, "  teleflow run (<scenario-id> | --scenario NAME) [--json] [--db path] [--timeout 30s] [--log-db path | --no-log-db]")
	fmt.Fprintln(w, "               [--pool ID] [--cps N] [--max-call N] [--concurrency N] [--duration 30m] [--hold-time 10s]")
	fmt.Fprintln(w, "               [--progress new.ndjson] [--live (+/- CPS, P pause/resume, D drain, Q stop)]")
	fmt.Fprintln(w, "               [--expect-response METHOD=CODE]... [--expect-call 'TX INVITE -> RX INVITE=200 <= 1500ms']...")
	fmt.Fprintln(w, `               [--expect-link '"Caller A" -> "Receiver B" BY TOKEN TO 4002 <= 1500ms']...`)
	fmt.Fprintln(w, `               [--expect-transfer '"Transferor" VIA "Peer" TO "Target" NUMBER 300']...`)
	fmt.Fprintln(w, `               [--expect-ringgroup 'caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 <= 500ms']...`)
	fmt.Fprintln(w, `               [--expect-prack 'RX INVITE=183 ON "Caller" <= 1000ms']...`)
	fmt.Fprintln(w, `               [--expect-session 'TX INVITE ON caller REFRESH UPDATE CYCLES 2']...`)
	fmt.Fprintln(w, "               [--gate asr>=99,p95<=300] [--report-json path] [--junit path] [--report-html path]")
	fmt.Fprintln(w, "               [--report-calls path (NDJSON)]")
	fmt.Fprintln(w, "  teleflow run --bundle file --output-dir new-directory [--timeout 30s] [--json]")
	fmt.Fprintln(w, "  teleflow run --suite file --output-dir new-directory [--timeout 30s (per case)]")
	fmt.Fprintln(w, "  teleflow check --output-dir new-directory [--timeout 30s (per check)]")
	fmt.Fprintln(w, "  teleflow check-webrtc --output-dir new-directory [--timeout 30s]")
	fmt.Fprintln(w, "  teleflow check-webrtc --gateway gateway.json --output-dir new-directory [--timeout 30s]")
	fmt.Fprintln(w, "  teleflow logs list [--log-db path | --db path] [--scenario id] [--outcome o] [--limit n] [--json]")
	fmt.Fprintln(w, "  teleflow logs show <run-id> [--log-db path | --db path] [--call sip-call-id] [--level level[,level]] [--json]")
	fmt.Fprintln(w, "  teleflow logs calls <run-id> [--log-db path | --db path] [--result passed|failed|incomplete] [--json]")
	fmt.Fprintln(w, "  teleflow logs search <query> [--log-db path | --db path] [--scenario id] [--result passed|failed|incomplete] [--limit n] [--json]")
	fmt.Fprintln(w, "  teleflow logs compare <base-run-id> <other-run-id> [--log-db path | --db path] [--changed] [--json]")
	fmt.Fprintln(w, "  teleflow logs export <run-id> -o file.zip [--log-db path | --db path]")
	fmt.Fprintln(w, "  TELEFLOW_API_TOKEN=<token> teleflow serve [--db path] [--port 9031]")
}

type runOptions struct {
	load           loadOptions
	progress       string
	scenarioID     string
	scenarioName   func(context.Context) string
	logDBPath      string
	baselineDBPath string
	jsonOutput     bool
	timeout        time.Duration
	timeoutSet     bool
	test           testOptions
	out            io.Writer
	errOut         io.Writer
	parent         context.Context
	bundle         *bundleDiagnostics
}

type terminalEvent struct {
	name   string
	reason string
}

type runEmitter struct {
	monitor    *liveMonitor
	progress   *progressWriter
	poolID     string
	mu         sync.Mutex
	out        io.Writer
	jsonOutput bool
	terminal   chan terminalEvent
	closed     bool
	checker    *sipcheck.RunChecker
	calls      *callTrace
	logSink    runlog.Sink
	logRunID   string
	sequence   int64
	bundle     *bundleDiagnostics
}

func (e *runEmitter) ObservePoolLoad(sample executionports.PoolLoadSample) {
	e.Emit(executionports.EventPoolLoad, map[string]any{"sample": sample})
}

func (e *runEmitter) Emit(eventName string, data map[string]interface{}) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if e.closed || eventName == executionports.EventRegistration {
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
	if e.monitor != nil {
		if e.poolID == "" {
			e.monitor.observeCall(eventName, data)
		} else if eventName == executionports.EventPoolLoad {
			if sample, ok := data["sample"].(executionports.PoolLoadSample); ok && sample.PoolID == e.poolID {
				e.monitor.observe(sample)
			}
		}
	}
	if e.progress != nil {
		e.progress.record(eventName, data, e.poolID)
	}
	if e.logSink != nil {
		if entry, ok := runlog.FromPayload(e.logRunID, eventName, data); ok {
			e.logSink.Append(entry)
		}
	}
	if e.checker != nil {
		e.checker.Observe(eventName, data)
	}
	if e.calls != nil && (eventName == appexecution.EventActionLog || eventName == appexecution.EventRTPQuality || eventName == executionports.EventDialogSelected) {
		e.calls.observe(data)
	}

	if e.bundle != nil {
		data = e.bundle.publicEvent(eventName, data, e.jsonOutput)
	}
	if e.out != nil {
		if e.jsonOutput {
			_ = json.NewEncoder(e.out).Encode(map[string]interface{}{
				"event": eventName,
				"data":  data,
			})
		} else {
			e.writeTextEvent(eventName, data)
		}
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
	ctx := opts.parent
	if ctx == nil {
		ctx = context.Background()
	}
	if opts.timeoutSet {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, opts.timeout)
		defer cancel()
	}
	emitter := &runEmitter{out: opts.out, jsonOutput: opts.jsonOutput, terminal: make(chan terminalEvent, 1), bundle: opts.bundle, poolID: opts.load.poolID}
	if opts.progress != "" {
		progress, err := openProgress(opts.progress)
		if err != nil {
			fmt.Fprintln(opts.errOut, "open progress file:", err)
			return exitFailure
		}
		emitter.progress = progress
	}
	if opts.load.live {
		var cancel context.CancelFunc
		ctx, cancel = context.WithCancel(ctx)
		defer cancel()
		monitor, err := startLive(ctx, os.Stdin, opts.out, opts.load.poolID, runner, cancel)
		if err != nil {
			if emitter.progress != nil {
				_ = emitter.progress.close()
			}
			fmt.Fprintln(opts.errOut, "open live monitor:", err)
			return exitFailure
		}
		emitter.monitor, emitter.out = monitor, nil
	}
	var logStore *logsqlite.Store
	var logRun runlog.Run
	if opts.logDBPath != "" {
		var err error
		logStore, err = openLogStore(opts.logDBPath, opts.baselineDBPath)
		if err != nil {
			fmt.Fprintf(opts.errOut, "run log storage unavailable: %v\n", err)
		} else {
			defer logStore.Close()
			name := opts.scenarioID
			if opts.scenarioName != nil {
				name = opts.scenarioName(ctx)
			}
			logRun = runlog.Run{ID: uuid.NewString(), Kind: "cli", ScenarioID: opts.scenarioID, ScenarioName: name, StartedAt: time.Now().UnixMilli(), Outcome: "running"}
			logStore.Start(logRun)
			emitter.logSink, emitter.logRunID = logStore, logRun.ID
		}
	}
	if opts.test.enabled() || opts.load != (loadOptions{}) || opts.progress != "" {
		emitter.checker = sipcheck.NewRunChecker(opts.test.expectations, opts.test.gates, opts.test.htmlPath != "")
	}
	var observeFailure func(sipcheck.CallFailure)
	if opts.test.htmlPath != "" || opts.test.callsPath != "" {
		emitter.calls = &callTrace{keepSteps: opts.test.htmlPath != ""}
		observeFailure = emitter.calls.fail
	}
	code, execution, reason := executeScenario(ctx, runner, opts, emitter)

	emitter.mu.Lock()
	emitter.closed = true
	emitter.mu.Unlock()
	if emitter.monitor != nil {
		emitter.monitor.close()
	}
	if emitter.progress != nil {
		if err := emitter.progress.close(); err != nil {
			fmt.Fprintln(opts.errOut, "write progress:", err)
			if code == exitSuccess {
				code, reason = exitFailure, "failed to write progress"
			}
		}
	}
	if logStore != nil {
		logRun.Outcome = execution
		if execution == "start_failed" || execution == "timed_out" || execution == "interrupted" {
			logRun.Outcome = "failed"
		}
		logRun.Error, logRun.FinishedAt = reason, time.Now().UnixMilli()
	}
	if emitter.checker == nil {
		if logStore != nil {
			logStore.Finish(logRun, nil)
		}
		return code
	}

	result := emitter.checker.Finish(execution, reason, observeFailure)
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
	var captureErr error
	if emitter.calls != nil {
		captureErr = report.writeCallDiagnostics(emitter.calls, opts.test.callsPath)
	}
	opts.bundle.redactReport(&report, result.Evidence)
	err := errors.Join(
		captureErr,
		writeReportFile(opts.test.jsonPath, report.writeJSON),
		opts.bundle.writeJUnit(opts.test.junitPath, report),
		writeReportFile(opts.test.htmlPath, func(w io.Writer) error {
			return report.writeHTML(w, result.Evidence)
		}),
	)
	if opts.out != nil {
		err = errors.Join(err, report.writeOutput(opts.out, opts.jsonOutput))
	}
	if err != nil {
		fmt.Fprintf(opts.errOut, "failed to write test results: %v\n", err)
		if code == exitSuccess {
			return exitFailure
		}
	}
	return code
}

func executeScenario(ctx context.Context, runner scenarioRunner, opts runOptions, emitter *runEmitter) (code int, execution, reason string) {
	runner.SetEventEmitter(emitter)
	if emitter.checker != nil {
		ctx = emitter.checker.WithContext(ctx)
	}
	runner.SetContext(ctx)

	cancelled := func() (int, string, string) {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return exitTimeout, "timed_out", fmt.Sprintf("scenario timed out after %s", opts.timeout)
		}
		return exitInterrupted, "interrupted", "scenario interrupted"
	}
	if ctx.Err() != nil {
		return cancelled()
	}

	if err := runner.StartScenario(opts.scenarioID, nil); err != nil {
		if ctx.Err() != nil {
			return cancelled()
		}
		reason := err.Error()
		if opts.bundle != nil {
			reason = opts.bundle.redactText(reason)
		}
		fmt.Fprintf(opts.errOut, "failed to start scenario: %s\n", reason)
		return exitFailure, "start_failed", reason
	}

	select {
	case terminal := <-emitter.terminal:
		if ctx.Err() != nil {
			return cancelled()
		}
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
	case <-ctx.Done():
		_ = runner.StopScenario()
		return cancelled()
	}
}
