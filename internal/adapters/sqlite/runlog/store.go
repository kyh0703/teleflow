package runlog

import (
	"container/list"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"
	app "teleflow/internal/app/runlog"
)

type item struct {
	entry   *app.Entry
	run     *app.Run
	finish  bool
	verdict any
	barrier chan error
}
type queuedItem struct {
	item
	element  *list.Element
	eviction *list.Element
	priority int
}
type Store struct {
	db             *sql.DB
	path           string
	ownerDir       string
	owner          *os.File
	retention      app.Retention
	mu             sync.Mutex
	queue          list.List
	priorities     [protectedPriority]list.List
	protectedLimit int
	ticks          <-chan time.Time
	capacity       int
	dropped        map[string]int64
	protected      map[string]int64
	wake           chan struct{}
	stop           chan struct{}
	done           chan struct{}
	closed         bool
	failure        error
	once           sync.Once
	observer       func(app.Run)
	encoder        rawEncoder
}

type Option func(*openOptions)

type openOptions struct {
	baselines    []int64
	setBaselines bool
}

func WithBaselines(testRunIDs []int64) Option {
	return func(o *openOptions) { o.baselines, o.setBaselines = testRunIDs, true }
}

func Open(path string, options ...Option) (*Store, error) {
	return open(path, nil, options...)
}
func open(path string, ticks <-chan time.Time, options ...Option) (*Store, error) {
	var opts openOptions
	for _, option := range options {
		option(&opts)
	}
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(path)}
	q := u.Query()
	q.Set("_busy_timeout", "250")
	q.Set("_foreign_keys", "1")
	u.RawQuery = q.Encode()
	db, err := sql.Open(sqliteshim.ShimName, u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	for _, pragma := range []string{"PRAGMA busy_timeout=250", "PRAGMA foreign_keys=ON", "PRAGMA auto_vacuum=INCREMENTAL", "PRAGMA journal_mode=WAL", "PRAGMA synchronous=NORMAL"} {
		if _, err = db.Exec(pragma); err != nil {
			db.Close()
			return nil, fmt.Errorf("configure logs database: %w", err)
		}
	}
	if err = migrate(db); err != nil {
		db.Close()
		return nil, err
	}
	retention, err := loadRetention(db)
	if err != nil {
		db.Close()
		return nil, err
	}
	s := &Store{db: db, path: path, retention: retention, capacity: 65536, protectedLimit: 1000000, ticks: ticks, dropped: map[string]int64{}, protected: map[string]int64{}, wake: make(chan struct{}, 1), stop: make(chan struct{}), done: make(chan struct{})}
	canonical, err := filepath.EvalSymlinks(path)
	if err != nil {
		db.Close()
		return nil, err
	}
	s.ownerDir = canonical + ".owners"
	if opts.setBaselines {
		if err = s.markBaselines(context.Background(), opts.baselines); err != nil {
			db.Close()
			return nil, err
		}
	}
	if err = s.recoverRuns(context.Background()); err != nil {
		db.Close()
		return nil, err
	}
	if err = s.applyRetention(context.Background()); err != nil {
		db.Close()
		return nil, err
	}
	go s.writeLoop()
	return s, nil
}
func (s *Store) applyRetention(ctx context.Context) error {
	r := s.currentRetention()
	err := s.Retain(ctx, time.Now(), time.Duration(r.Days)*retentionPeriod, r.MaxBytes)
	var pathErr *os.PathError
	if errors.As(err, &pathErr) {
		slog.Warn("recording cleanup deferred until next retention pass", "error", err)
		return nil
	}
	return err
}
func (s *Store) SetBaselines(ctx context.Context, testRunIDs []int64) error {
	if err := s.Flush(ctx); err != nil {
		return err
	}
	return s.markBaselines(ctx, testRunIDs)
}
func (s *Store) markBaselines(ctx context.Context, testRunIDs []int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `UPDATE runs SET baseline=0 WHERE baseline=1`); err != nil {
		return fmt.Errorf("clear log baselines: %w", err)
	}
	stmt, err := tx.PrepareContext(ctx, `UPDATE runs SET baseline=1 WHERE test_run_id=?`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, id := range testRunIDs {
		if id <= 0 {
			continue
		}
		if _, err = stmt.ExecContext(ctx, id); err != nil {
			return fmt.Errorf("mark log baseline: %w", err)
		}
	}
	return tx.Commit()
}
func (s *Store) SetObserver(observer func(app.Run)) {
	s.mu.Lock()
	s.observer = observer
	s.mu.Unlock()
}
func (s *Store) Start(run app.Run) { s.enqueue(item{run: &run}) }
func (s *Store) Finish(run app.Run, verdict any) {
	s.enqueue(item{run: &run, finish: true, verdict: verdict})
}

