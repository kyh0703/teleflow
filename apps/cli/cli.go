package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"text/tabwriter"
	"time"

	"teleflow/internal/adapters/execution/eventpayload"
	"teleflow/internal/adapters/sip/diago"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	appexecution "teleflow/internal/app/execution"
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
	timeout    time.Duration
	timeoutSet bool
	help       bool
}

type scenarioRepository interface {
	ListScenarios(ctx context.Context, projectID string) ([]scenariodomain.ScenarioListItem, error)
	Close() error
}

type scenarioRunner interface {
	SetEventEmitter(executionports.EventEmitter)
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
			return newExecutionRunner(repo)
		},
	}
}

type eventRuntime interface {
	SetEventEmitter(executionports.EventEmitter)
}

type executionRunner struct {
	service *appexecution.Service
	runtime eventRuntime
}

func newExecutionRunner(repo executionports.ScenarioRepository) *executionRunner {
	runtime := diago.NewEngine()
	return &executionRunner{
		service: appexecution.NewService(repo, runtime),
		runtime: runtime,
	}
}

func (r *executionRunner) SetEventEmitter(emitter executionports.EventEmitter) {
	r.runtime.SetEventEmitter(emitter)
}

func (r *executionRunner) StartScenario(scenarioID string) error {
	return r.service.StartScenario(context.Background(), scenarioID)
}

func (r *executionRunner) StopScenario() error {
	return r.service.StopScenario()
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

	return runScenarioWithRunner(c.newRunner(repo), runOptions{
		scenarioID: cfg.scenarioID,
		jsonOutput: cfg.jsonOutput,
		timeout:    cfg.timeout,
		timeoutSet: cfg.timeoutSet,
		out:        c.out,
		errOut:     c.errOut,
		signals:    sigCh,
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
	default:
		return commandConfig{}, fmt.Errorf("unknown command %q", cfg.name)
	}

	return cfg, nil
}

func parseFlags(args []string, cfg *commandConfig, allowTimeout bool) ([]string, error) {
	positionals := make([]string, 0, 1)
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--json":
			cfg.jsonOutput = true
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
	fmt.Fprintln(w, "  teleflow run <scenario-id> [--json] [--db path] [--timeout 30s]")
}

type runOptions struct {
	scenarioID string
	jsonOutput bool
	timeout    time.Duration
	timeoutSet bool
	out        io.Writer
	errOut     io.Writer
	signals    <-chan os.Signal
}

type terminalEvent struct {
	name string
	data map[string]interface{}
}

type runEmitter struct {
	mu         sync.Mutex
	out        io.Writer
	jsonOutput bool
	terminal   chan terminalEvent
	terminalMu sync.Once
}

func newRunEmitter(out io.Writer, jsonOutput bool) *runEmitter {
	return &runEmitter{
		out:        out,
		jsonOutput: jsonOutput,
		terminal:   make(chan terminalEvent, 1),
	}
}

func (e *runEmitter) Emit(event executionports.Event) {
	e.mu.Lock()
	defer e.mu.Unlock()

	eventName, data := eventpayload.Payload(event)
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
		e.terminalMu.Do(func() {
			e.terminal <- terminalEvent{name: eventName, data: data}
		})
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
	emitter := newRunEmitter(opts.out, opts.jsonOutput)
	runner.SetEventEmitter(emitter)

	if err := runner.StartScenario(opts.scenarioID); err != nil {
		fmt.Fprintf(opts.errOut, "failed to start scenario: %v\n", err)
		return exitFailure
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
			return exitSuccess
		case appexecution.EventFailed:
			return exitFailure
		default:
			return exitFailure
		}
	case <-timeoutCh:
		_ = runner.StopScenario()
		return exitTimeout
	case <-opts.signals:
		_ = runner.StopScenario()
		return exitInterrupted
	}
}
