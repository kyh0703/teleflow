package main

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	logsqlite "teleflow/internal/adapters/sqlite/runlog"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/app/runlog"
)

type logsOptions struct {
	action   string
	runID    string
	scenario string
	outcome  string
	limit    int
	callID   string
	levels   []string
	result   string
	output   string
}

var logsFlags = map[string][]string{
	"list":   {"--scenario", "--outcome", "--limit"},
	"show":   {"--call", "--level"},
	"calls":  {"--result"},
	"export": {"-o", "--output"},
}

func parseLogsCommand(args []string, cfg *commandConfig) error {
	if len(args) == 0 {
		return errors.New("logs requires a subcommand: list, show, calls, or export")
	}
	o := &cfg.logs
	o.action = args[0]
	flags, ok := logsFlags[o.action]
	if !ok {
		return fmt.Errorf("unknown logs subcommand %q", o.action)
	}
	var positionals []string
	rest := args[1:]
	for i := 0; i < len(rest); i++ {
		arg := rest[i]
		name, value, hasValue := strings.Cut(arg, "=")
		switch {
		case arg == "--json" && o.action != "export":
			cfg.jsonOutput = true
		case name == "--db" || name == "--log-db" || slices.Contains(flags, name):
			if !hasValue && i+1 < len(rest) {
				i++
				value = rest[i]
			}
			if value == "" {
				return fmt.Errorf("%s requires a value", name)
			}
			if err := o.set(cfg, name, value); err != nil {
				return err
			}
		case strings.HasPrefix(arg, "-"):
			return fmt.Errorf("unknown flag %s for logs %s", arg, o.action)
		default:
			positionals = append(positionals, arg)
		}
	}
	if o.action == "list" {
		if len(positionals) != 0 {
			return fmt.Errorf("logs list does not accept positional arguments: %s", strings.Join(positionals, " "))
		}
		return nil
	}
	if len(positionals) != 1 {
		return fmt.Errorf("logs %s requires exactly one run id", o.action)
	}
	o.runID = positionals[0]
	if o.action == "export" && o.output == "" {
		return errors.New("logs export requires -o <file.zip>")
	}
	return nil
}

func (o *logsOptions) set(cfg *commandConfig, name, value string) error {
	switch name {
	case "--db":
		cfg.dbPath = value
	case "--log-db":
		cfg.logDBPath = value
	case "--scenario":
		o.scenario = value
	case "--outcome":
		o.outcome = value
	case "--limit":
		limit, err := strconv.Atoi(value)
		if err != nil || limit < 1 {
			return errors.New("--limit requires a positive number")
		}
		o.limit = limit
	case "--call":
		o.callID = value
	case "--level":
		o.levels = strings.Split(value, ",")
	case "--result":
		if value != "passed" && value != "failed" && value != "incomplete" {
			return errors.New("--result must be passed, failed, or incomplete")
		}
		o.result = value
	case "-o", "--output":
		o.output = value
	}
	return nil
}

func (c *cli) logDBPath(cfg commandConfig) (string, error) {
	if cfg.logDBPath != "" {
		return cfg.logDBPath, nil
	}
	dbPath := cfg.dbPath
	if dbPath == "" {
		var err error
		if dbPath, err = c.defaultDBPath(); err != nil {
			return "", err
		}
	}
	return filepath.Join(filepath.Dir(dbPath), "logs.db"), nil
}

func (c *cli) executeLogs(cfg commandConfig) int {
	path, err := c.logDBPath(cfg)
	if err != nil {
		fmt.Fprintln(c.errOut, err)
		return exitFailure
	}
	if _, err = os.Stat(path); err != nil {
		fmt.Fprintf(c.errOut, "run log database unavailable: %v\n", err)
		return exitFailure
	}
	store, err := openLogStore(path, c.baselineDBPath(cfg))
	if err != nil {
		fmt.Fprintf(c.errOut, "run log database unavailable: %v\n", err)
		return exitFailure
	}
	defer store.Close()
	out := bufio.NewWriter(c.out)
	err = runLogsAction(context.Background(), store, cfg.logs, cfg.jsonOutput, out)
	if err == nil {
		err = out.Flush()
	}
	if errors.Is(err, sql.ErrNoRows) {
		err = fmt.Errorf("log run %s not found", cfg.logs.runID)
	}
	if err != nil {
		fmt.Fprintf(c.errOut, "logs %s: %v\n", cfg.logs.action, err)
		return exitFailure
	}
	return exitSuccess
}