const (
	trendPriority = iota
	libraryPriority
	seriesPriority
	backendPriority
	actionPriority
	otherPriority
	protectedPriority
)

func priority(e *app.Entry) int {
	if e.Pool != nil && e.Pool.Final {
		return protectedPriority
	}
	if e.Kind == rtpTrendKind {
		return trendPriority
	}
	if e.Pool != nil || e.RTP != nil {
		return seriesPriority
	}
	if e.Kind == "sip" || e.Kind == "audio-codec" || e.Kind == "rtp-diagnostics" || e.Kind == "lifecycle" || e.Level == "warning" || e.Level == "warn" || e.Level == "error" {
		return protectedPriority
	}
	if e.Source == "library" && (e.Level == "debug" || e.Level == "info") {
		return libraryPriority
	}
	if e.Source == "backend" && e.Level == "info" {
		return backendPriority
	}
	if e.Source == "action" && e.Level == "info" {
		return actionPriority
	}
	return otherPriority
}
func (s *Store) Append(e app.Entry) { s.enqueue(item{entry: &e}) }
func (s *Store) enqueue(q item) {
	s.mu.Lock()
	if s.closed || s.failure != nil {
		s.mu.Unlock()
		return
	}
	incoming := protectedPriority
	if q.entry != nil && q.entry.Recording == nil {
		incoming = priority(q.entry)
		if s.queue.Len() >= s.capacity {
			var victim *queuedItem
			for p := range incoming {
				if element := s.priorities[p].Front(); element != nil {
					victim = element.Value.(*queuedItem)
					break
				}
			}
			if victim != nil {
				s.dropped[victim.entry.RunID]++
				s.removeQueued(victim)
			} else if incoming < protectedPriority {
				s.dropped[q.entry.RunID]++
				s.mu.Unlock()
				return
			} else if s.queue.Len() >= s.protectedLimit && s.protectedLimit > 0 {
				s.protected[q.entry.RunID]++
				s.mu.Unlock()
				return
			}
		}
	}
	queued := &queuedItem{item: q, priority: incoming}
	queued.element = s.queue.PushBack(queued)
	if incoming < protectedPriority {
		queued.eviction = s.priorities[incoming].PushBack(queued)
	}
	wake := s.queue.Len() >= 1000
	s.mu.Unlock()
	if wake && s.wake != nil {
		select {
		case s.wake <- struct{}{}:
		default:
		}
	}
}
func (s *Store) removeQueued(q *queuedItem) {
	s.queue.Remove(q.element)
	if q.eviction != nil {
		s.priorities[q.priority].Remove(q.eviction)
	}
}
func (s *Store) Flush(ctx context.Context) error {
	barrier := make(chan error, 1)
	s.mu.Lock()
	if s.closed || s.failure != nil {
		err := s.failure
		s.mu.Unlock()
		return err
	}
	queued := &queuedItem{item: item{barrier: barrier}}
	queued.element = s.queue.PushBack(queued)
	s.mu.Unlock()
	select {
	case s.wake <- struct{}{}:
	default:
	}
	select {
	case err := <-barrier:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}
func (s *Store) Close() error {
	s.mu.Lock()
	if !s.closed {
		s.closed = true
		close(s.stop)
	}
	s.mu.Unlock()
	<-s.done
	return errors.Join(s.failure, s.db.Close())
}
func (s *Store) writeLoop() {
	defer close(s.done)
	defer s.releaseRunOwner()
	ticks := s.ticks
	if ticks == nil {
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
		ticks = ticker.C
	}
	for {
		select {
		case <-ticks:
		case <-s.wake:
		case <-s.stop:
			s.drain()
			return
		}
		s.drain()
	}
}
func (s *Store) drain() {
	batch := make([]item, 0, 1000)
	for {
		s.mu.Lock()
		n := min(s.queue.Len(), 1000)
		if n == 0 {
			s.mu.Unlock()
			return
		}
		batch = batch[:0]
		for range n {
			q := s.queue.Front().Value.(*queuedItem)
			batch = append(batch, q.item)
			s.removeQueued(q)
		}
		failure := s.failure
		s.mu.Unlock()
		err := failure
		if err == nil {
			err = s.writeBatch(batch)
		}
		if err != nil {
			s.once.Do(func() { slog.Error("run log storage disabled", "error", err) })
			s.mu.Lock()
			s.failure = err
			s.mu.Unlock()
		}
		for _, q := range batch {
			if q.barrier != nil {
				q.barrier <- err
			}
		}
		clear(batch)
	}
}
func (s *Store) writeBatch(batch []item) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmt, err := tx.Prepare(`INSERT INTO events(run_id,seq,ts,kind,level,source,instance_id,instance_label,node_id,call_id,sip_call_id,message,data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	var series *sql.Stmt
	defer func() {
		if series != nil {
			series.Close()
		}
	}()
	finished := false
	storeRaw := s.currentRetention().StoreRaw
	for _, q := range batch {
		if e := q.entry; e != nil && e.Recording != nil {
			if err = s.insertRecording(tx, e.RunID, e.Recording); err != nil {
				return fmt.Errorf("store run recording: %w", err)
			}
		} else if e != nil && (e.Pool != nil || e.RTP != nil) {
			if series == nil {
				if series, err = tx.Prepare(`INSERT INTO series(run_id,kind,ts,instance_id,sip_call_id,pool_id,elapsed_ms,target_cps,cps,started,active,peak_active,failed,final,received,lost,expected,jitter_ms,mos,planned,succeeded,timed_out,canceled,not_started,target_concurrency,max_cps,max_concurrency,rtp_started_at,pool_telemetry) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`); err != nil {
					return err
				}
			}
			if err = insertSeries(series, e); err != nil {
				return err
			}
		} else if e != nil {
			if err = s.insertEntry(tx, stmt, *e, storeRaw); err != nil {
				return err
			}
		}
		if q.run != nil {
			r := q.run
			if !q.finish {
				owner := ""
				if r.Outcome == "running" {
					owner, err = s.runOwner()
					if err != nil {
						return fmt.Errorf("track run log ownership: %w", err)
					}
				}
				_, err = tx.Exec(`INSERT INTO runs(id,kind,scenario_id,scenario_name,test_run_id,suite_id,started_at,finished_at,outcome,error,pinned,owner) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, r.ID, r.Kind, r.ScenarioID, r.ScenarioName, r.TestRunID, r.SuiteID, r.StartedAt, r.FinishedAt, r.Outcome, r.Error, r.Pinned, owner)
			} else {
				s.mu.Lock()
				d, p := s.dropped[r.ID], s.protected[r.ID]
				delete(s.dropped, r.ID)
				delete(s.protected, r.ID)
				s.mu.Unlock()
				if d+p > 0 {
					var seq int64
					if err = tx.QueryRow(`SELECT coalesce(max(seq),0)+1 FROM events WHERE run_id=?`, r.ID).Scan(&seq); err != nil {
						return err
					}
					level := "warning"
					message := fmt.Sprintf("%d entries not stored", d)
					if p > 0 {
						level = "error"
						message += fmt.Sprintf("; %d SIP/lifecycle entries not stored", p)
					}
					if err = s.insertEntry(tx, stmt, app.Entry{RunID: r.ID, Event: app.Event{Sequence: seq, Timestamp: time.Now().UnixMilli(), Kind: "dropped", Source: "backend", Level: level, Message: message}}, storeRaw); err != nil {
						return err
					}
				}
				var verdict []byte
				if q.verdict != nil {
					verdict, err = json.Marshal(q.verdict)
					if err != nil {
						return err
					}
				}
				var summary verdictSummary
				if summary, err = decodeVerdict(verdict); err != nil {
					return err
				}
				if _, err = tx.Exec(`UPDATE runs SET finished_at=?,outcome=?,owner='',error=?,test_run_id=?,dropped=?,dropped_protected=?,verdict=?,failed=?,event_count=(SELECT count(*) FROM events WHERE run_id=?) WHERE id=?`, r.FinishedAt, r.Outcome, r.Error, r.TestRunID, d, p, verdict, r.Outcome == "failed" || summary.failed(), r.ID, r.ID); err != nil {
					return err
				}
				err = buildCalls(context.Background(), tx, r.ID, summary)
				finished = true
			}
			if err != nil {
				return err
			}
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.mu.Lock()
	observer := s.observer
	s.mu.Unlock()
	if observer != nil {
		for _, q := range batch {
			if q.run == nil {
				continue
			}
			run := *q.run
			if q.finish {
				run, err = s.GetRun(context.Background(), run.ID)
				if err != nil {
					return err
				}
			}
			observer(run)
		}
	}
	if finished {
		return s.applyRetention(context.Background())
	}
	return nil
}
func (s *Store) insertEntry(tx *sql.Tx, stmt *sql.Stmt, e app.Entry, storeRaw bool) error {
	e.Message = redact(e.Message)
	data := make(map[string]any, len(e.Data)+1)
	for k, v := range e.Data {
		if k != "raw" && k != "sipMessage" {
			data[k] = v
		}
	}
	var sip map[string]any
	if e.SIPMessage != nil {
		sip = make(map[string]any, len(e.SIPMessage))
		for k, v := range e.SIPMessage {
			if k != "raw" {
				sip[k] = v
			}
		}
		if e.Raw != "" && storeRaw {
			sip["hasRaw"] = true
		}
		data["sipMessage"] = sip
	}
	payload, err := json.Marshal(data)
	if err != nil {
		return err
	}
	if _, err = stmt.Exec(e.RunID, e.Sequence, e.Timestamp, e.Kind, e.Level, e.Source, e.InstanceID, e.InstanceLabel, e.NodeID, e.CallID, e.SIPCallID, e.Message, payload); err != nil {
		return err
	}
	if sip != nil && e.Kind != "action" {
		var hash []byte
		if e.Raw != "" && storeRaw {
			body := redact(e.Raw)
			sum := sha256.Sum256([]byte(body))
			hash = sum[:]
			var exists bool
			if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM raw_messages WHERE run_id=? AND hash=?)`, e.RunID, hash).Scan(&exists); err != nil {
				return err
			}
			if !exists {
				encoded, encodeErr := s.encoder.encode(body)
				if encodeErr != nil {
					return encodeErr
				}
				if _, err = tx.Exec(`INSERT INTO raw_messages(run_id,hash,body) VALUES(?,?,?)`, e.RunID, hash, encoded); err != nil {
					return err
				}
			}
		}
		_, err = tx.Exec(`INSERT INTO sip_messages(run_id,seq,sip_call_id,direction,method,code,cseq,branch,from_user,to_user,from_tag,to_tag,raw_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, e.RunID, e.Sequence, e.SIPCallID, stringValue(sip, "direction"), stringValue(sip, "method"), sip["responseCode"], sip["cseq"], stringValue(sip, "branch"), stringValue(sip, "from"), stringValue(sip, "to"), stringValue(sip, "fromTag"), stringValue(sip, "toTag"), hash)
	}
	return err
}
func stringValue(m map[string]any, k string) string { v, _ := m[k].(string); return v }
