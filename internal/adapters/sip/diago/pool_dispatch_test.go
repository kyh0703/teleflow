package diago

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/domain"
)

func TestPoolDispatchReservesBothEndsUntilCooldown(t *testing.T) {
	now := time.Now()
	for _, mode := range []string{"sequential", "random", "roundRobin", "csv"} {
		t.Run(mode, func(t *testing.T) {
			cfg := &domain.PoolDispatch{Mode: mode, Cooldown: time.Second}
			if mode == "csv" {
				cfg.Pairs = []domain.DispatchPair{{From: "011", To: "20"}, {From: "010", To: "21"}, {From: "011", To: "21"}}
			}
			d := newPoolDispatch(cfg, []string{"010", "011"}, []string{"20", "21"})
			first, _ := d.reserve(0, now)
			second, _ := d.reserve(1, now)
			if first == nil || second == nil || first.from == second.from || first.target == second.target {
				t.Fatalf("non-exclusive allocation: %+v %+v", first, second)
			}
			if mode == "csv" {
				if first.from != "011" || first.target != "20" || second.from != "010" || second.target != "21" {
					t.Fatal("CSV pair order not respected")
				}
			} else if mode != "random" && (first.from != "010" || first.target != "20" || second.from != "011" || second.target != "21") {
				t.Fatal("unexpected mapping")
			}
			if next, wait := d.reserve(2, now); next != nil || wait >= 0 {
				t.Fatal("busy DN reused before completion")
			}
			first.release(now)
			if next, wait := d.reserve(2, now.Add(250*time.Millisecond)); next != nil || mode != "csv" && wait != 750*time.Millisecond {
				t.Fatalf("wrong cooldown: %+v, wait=%s", next, wait)
			}
			if mode == "csv" {
				if next, _ := d.reserve(2, now.Add(time.Second)); next != nil {
					t.Fatal("CSV row reused a busy destination")
				}
				second.release(now)
			}
			third, _ := d.reserve(2, now.Add(time.Second))
			if third == nil || third.from != first.from || mode == "csv" && third.target != "21" || mode != "csv" && third.target != first.target {
				t.Fatalf("wrong post-cooldown allocation: %+v", third)
			}
		})
	}
}

func TestPoolDispatchRotatesIndependentReceivers(t *testing.T) {
	d := newPoolDispatch(&domain.PoolDispatch{Mode: "roundRobin"}, []string{"10"}, []string{"20", "21", "22"})
	now := time.Now()
	for i, want := range []string{"20", "21", "22", "20"} {
		call, _ := d.reserve(i, now)
		if call == nil || call.target != want {
			t.Fatalf("call %d: got %+v, want destination %s", i, call, want)
		}
		call.release(now)
	}
}

func TestPoolDispatchPilotBindsOnlyActualAvailableContact(t *testing.T) {
	now := time.Now()
	d := newPoolDispatch(&domain.PoolDispatch{Mode: "pilot", Target: "900", Cooldown: time.Second}, []string{"10", "11", "12"}, []string{"20", "21"})
	first, _ := d.reserve(0, now)
	second, _ := d.reserve(1, now)
	if first == nil || second == nil || first.target != "900" || second.target != "900" {
		t.Fatal("pilot did not dial the ACD number")
	}
	if d.claim("11", "900", now, nil) != nil || d.claim("11", "21", now.Add(-time.Second), nil) != nil || d.claim("11", "21", now, nil) != second {
		t.Fatal("pilot did not bind the registered DN chosen by the PBX")
	}
	if d.claim("10", "21", now, nil) != nil || d.claim("11", "20", now, nil) != nil || d.claim("10", "20", now, nil) != first {
		t.Fatal("pilot allowed duplicate inbound calls")
	}
	second.release(now)
	if next, wait := d.reserve(2, now); next != nil || wait != time.Second {
		t.Fatal("pilot exceeded available ACD agents")
	}
}

func TestPoolDispatchRejectsUnmatchedAndDuplicateInboundLegs(t *testing.T) {
	now := time.Now()
	d := newPoolDispatch(&domain.PoolDispatch{Mode: "sequential"}, []string{"10", "11"}, []string{"20", "21"})
	first, _ := d.reserve(0, now)
	if d.claim("11", "20", now, nil) != nil || d.claim("10", "21", now, nil) != nil {
		t.Fatal("accepted a conflicting caller or an unassigned destination")
	}
	if d.claim("prefix10", "20", now, nil) != first || d.claim("10", "20", now, nil) != nil {
		t.Fatal("rewritten caller did not get exclusive access to the reserved DN")
	}
	second, _ := d.reserve(1, now)
	if err := second.finish(t.Context(), nil); err == nil || d.claim("11", "21", now, nil) != nil {
		t.Fatal("missing inbound leg counted as a success or accepted after completion")
	}
}

func TestPoolDispatchWaitsForReceiverTeardown(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		d := newPoolDispatch(&domain.PoolDispatch{Mode: "sequential"}, []string{"10"}, []string{"20"})
		now := time.Now()
		call, _ := d.reserve(0, now)
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		if d.claim("10", "20", now, cancel) != call {
			t.Fatal("inbound assignment failed")
		}
		go func() {
			<-ctx.Done()
			call.receiverDone <- ctx.Err()
		}()
		if err := call.finish(t.Context(), nil); !errors.Is(err, context.DeadlineExceeded) || ctx.Err() == nil {
			t.Fatalf("missing receiver BYE did not cancel and join the leg: %v", err)
		}
	})
}

func TestPoolDispatchReceiverDNUsesContactBeforeTo(t *testing.T) {
	for _, tc := range []struct{ contact, to, want string }{
		{"0020", "900", "0020"}, {"s", "0020", "0020"}, {"", "0020", "0020"}, {"999", "0020", "999"},
	} {
		req := sip.NewRequest(sip.INVITE, sip.Uri{User: tc.contact, Host: "localhost"})
		req.AppendHeader(&sip.ToHeader{Address: sip.Uri{User: tc.to, Host: "localhost"}})
		if dn := receiverDN(req); dn != tc.want {
			t.Errorf("contact %q to %q: routed to %q, want %q", tc.contact, tc.to, dn, tc.want)
		}
	}
}

func TestPoolDispatchWithoutReceiver(t *testing.T) {
	for _, mode := range []string{"pilot", "external"} {
		d := newPoolDispatch(&domain.PoolDispatch{Mode: mode, Target: "+123"}, []string{"10"}, nil)
		now := time.Now()
		call, _ := d.reserve(0, now)
		if call == nil || call.target != "+123" || call.from != "10" {
			t.Fatalf("%s: incorrect external assignment %+v", mode, call)
		}
		if next, _ := d.reserve(1, now); next != nil {
			t.Fatal("external call reused a busy sender")
		}
	}
}
