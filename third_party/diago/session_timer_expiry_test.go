package diago

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
)

func TestFailedSessionUPDATEKeepsOriginalExpiry(t *testing.T) {
	for _, during := range []bool{false, true} {
		name := "old watchdog still armed"
		if during {
			name = "old watchdog fires during send"
		}
		t.Run(name, func(t *testing.T) {
			d := &expiryDialog{ctx: t.Context()}
			var ticks []func()
			var timer dialogSessionTimer
			timer.enable(t.Context(), d, SessionTimerOptions{Schedule: func(_ time.Duration, fire func()) func() {
				ticks = append(ticks, fire)
				return func() {}
			}})
			defer timer.stop()
			timer.setAgreement(d, sessionTimerAgreement{expires: 90, refresher: "uac"}, false, time.Now())
			uri := d.RemoteContact().Address
			req := sip.NewRequest(sip.UPDATE, uri)
			req.AppendHeader(&sip.FromHeader{Address: uri})
			req.AppendHeader(&sip.ToHeader{Address: uri})
			req.AppendHeader(&sip.CSeqHeader{SeqNo: 2, MethodName: sip.UPDATE})
			req.AppendHeader(sip.NewHeader("Supported", "timer"))
			req.AppendHeader(sip.NewHeader("Session-Expires", "120;refresher=uac"))
			failure := errors.New("response socket write failed")
			tx := expiryResponseTx{respond: func(res *sip.Response) error {
				if res.StatusCode != 200 {
					t.Fatalf("expected attempted successful UPDATE response, got %d", res.StatusCode)
				}
				if during {
					ticks[0]()
					if d.bye != nil {
						t.Error("old watchdog wrote BYE before the UPDATE response send settled")
					}
				}
				return failure
			}}
			if err := timer.handleUpdate(d, &dialogCallbacks{}, req, tx); !errors.Is(err, failure) {
				t.Fatalf("UPDATE did not return its write failure: %v", err)
			}
			if len(ticks) != 1 {
				t.Fatalf("failed UPDATE scheduled a new timer: %d deadlines", len(ticks))
			}
			if !during {
				ticks[0]()
			}
			if d.bye == nil || d.byes != 1 || d.bye.GetHeader("Reason") == nil || d.bye.GetHeader("Reason").Value() != sessionTimeoutReason {
				t.Fatalf("original watchdog did not send a single expiry BYE: %v", d.bye)
			}
		})
	}
}

type expiryDialog struct {
	sessionTimerDialog
	ctx  context.Context
	bye  *sip.Request
	byes int
}

func (d *expiryDialog) Context() context.Context                              { return d.ctx }
func (d *expiryDialog) LoadState() sip.DialogState                            { return sip.DialogStateConfirmed }
func (d *expiryDialog) Close() error                                          { return nil }
func (d *expiryDialog) setRemoteContact(*sip.ContactHeader)                   {}
func (d *expiryDialog) timerLocalContact() *sip.ContactHeader                 { return nil }
func (d *expiryDialog) ReadRequest(*sip.Request, sip.ServerTransaction) error { return nil }
func (d *expiryDialog) RemoteContact() *sip.ContactHeader {
	return &sip.ContactHeader{Address: sip.Uri{Scheme: "sip", User: "peer", Host: "127.0.0.1"}}
}
func (d *expiryDialog) WriteBye(_ context.Context, bye *sip.Request) error {
	d.bye = bye
	d.byes++
	return nil
}

type expiryResponseTx struct {
	sip.ServerTransaction
	respond func(*sip.Response) error
}

func (tx expiryResponseTx) Respond(res *sip.Response) error { return tx.respond(res) }