func runLogsAction(ctx context.Context, store *logsqlite.Store, o logsOptions, asJSON bool, out io.Writer) error {
	if o.action != "list" {
		if _, err := store.GetRun(ctx, o.runID); err != nil {
			return err
		}
	}
	list := jsonArray{w: out}
	switch o.action {
	case "list":
		page, err := store.ListRuns(ctx, runlog.RunFilter{ScenarioID: o.scenario, Outcome: o.outcome, Limit: o.limit})
		if err != nil {
			return err
		}
		for _, r := range page.Runs {
			if err = writeLogRow(&list, asJSON, r, func() error { return writeRunLine(out, r) }); err != nil {
				return err
			}
		}
	case "show":
		for after := int64(0); ; {
			page, err := store.QueryEvents(ctx, o.runID, runlog.EventFilter{SIPCallID: o.callID, Levels: o.levels, After: after, Limit: 2000})
			if err != nil {
				return err
			}
			for _, e := range page.Events {
				if err = writeLogRow(&list, asJSON, e, func() error { return writeEventLine(out, e) }); err != nil {
					return err
				}
			}
			if page.Next == 0 {
				break
			}
			after = page.Next
		}
	case "calls":
		for after := ""; ; {
			page, err := store.ListCalls(ctx, o.runID, runlog.CallFilter{Result: o.result, After: after})
			if err != nil {
				return err
			}
			if page.Pending {
				return fmt.Errorf("run %s is still running; calls are summarized when it finishes", o.runID)
			}
			for _, call := range page.Calls {
				if err = writeLogRow(&list, asJSON, call, func() error { return writeCallLine(out, call) }); err != nil {
					return err
				}
			}
			if page.Next == "" {
				break
			}
			after = page.Next
		}
	case "export":
		if err := writeReportFile(o.output, func(w io.Writer) error { return store.Export(ctx, o.runID, w) }); err != nil {
			return err
		}
		_, err := fmt.Fprintln(out, o.output)
		return err
	}
	if asJSON {
		return list.close()
	}
	return nil
}

func writeLogRow(list *jsonArray, asJSON bool, value any, text func() error) error {
	if asJSON {
		return list.add(value)
	}
	return text()
}

type jsonArray struct {
	w   io.Writer
	enc *json.Encoder
}

func (a *jsonArray) add(value any) error {
	separator := ","
	if a.enc == nil {
		a.enc, separator = json.NewEncoder(a.w), "["
	}
	if _, err := io.WriteString(a.w, separator); err != nil {
		return err
	}
	return a.enc.Encode(value)
}

func (a *jsonArray) close() error {
	end := "]\n"
	if a.enc == nil {
		end = "[]\n"
	}
	_, err := io.WriteString(a.w, end)
	return err
}

var lineEscaper = strings.NewReplacer("\r", `\r`, "\n", `\n`, "\t", `\t`)

func logTime(ms int64) string {
	if ms == 0 {
		return "-"
	}
	return time.UnixMilli(ms).UTC().Format("2006-01-02T15:04:05.000Z")
}

func instanceName(label, id string) string {
	if label != "" {
		return label
	}
	if id != "" {
		return id
	}
	return "-"
}

func writeRunLine(w io.Writer, r runlog.Run) error {
	name := r.ScenarioName
	if name == "" {
		name = r.ScenarioID
	}
	pinned := ""
	if r.Pinned {
		pinned = "\tpinned"
	}
	_, err := fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%s\t%d events%s\n", r.ID, logTime(r.StartedAt), r.Outcome, r.Kind, lineEscaper.Replace(name), r.EventCount, pinned)
	return err
}

func writeEventLine(w io.Writer, e runlog.Event) error {
	_, err := fmt.Fprintf(w, "%d\t%s\t%s\t%s\t%s\t%s\n", e.Sequence, logTime(e.Timestamp), e.Level, e.Source, lineEscaper.Replace(instanceName(e.InstanceLabel, e.InstanceID)), lineEscaper.Replace(e.Message))
	return err
}

func writeCallLine(w io.Writer, c runlog.Call) error {
	_, err := fmt.Fprintf(w, "%s\t%s\t%d\t%s -> %s\t%s\t%s\t%d messages\t%d problems\t%s\n", lineEscaper.Replace(c.SIPCallID), c.Result, c.FinalCode, lineEscaper.Replace(c.FromUser), lineEscaper.Replace(c.ToUser), lineEscaper.Replace(instanceName(c.InstanceLabel, c.InstanceID)), logTime(c.FirstAt), c.Messages, c.Problems, lineEscaper.Replace(c.Reason))
	return err
}

func (c *cli) baselineDBPath(cfg commandConfig) string {
	if cfg.dbPath != "" {
		return cfg.dbPath
	}
	if cfg.logDBPath != "" {
		return ""
	}
	dbPath, err := c.defaultDBPath()
	if err != nil {
		return ""
	}
	return dbPath
}

func openLogStore(logPath, scenarioDBPath string) (*logsqlite.Store, error) {
	if scenarioDBPath == "" {
		return logsqlite.Open(logPath)
	}
	if _, err := os.Stat(scenarioDBPath); err != nil {
		return logsqlite.Open(logPath)
	}
	repo, err := scenariosqlite.NewRepository(scenarioDBPath)
	if err != nil {
		return nil, err
	}
	baselines, err := repo.ListTestBaselineRunIDs(context.Background())
	if closeErr := repo.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return nil, err
	}
	return logsqlite.Open(logPath, logsqlite.WithBaselines(baselines))
}
