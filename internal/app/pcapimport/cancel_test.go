package pcapimport

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

func TestCancelledInvite(t *testing.T) {
	for _, tc := range []struct {
		name        string
		ring        bool
		inviteFirst bool
		loseOK      bool
		loseACK     bool
	}{
		{name: "ringing then cancel", ring: true},
		{name: "only trying before cancel"},
		{name: "487 and ACK before CANCEL response", ring: true, inviteFirst: true},
		{name: "missing cancel response", loseOK: true},
		{name: "missing ack", ring: true, loseACK: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var a Analyzer
			addSignal(t, &a, first, second, 0, "INVITE", 0, 1, "")
			addSignal(t, &a, second, first, 10, "INVITE", 100, 1, "")
			var want []Step
			if tc.ring {
				addSignal(t, &a, second, first, 250, "INVITE", 180, 1, "")
				want = append(want, Step{AtMS: 250, Kind: Ring, Code: 180})
			}
			addSignal(t, &a, first, second, 880, "CANCEL", 0, 1, "")
			addSignal(t, &a, first, second, 900, "CANCEL", 0, 1, "")
			want = append(want, Step{AtMS: 880, Kind: Cancel, Caller: true})
			if !tc.inviteFirst && !tc.loseOK {
				addSignal(t, &a, second, first, 901, "CANCEL", 200, 1, "")
			}
			addSignal(t, &a, second, first, 902, "INVITE", 487, 1, "")
			if !tc.loseACK {
				addSignal(t, &a, first, second, 903, "ACK", 0, 1, "")
			}
			if tc.inviteFirst {
				addSignal(t, &a, second, first, 904, "CANCEL", 200, 1, "")
			}
			p, err := a.Preview(Stats{})
			if err != nil || len(p.Calls) != 1 {
				t.Fatal(p, err)
			}
			c := p.Calls[0]
			if c.Blocked != "" || c.FinalCode != 487 || c.Duplicates != 1 || !slices.Equal(c.Steps, want) ||
				slices.Contains(c.Warnings, "missing-cancel-ok") != tc.loseOK || slices.Contains(c.Warnings, "missing-ack") != tc.loseACK {
				t.Fatalf("wrong cancel projection: %+v", c)
			}
		})
	}
}

func TestUnconfirmedCancelNeverBecomesRejectionOrHangup(t *testing.T) {
	for _, tc := range []struct {
		name, reason string
		change       func(*testing.T, *Analyzer)
	}{
		{"orphan 487", "cancelled", func(t *testing.T, a *Analyzer) {
			addSignal(t, a, second, first, 10, "INVITE", 487, 1, "")
		}},
		{"CANCEL 200 alone", "cancelled", func(t *testing.T, a *Analyzer) {
			addSignal(t, a, first, second, 10, "CANCEL", 0, 1, "")
			addSignal(t, a, second, first, 11, "CANCEL", 200, 1, "")
		}},
		{"wrong direction", "invalid", func(t *testing.T, a *Analyzer) {
			addSignal(t, a, second, first, 10, "CANCEL", 0, 1, "")
		}},
		{"wrong CANCEL response sequence", "invalid", func(t *testing.T, a *Analyzer) {
			addSignal(t, a, first, second, 10, "CANCEL", 0, 1, "")
			addSignal(t, a, second, first, 11, "CANCEL", 200, 2, "")
		}},
		{"answer crossed CANCEL", "cancel-race", func(t *testing.T, a *Analyzer) {
			addSignal(t, a, first, second, 10, "CANCEL", 0, 1, "")
			addSignal(t, a, second, first, 11, "CANCEL", 200, 1, "")
			addSignal(t, a, second, first, 12, "INVITE", 200, 1, "")
		}},
		{"failed CANCEL", "cancel-race", func(t *testing.T, a *Analyzer) {
			addSignal(t, a, first, second, 10, "CANCEL", 0, 1, "")
			addSignal(t, a, second, first, 11, "CANCEL", 481, 1, "")
		}},
		{"after answer", "cancel-race", func(t *testing.T, a *Analyzer) {
			addSignal(t, a, second, first, 10, "INVITE", 200, 1, "")
			addSignal(t, a, first, second, 11, "CANCEL", 0, 1, "")
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var a Analyzer
			addSignal(t, &a, first, second, 0, "INVITE", 0, 1, "")
			tc.change(t, &a)
			p, err := a.Preview(Stats{})
			if err != nil || len(p.Calls) != 1 || p.Calls[0].Blocked != tc.reason {
				t.Fatalf("expected %q for call: %+v, %v", tc.reason, p, err)
			}
		})
	}
}

func TestCancelMatchesOnlyCurrentInviteTransaction(t *testing.T) {
	for _, mismatch := range []string{"", "via", "recipient", "from", "old-cseq", "forked-ack"} {
		t.Run(mismatch, func(t *testing.T) {
			var a Analyzer
			addSignal(t, &a, first, second, 0, "INVITE", 0, 1, "")
			addSignal(t, &a, second, first, 5, "INVITE", 407, 1, "")
			addSignal(t, &a, first, second, 10, "ACK", 0, 1, "")
			addSignal(t, &a, first, second, 12, "INVITE", 0, 2, "")
			addSignal(t, &a, second, first, 25, "INVITE", 180, 2, "")
			send := func(method, tag string) {
				wire := fmt.Sprintf("%s sip:201@test.invalid SIP/2.0\r\nVia: SIP/2.0/UDP host;branch=z9hG4bK-2\r\nFrom: <sip:alice@private.invalid>;tag=a\r\nTo: <sip:bob@test.invalid>%s\r\nCall-ID: dialog@example\r\nCSeq: 2 %s\r\nContent-Length: 0\r\n\r\n", method, tag, method)
				for key, pair := range map[string][2]string{"via": {"z9hG4bK-2", "z9hG4bK-else"}, "recipient": {"201@", "999@"}, "from": {"tag=a", "tag=else"}, "old-cseq": {"CSeq: 2", "CSeq: 1"}, "forked-ack": {"tag=b", "tag=else"}} {
					if mismatch == key {
						wire = strings.Replace(wire, pair[0], pair[1], 1)
					}
				}
				if err := a.Observe(Packet{Source: first, Destination: second, TimestampMS: 100040, Transport: "UDP", Payload: []byte(wire)}); err != nil {
					t.Fatal(err)
				}
			}
			send("CANCEL", "")
			addSignal(t, &a, second, first, 40, "INVITE", 487, 2, "")
			send("ACK", ";tag=b")
			addSignal(t, &a, second, first, 41, "CANCEL", 200, 2, "")
			p, err := a.Preview(Stats{})
			if err != nil || len(p.Calls) != 1 || (p.Calls[0].Blocked == "") != (mismatch == "") {
				t.Fatalf("incorrect transaction selection %+v, %v", p, err)
			}
		})
	}
}
