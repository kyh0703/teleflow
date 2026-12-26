package diago

import (
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

type registrationBatch struct {
	registered, failed int
	done               bool
	items              int
	at                 time.Duration
}

func TestRegisterOverlayRegistrationBatchesFlushBySizeAndInterval(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		var mu sync.Mutex
		var sent []registrationBatch
		batcher := newRegistrationBatcher(func(registered, failed int, done bool, outcomes []registrationOutcome) {
			mu.Lock()
			sent = append(sent, registrationBatch{registered, failed, done, len(outcomes), time.Since(start)})
			mu.Unlock()
		})
		batches := func() []registrationBatch {
			synctest.Wait()
			mu.Lock()
			defer mu.Unlock()
			return append([]registrationBatch(nil), sent...)
		}
		for range 256 {
			batcher.record(registrationOutcome{dn: "0200", registered: true})
		}
		if got := batches(); len(got) != 1 || got[0] != (registrationBatch{registered: 256, items: 256}) {
			t.Fatalf("a full batch waited for the timer: %+v", got)
		}
		batcher.record(registrationOutcome{dn: "0456", registered: true})
		batcher.record(registrationOutcome{dn: "0457"})
		if got := batches(); len(got) != 1 {
			t.Fatalf("a partial batch was sent immediately: %+v", got)
		}
		time.Sleep(200 * time.Millisecond)
		if got := batches(); len(got) != 2 || got[1] != (registrationBatch{registered: 257, failed: 1, items: 2, at: 200 * time.Millisecond}) {
			t.Fatalf("a partial batch missed the 200ms flush: %+v", got)
		}
		batcher.record(registrationOutcome{dn: "0458", registered: true})
		batcher.finish()
		if got := batches(); len(got) != 3 || got[2] != (registrationBatch{registered: 258, failed: 1, done: true, items: 1, at: 200 * time.Millisecond}) {
			t.Fatalf("the final batch did not carry the totals: %+v", got)
		}
	})
}

func TestRegisterOverlayRegistrationCountsSurviveSlowConsumer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		var mu sync.Mutex
		var batches []registrationBatch
		batcher := newRegistrationBatcher(func(registered, failed int, done bool, outcomes []registrationOutcome) {
			<-release
			mu.Lock()
			batches = append(batches, registrationBatch{registered: registered, failed: failed, done: done, items: len(outcomes)})
			mu.Unlock()
		})
		const workers, perWorker = 16, 1000
		var recorded sync.WaitGroup
		for worker := range workers {
			recorded.Go(func() {
				for i := range perWorker {
					batcher.record(registrationOutcome{dn: "dn", registered: (worker+i)%4 != 0})
				}
			})
		}
		recorded.Wait()
		synctest.Wait()
		mu.Lock()
		delivered := len(batches)
		mu.Unlock()
		if delivered != 0 {
			t.Fatalf("blocked consumer received %d batches", delivered)
		}
		close(release)
		batcher.finish()
		items := 0
		for i, batch := range batches {
			items += batch.items
			if batch.items > 256 || batch.done != (i == len(batches)-1) {
				t.Fatalf("batch %d of %d = %+v", i, len(batches), batch)
			}
		}
		final := batches[len(batches)-1]
		if final.registered != 12000 || final.failed != 4000 {
			t.Fatalf("final counts = %d registered, %d failed; want 12000 and 4000", final.registered, final.failed)
		}
		if items >= workers*perWorker || items < 256 {
			t.Fatalf("slow consumer received %d of %d results; the backlog must be bounded", items, workers*perWorker)
		}
	})
}

func TestRegisterOverlayRegistrationFinishWithoutResultsStillReportsDone(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var batches []registrationBatch
		batcher := newRegistrationBatcher(func(registered, failed int, done bool, outcomes []registrationOutcome) {
			batches = append(batches, registrationBatch{registered: registered, failed: failed, done: done, items: len(outcomes)})
		})
		time.Sleep(time.Second)
		batcher.finish()
		if len(batches) != 1 || batches[0] != (registrationBatch{done: true}) {
			t.Fatalf("idle registration reported %+v", batches)
		}
	})
}

func TestRegisterOverlayRegisteredLogNamesAccountAndRegistrar(t *testing.T) {
	tests := []struct {
		name     string
		outcomes []registrationOutcome
		want     string
	}{
		{
			name:     "account from the profile",
			outcomes: []registrationOutcome{{dn: "1001", authUser: "alice", registrar: "10.0.0.5:5060", expires: 300, registered: true}},
			want:     "Registered DN 1001 as alice at 10.0.0.5:5060, expires 300 s",
		},
		{
			name: "redundant pair lists both registrars once",
			outcomes: []registrationOutcome{
				{dn: "1001", authUser: "alice", registrar: "10.0.0.5:5060", expires: 300, registered: true},
				{dn: "1001", authUser: "alice", registrar: "10.0.0.6:5060", expires: 300, registered: true},
			},
			want: "Registered DN 1001 as alice at 10.0.0.5:5060, 10.0.0.6:5060, expires 300 s",
		},
		{
			name:     "registration without authentication",
			outcomes: []registrationOutcome{{dn: "1001", registrar: "10.0.0.5:5060", expires: 120, registered: true}},
			want:     "Registered DN 1001 at 10.0.0.5:5060, expires 120 s",
		},
		{
			name: "a rejected registrar is left out",
			outcomes: []registrationOutcome{
				{dn: "1001", authUser: "alice", registrar: "10.0.0.5:5060", code: 403},
				{dn: "1001", authUser: "alice", registrar: "10.0.0.6:5060", expires: 60, registered: true},
			},
			want: "Registered DN 1001 as alice at 10.0.0.6:5060, expires 60 s",
		},
		{
			name: "no recorded outcome",
			want: "Registered DN 1001",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := registeredMessage("1001", tt.outcomes); got != tt.want {
				t.Fatalf("registeredMessage() = %q, want %q", got, tt.want)
			}
		})
	}
}
