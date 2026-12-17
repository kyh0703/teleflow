package txpool

import (
	"testing"
	"testing/synctest"
	"time"

	"teleflow/internal/core/execution/domain"
)

func TestPoolReservationWaitRespectsPlanAndControls(t *testing.T) {
	for _, manual := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			control := NewLoadControl(10, 2, nil)
			pool := CallTxPool{Max: 5, CPS: 10, Workers: 2, Control: control, Plan: &domain.LoadPlan{DurationSeconds: 2}}
			start := time.Now()
			pool.Reserve = func(index int, now time.Time) time.Duration {
				if index == 0 {
					return 0
				}
				return time.Minute - now.Sub(start)
			}
			started := 0
			done := make(chan error, 1)
			go func() {
				done <- pool.Run(t.Context(), func(int) (Tx, error) {
					started++
					return funcTx{}, nil
				})
			}()
			time.Sleep(time.Second)
			if manual {
				if err := control.Control("drain", 0); err != nil {
					t.Fatal(err)
				}
			}
			if err := <-done; err != nil || started != 1 || time.Since(start) > 2*time.Second {
				t.Fatalf("blocked reservation bypassed drain: started=%d elapsed=%s err=%v", started, time.Since(start), err)
			}
		})
	}
}
